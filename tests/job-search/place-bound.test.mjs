import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, partId, runJobs, tmpHome, writerReads } from './helpers/env.mjs';

// An answer about the right to work, sponsorship or citizenship depends on the job's place: it fills only its own job, and the writer
// answers the next job from the person's note.
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const { loadAnswers } = await import('../../skills/everjobs-start/scripts/lib/answers.mjs');
const J = (...a) => runJobs(home, a);
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const SPONSOR = 'Will you now or in the future require sponsorship?'; // the test writer's map: work
const sel = (label) => ({ label, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] });
const TORONTO = { city: 'Toronto', region: 'ON' };
const VANCOUVER = { city: 'Vancouver', region: 'BC' };
const NEW_YORK = { city: 'New York', region: 'NY' };
const reset = (profile) => {
  fs.rmSync(path.join(dir(), 'answers.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  J('profile', 'set', JSON.stringify({ eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'attended', ...profile, facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test', ...(profile.facts || {}) } }));
};
function prepared(n, company, place) {
  const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'prepared', company, title: 'Backend Engineer', ...place });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const file = path.join(home, `q${n}.json`);
  fs.writeFileSync(file, JSON.stringify([{ label: 'Email', required: true, type: 'input_text' }, sel(SPONSOR)]));
  assert.equal(J('sheet', 'build', j.key, '--questions', file).code, 0);
  J('sheet', 'check', j.key);
  return j;
}
const field = (j) => store.loadState().jobs[j.key].sheet.fields.find((f) => f.label === SPONSOR);
const asked = (r) => r.json.cards.flatMap((c) => c.questions.map((q, i) => ({ id: c.ids[i], text: q.question })));
const profileFacts = () => JSON.parse(fs.readFileSync(path.join(dir(), 'profile.json'), 'utf8')).facts;

test('the sponsorship question is asked for each job, its answer fills only that job, and it is kept for the writer', () => {
  reset({ places: ['Toronto', 'New York'] });
  const ca = prepared(1, 'Maple Placeholder', TORONTO);
  const us = prepared(2, 'Hudson Placeholder', NEW_YORK);
  const r = J('ask', 'facts');
  assert.equal(r.code, 0, r.stdout);
  const qs = asked(r);
  assert.equal(qs.length, 2, 'one question per job, never one answer for both');
  const caQ = qs.find((q) => /Maple Placeholder asks, for its job in Toronto/.test(q.text));
  assert.ok(caQ, 'each question names the company and the job\'s place');
  assert.doesNotMatch(caQ.text, /Hudson/);
  assert.equal(J('facts', 'answer', caQ.id, 'No').code, 0);
  assert.deepEqual([field(ca).value, field(ca).tag], ['No', 'answer']);
  assert.equal(store.loadState().jobs[ca.key].sheet.passed, true);
  assert.equal(field(us), undefined, 'the US job is not filled with the Canada answer');
  assert.equal(profileFacts().requires_sponsorship, undefined, 'never one stored fact for every job');
  assert.equal(profileFacts().work_answers, `${SPONSOR} (Maple Placeholder, Toronto, ON): No`, 'the answer is kept with its job and place, for the writer');
  // a later Canada job is not filled from storage either: the writer answers it
  const ca2 = prepared(3, 'Cedar Placeholder', VANCOUVER);
  assert.equal(field(ca2), undefined);
  // the same answer given in chat for the US job also fills only that job and is kept too
  assert.equal(J('answer', 'add', '--label', SPONSOR, '--value', 'Yes', '--key', us.key).code, 0);
  assert.deepEqual([field(us).value, field(ca2)], ['Yes', undefined]);
  assert.match(profileFacts().work_answers, /\n.*\(Hudson Placeholder, New York, NY\): Yes$/);
});

// A form that waits for the writer, and one writer round over every form that waits: `says` maps a company to its answer.
const asking = (n, company, label = SPONSOR) => { const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'shortlisted', company, title: 'Backend Engineer', mark: 'fit', fit: 90, action: 'send', fieldMap: {}, questions: [{ id: 'work', ...sel(label) }], ...TORONTO }); store.updateState((s) => { s.jobs[j.key] = j; }); return j; };
const round = (says) => {
  J('work');
  const prompt = writerReads(J('write-prompt', '--round').json);
  const waiting = Object.values(store.loadState().jobs).filter((j) => j.needsWriting);
  const file = path.join(home, 'round.json');
  fs.writeFileSync(file, JSON.stringify({ map: Object.fromEntries(waiting.map((j) => [j.key, { work: 'work' }])), answers: Object.fromEntries(waiting.map((j) => [j.key, { work: says[j.company] }])) }));
  const r = J('write-result', '--round', '--result', file, ...partId(home));
  assert.equal(r.code, 0, r.stdout);
  return prompt;
};
const yes = (j) => { J('ask', 'approval', '--key', j.key); assert.equal(J('approve', j.key).code, 0); };
const now = (j) => { const x = store.loadState().jobs[j.key]; return [(x.sheet.fields.find((f) => f.id === 'work') || {}).value, x.status, Boolean(store.loadState().approvals[j.key])]; };

