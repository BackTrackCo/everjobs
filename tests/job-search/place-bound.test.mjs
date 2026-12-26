import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, partId, runJobs, tmpHome } from './helpers/env.mjs';

// An answer about the right to work, sponsorship or citizenship depends on the job's place: it fills only its own job, and the writer
// answers the next job from the person's note.
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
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

// The writer's reply to one round: the sponsorship field is a work field, answered or left open (null) for each job.
const writerSays = (answers) => {
  const id = partId(home, { prompt: true });
  const file = path.join(home, 'round.json');
  const by = Object.entries(answers);
  fs.writeFileSync(file, JSON.stringify({ map: Object.fromEntries(by.map(([key]) => [key, { [SPONSOR]: 'work' }])), answers: Object.fromEntries(by.map(([key, v]) => [key, { [SPONSOR]: v }])) }));
  assert.equal(J('write-result', '--round', '--result', file, ...id).code, 0);
};

test('a form the person\'s words do not settle is asked for its job alone after the general question, and that answer joins the note', () => {
  reset({ places: ['Toronto', 'New York'] });
  const ca = prepared(1, 'Maple Placeholder', TORONTO);
  const us = prepared(2, 'Hudson Placeholder', NEW_YORK);
  writerSays({ [ca.key]: null, [us.key]: null });
  const general = asked(J('ask', 'facts'));
  assert.deepEqual(general.map((q) => q.id), ['fact:work_status'], 'one question for both jobs');
  assert.equal(J('facts', 'answer', 'fact:work_status', 'Canadian citizen, no US work permit').code, 0);
  writerSays({ [ca.key]: 'No', [us.key]: null });
  assert.deepEqual([field(ca).value, field(ca).tag], ['No', 'new_writing']);
  const one = asked(J('ask', 'facts'));
  assert.equal(one.length, 1);
  assert.match(one[0].text, /Hudson Placeholder asks, for its Backend Engineer job in New York, NY\./, 'the page names the company, the job and its place');
  assert.equal(J('facts', 'answer', one[0].id, 'Yes').code, 0);
  assert.deepEqual([field(us).value, field(us).tag], ['Yes', 'answer']);
  assert.equal(profileFacts().requires_sponsorship, undefined, 'never one stored fact for every job');
  assert.equal(profileFacts().work_status, `Canadian citizen, no US work permit\n${SPONSOR} (Hudson Placeholder, New York, NY): Yes`, 'the answer goes into the note, with its job and place, for the writer');
  // the note changed, so the writer reads the other form again, and the US answer is never put on it
  assert.equal(store.loadState().jobs[ca.key].needsWriting, true);
  writerSays({ [ca.key]: 'No' });
  assert.equal(field(ca).value, 'No');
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