test('a form that waits in Chrome with a bot check or a code is not filled again when a fact changes: they may have submitted it', () => {
  for (const reason of ['captcha', 'email_code']) {
    reset({});
    const j = prepared(1, 'Maple Placeholder', TORONTO);
    J('answer', 'add', '--key', j.key, '--label', SPONSOR, '--value', 'No');
    store.updateState((s) => { s.jobs[j.key].fillReady = { at: new Date().toISOString(), [reason]: true }; });
    assert.equal(J('fact', 'set', 'email', 'pat.new@example.test').code, 0);
    assert.equal(store.loadState().jobs[j.key].fillReady?.[reason], true);
  }
});

test('an answer they gave for one office of a job is not sent for another', () => {
  reset({ places: ['Toronto', 'New York'] });
  const j = prepared(1, 'Maple Placeholder', { rawLocation: 'Toronto, ON | New York, NY', office: 'Toronto, ON' });
  const q = asked(J('ask', 'facts')).find((x) => /Toronto, ON/.test(x.text));
  store.updateState((s) => { s.jobs[j.key].office = 'New York, NY'; }); // read again while the question was open
  assert.equal(J('facts', 'answer', q.id, 'No').code, 0);
  assert.equal(field(j), undefined);
  assert.match(profileFacts().work_answers, /Toronto, ON\): No/, 'the writer reads which office it was for');
  store.updateState((s) => { s.jobs[j.key].office = 'Toronto, ON'; });
  J('sheet', 'check', j.key);
  J('work');
  assert.equal(J('answer', 'add', '--key', j.key, '--label', SPONSOR, '--value', 'No').code, 0);
  assert.equal(field(j).value, 'No');
});

test('they correct what they said about sponsorship: every form not sent yet goes back to the writer, and a yes counts only where the answer stays the same', () => {
  reset({ facts: { work_status: 'I need no sponsorship.' } });
  const [a, b, tab] = [asking(90, 'Acme'), asking(91, 'Globex', 'Can you start without a work permit check?'), asking(92, 'Initech')];
  round({ Acme: 'No', Globex: 'Yes', Initech: 'No' });
  for (const j of [a, b, tab]) yes(j);
  store.updateState((s) => { s.jobs[tab.key].fillReady = { at: new Date().toISOString(), tab: 't1' }; });
  const r = J('fact', 'set', 'work_status', 'I need sponsorship.').json;
  assert.deepEqual(r.readAgain, [a.key, b.key]);
  assert.match(r.say, /Initech is already filled in an open tab/);
  assert.deepEqual(now(a), [undefined, 'shortlisted', true], 'nothing goes out before the writer read the new words');
  J('ask', 'approval', '--key', tab.key);
  assert.equal(J('approve', tab.key, '--submit-now').json.why, 'sheet_changed', 'the filled form is not submitted with the old answer');
  assert.match(round({ Acme: 'Yes', Globex: 'Yes', Initech: 'Yes' }), /I need sponsorship\./);
  assert.deepEqual([a, b, tab].map(now), [['Yes', 'apply_ready', false], ['Yes', 'apply_ready', true], ['Yes', 'apply_ready', false]]);
});

test('they gave the old answer on the form itself: it stands while other forms are answered, and new words from them replace it', () => {
  reset({ facts: { work_status: 'Permit for Canada.' } });
  const [a, b] = [asking(93, 'Acme'), asking(94, 'Globex')];
  round({ Acme: null, Globex: 'No' });
  assert.equal(J('answer', 'add', '--key', a.key, '--label', 'work', '--value', 'No').code, 0);
  assert.deepEqual([a, b].map(now), [['No', 'apply_ready', false], ['No', 'apply_ready', false]], 'an answer on one form sends no other form back');
  J('fact', 'set', 'work_status', 'Permit for Canada.');
  assert.deepEqual(now(a), ['No', 'apply_ready', false], 'the same words again change nothing');
  const gone = asking(96, 'Initrode');
  store.updateState((s) => { s.jobs[gone.key].fieldMap = { work: { source: 'work' } }; });
  assert.equal(J('answer', 'add', '--key', gone.key, '--label', 'work', '--value', 'No').code, 0);
  assert.equal(J('stop', gone.key, '--kind', 'login').code, 0);
  const r = J('fact', 'set', 'work_status', 'My permit ends. I need sponsorship.').json;
  assert.equal(loadAnswers().entries.some((e) => e.source === gone.key), false, 'also on a form whose page asked for a login');
  assert.deepEqual([r.readAgain, r.replaced.split('\n')[0]], [[a.key, b.key], `${SPONSOR} (Acme, Toronto, ON): No`]);
  const other = asking(95, 'Acme');
  round({ Acme: 'Yes', Globex: 'Yes' });
  assert.equal(J('answer', 'add', '--key', other.key, '--label', 'work', '--value', 'Yes').code, 0);
  J('fact', 'set', 'phone', '+1 416 555 0100');
  assert.deepEqual([a, b, other].map(now), [['Yes', 'apply_ready', false], ['Yes', 'apply_ready', false], ['Yes', 'apply_ready', false]], 'an answer on another form of the same company does not bring the old one back');
});

test('fill-only set for a job or its company after its sheet was built: the attestation the sheet ticked waits for the person', () => {
  const CERTIFY = 'I certify the information in this application is true and complete';
  reset({ places: ['Toronto'], applyMode: 'auto_no_new' });
  const build = (n, company) => {
    const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'prepared', company, title: 'Backend Engineer', ...TORONTO });
    store.updateState((s) => { s.jobs[j.key] = j; });
    const file = path.join(home, `q${n}.json`);
    fs.writeFileSync(file, JSON.stringify([{ label: 'Email', required: true, type: 'input_text' }, sel(CERTIFY)]));
    assert.equal(J('sheet', 'build', j.key, '--questions', file).code, 0);
    return j;
  };
  const waits = (j) => (store.loadState().jobs[j.key].sheet.unanswered || []).some((u) => u.label === CERTIFY && u.ack === 'attest');
  const a = build(60, 'Initech Placeholder');
  const b = build(61, 'Globex');
  assert.equal(waits(a) || waits(b), false, 'an auto mode covers the attestation');
  assert.equal(J('fillonly', a.key, 'on').code, 0);
  assert.equal(waits(a), true, 'J fillonly on: the job\'s attestation waits');
  assert.equal(J('rules', 'add', '--effect', 'fill_only', '--value', 'Globex', '--words', 'I submit Globex myself').code, 0);
  assert.equal(waits(b), true, 'a fill_only rule for the company: its attestation waits');
  // the fill_only mode has no approval for each job: a switch to it builds every ready sheet again
  const c = build(62, 'Hooli Placeholder');
  assert.equal(waits(c), false);
  assert.equal(J('profile', 'set', JSON.stringify({ applyMode: 'fill_only' })).code, 0);
  assert.equal(waits(c), true, 'the fill_only mode: the attestation the sheet ticked waits');
});

test('a browser stop stays when an answer builds the sheet again', () => {
  for (const [n, applyMode] of [[70, 'attended'], [71, 'auto_no_new']]) {
    reset({ places: ['Toronto', 'New York'], applyMode });
    const a = prepared(n, 'Stopgap Placeholder', NEW_YORK);
    assert.equal(J('stop', a.key, '--kind', 'captcha').code, 0);
    // an answer to another question builds the sheet again, still open: the stop stays next to the sheet's own hold
    assert.equal(J('answer', 'add', '--label', 'Anything else?', '--value', 'No', '--key', a.key).code, 0);
    assert.equal(field(a), undefined, `${applyMode}: the sheet was built again, still open`);
    const parked = store.loadState().jobs[a.key].parked;
    assert.ok(parked && parked.reasons.includes('captcha'), `${applyMode}: the captcha stop stays until the person lifts it`);
    // the person answers again: the sheet passes, the hold for the answer goes and the stop stays
    assert.equal(J('answer', 'add', '--label', SPONSOR, '--value', 'No', '--key', a.key).code, 0);
    assert.equal(field(a).value, 'No');
    assert.deepEqual(store.loadState().jobs[a.key].parked.reasons, ['captcha'], `${applyMode}: only the stop is left`);
  }
});

test('the report shows the attestation that a yes ticks, so a yes for many sheets at once never covers one the person did not see', () => {
  const CERTIFY = 'I certify the information in this application is true and complete';
  reset({ places: ['Toronto'] });
  const j = mkJob({ key: 'https://boards.greenhouse.io/co80/jobs/80', status: 'prepared', company: 'Initrode Placeholder', title: 'Backend Engineer', ...TORONTO });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const file = path.join(home, 'q80.json');
  fs.writeFileSync(file, JSON.stringify([{ label: 'Email', required: true, type: 'input_text' }, sel(CERTIFY)]));
  assert.equal(J('sheet', 'build', j.key, '--questions', file).code, 0);
  J('sheet', 'check', j.key);
  const line = `attestation, "${CERTIFY}": Yes`;
  assert.ok(J('report').stdout.includes(line), 'the short report');
  assert.ok(J('report', '--all').stdout.includes(line), 'the full report');
});
