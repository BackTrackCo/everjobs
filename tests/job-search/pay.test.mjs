import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { handOut, lastCheck, mkJob, noReferrals, partId, runJobs, testFormSeen, tmpHome, wantsNow, writerReads } from './helpers/env.mjs';

// The pay on a form: the writer picks it from the person's note and the posting. Code compares it only with what the writer did not write.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const prefs = await import(`${S}prefs.mjs`);
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const sheets = await import(`${S}sheet.mjs`);
const { approvalLines } = await import(`${S}questions.mjs`);
const { needsYes } = await import(`${S}apply.mjs`);
const J = (...a) => runJobs(home, a);

const NOTE = 'Backend roles in Toronto. I want 150k CAD base.';
const FIELD = { id: 'pay', label: 'What are your salary expectations?', required: true, type: 'input_text' };
// What the writer gives for a field: the answer as it goes on the form, and the reason the person sees.
const says = (amount, over = {}) => ({ value: `${amount} CAD`, reason: 'your number; no pay is posted', ...over });

test('the pay the writer picked goes on the form as it is, or as one of the form\'s own choices; when the writer asks, the person is asked', () => {
  const on = (pay, q = {}) => {
    const job = mkJob({ key: 'k', status: 'prepared', fieldMap: { pay: { source: 'wanted_pay', pay, by: sheets.mapContext(mkJob({ key: 'k' })).wanted_pay } } });
    const { fields: [f], unanswered: [u] } = sheets.buildSheet({ job, questions: [{ ...FIELD, ...q }], profile: {}, answers: [] });
    return f ? f.value : [u.ask, u.about];
  };
  const list = { type: 'multi_value_single_select', options: ['Under $140,000', '$140,000 - $160,000', 'Negotiable'] };
  assert.equal(on(says(150000, { value: list.options[1] }), list), '$140,000 - $160,000');
  for (const value of ['$140,000 to $160,000', '150000 CAD']) assert.equal(on(says(150000, { value }), list)[0], true, `"${value}" is no choice of this form`);
  // the writer read the question: code does not hold its answer over a currency
  for (const value of ['150000', '$150,000 CAD (about $110,000 USD)']) assert.equal(on({ value }, { label: 'Desired salary (USD)' }), value);
  // their words can give an answer with no number
  assert.equal(on({ value: 'Negotiable', reason: 'you never give a number' }, list), 'Negotiable');
  assert.match(on({ ask: 'this job lists pay for two places' })[1], /two places/);
  for (const nothing of [undefined, {}, '150000', { reason: 'your number' }]) assert.equal(on(nothing)[0], true, JSON.stringify(nothing));
});

// ---- through the commands ------------------------------------------------------------------------------------------------------------------
const profileFile = path.join(home, '.tenjin-skills', 'job-search', 'profile.json');
const save = (name, value) => { const f = path.join(home, name); fs.writeFileSync(f, typeof value === 'string' ? value : JSON.stringify(value)); return f; };
const jobAt = (n, salary, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, company: `Acme ${n}`, city: 'Toronto', country: 'CA', status: 'shortlisted', mark: 'fit', fit: 90, action: 'send', fieldMap: {}, questions: [{ ...FIELD }], salary, ...over });
const put = (...jobs) => store.updateState((s) => { for (const j of jobs) s.jobs[j.key] = j; });
const jobNow = (j) => store.loadState().jobs[j.key];
const paid = (j) => (jobNow(j).sheet.fields.find((f) => f.id === 'pay') || {}).value;
// One round of the writer over every form that waits for it.
const round = (read) => {
  J('work');
  const asked = J('write-prompt', '--round').json;
  const waiting = Object.values(store.loadState().jobs).filter((j) => j.needsWriting);
  const map = Object.fromEntries(waiting.map((j) => [j.key, { pay: { source: 'wanted_pay', pay: read(j) } }]));
  const r = J('write-result', '--round', '--result', save('round.json', { map, answers: {} }), ...partId(home));
  assert.equal(r.code, 0, r.stdout);
  return { prompt: writerReads(asked), waiting: waiting.map((j) => j.key), next: r.json.next };
};
const usual = () => says(160000);
beforeEach(() => {
  fs.rmSync(path.join(home, '.tenjin-skills'), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(profileFile), { recursive: true });
  fs.writeFileSync(profileFile, JSON.stringify({ applyMode: 'attended', facts: { first_name: 'Ada' }, resumeText: 'Ada, engineer', search: { role: 'engineer', places: ['Toronto'] } }));
  prefs.setNote(NOTE);
  store.updateState((s) => { noReferrals(s); });
});

test('each form gets the pay the writer picked for it, and the card says why; nothing is kept that a next form could take it from', () => {
  const jobs = [jobAt(1, '140000-180000 CAD'), jobAt(2, null)];
  put(...jobs);
  const reason = 'the middle of the posted 140,000–180,000 CAD; you want 150,000';
  const { prompt } = round((j) => (j.key === jobs[0].key ? says(160000, { reason }) : says(150000)));
  assert.match(prompt, /I want 150k CAD base/, 'the writer reads the note');
  assert.match(prompt, /140000-180000 CAD/, 'and the posted pay');
  assert.deepEqual(jobs.map(paid), ['160000 CAD', '150000 CAD']);
  assert.deepEqual(jobs.map((j) => jobNow(j).status), ['apply_ready', 'apply_ready']);
  assert.ok(approvalLines(jobNow(jobs[0])).said.join().includes(`Pay: 160000 CAD (${reason})`));
  assert.deepEqual(JSON.parse(fs.readFileSync(profileFile, 'utf8')).facts, { first_name: 'Ada' });
  assert.equal(fs.existsSync(path.join(path.dirname(profileFile), 'answers.json')), false);
});

test('a changed note, or a changed posting, sends each form that waits back to the writer; a yes counts again only for the same form', () => {
  const [a, b] = [jobAt(1, '140000-180000 CAD'), jobAt(2, '110000-140000 CAD')];
  put(a, b);
  const second = (j) => (j.key === b.key ? says(140000) : says(170000));
  round((j) => (j.key === b.key ? second(j) : usual()));
  for (const j of [a, b]) J('ask', 'approval', '--key', j.key);
  for (const j of [a, b]) assert.equal(J('approve', j.key).code, 0);
  const set = J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'Backend roles in Toronto. I want 170k CAD base.')).json;
  assert.deepEqual(set.readAgain, [a.key, b.key]);
  assert.equal(paid(a), undefined, 'the old number is on no form');
  const again = round(second);
  assert.deepEqual(again.waiting, [a.key, b.key]);
  assert.deepEqual([paid(a), paid(b)], ['170000 CAD', '140000 CAD']);
  const s = store.loadState();
  assert.equal(s.approvals[a.key], undefined, 'another number needs another yes');
  assert.equal(s.approvals[b.key].sheetHash, s.jobs[b.key].sheet.hash, 'the same form keeps its yes');
  store.updateState((st) => { st.jobs[b.key].salary = '110000-150000 CAD'; });
  J('work');
  assert.equal(jobNow(b).needsWriting, true, 'the posting changed its pay');
  // the writer says nothing of it: the person is asked, and the form does not go round again
  J('write-prompt', '--round');
  J('write-result', '--round', '--result', save('round.json', { map: { [b.key]: {} }, answers: {} }), ...partId(home));
  assert.deepEqual([jobNow(b).needsWriting, jobNow(b).sheet.unanswered.map((u) => u.id)], [false, ['pay']]);
});

for (const [when, order] of [['the older answer comes first', 'AB'], ['the newer answer comes first', 'BA'], ['only the older answer comes', 'A']]) test(`the note changes while the writer works, and ${when}: no form ever gets the old pay, and another job of the same request goes on`, () => {
  J('profile', 'set', '{"applyMode":"auto_no_new","autoAllow":["answers"],"places":["Toronto"]}');
  assert.equal(J('consent', 'record', 'unattended').code, 0);
  testFormSeen(store);
  const j = jobAt(1, null);
  const other = jobAt(2, null, { questions: [{ id: 'why', label: 'Why us?', required: true, type: 'textarea' }] });
  put(j, other);
  J('work');
  const answers = { A: says(150000), B: says(190000) };
  const ids = {};
  const ask = (name, shows) => { const p = J('write-prompt', '--round').json; assert.match(writerReads(p), shows); ids[name] = /--part-id (\S+)/.exec(p.next)[1]; };
  ask('A', /150k CAD/);
  J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'Backend roles in Toronto. I want 190k CAD base.'));
  J('work');
  if (order.includes('B')) ask('B', /190k CAD/);
  for (const name of order) {
    const map = { [j.key]: { pay: { source: 'wanted_pay', pay: answers[name] } }, [other.key]: { why: 'none' } };
    const r = J('write-result', '--round', '--result', save('r.json', { map, answers: { [other.key]: { why: 'I like the team.' } } }), '--part-id', ids[name]);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(jobNow(other).status, 'apply_ready');
    assert.notEqual(paid(j), '150000 CAD');
  }
  store.updateState((s) => { for (const x of Object.values(s.jobs)) x.wantsFor = wantsNow(); });
  J('batch', 'open', '--unattended');
  const res = J('apply', 'next', '--all', '--unattended');
  const out = res.json.handouts || [];
  assert.deepEqual(out.filter((h) => h.key === j.key).map((h) => h.fields[0].value), order === 'A' ? [] : ['190000 CAD'], res.stdout);
  assert.equal(jobNow(j).needsWriting, order === 'A', 'with only the old answer in, the form still waits for the writer');
  J('batch', 'close');
});

test('a note that changes while a helper fills the form stops the send; a form past its last check stays as it is', () => {
  const [a, b] = [jobAt(1, '140000-180000 CAD'), jobAt(2, '140000-180000 CAD')];
  put(a, b);
  round(usual);
  for (const j of [a, b]) { J('ask', 'approval', '--key', j.key); assert.equal(J('approve', j.key).code, 0); }
  J('batch', 'open');
  store.updateState((s) => { for (const j of [a, b]) handOut(s, j.key, { tab: 't1' }); });
  const steps = [a, b].map((j) => jobNow(j).inFlight.step);
  const check = (j, step) => J('may-submit', step, jobNow(j).sheet.hash, '--tab', 't1', '--url', j.employerPosting.url, '--read', save('read.json', [{ id: 'pay', label: FIELD.label, value: '$160,000', required: true }]));
  const yes = check(b, steps[1]).json;
  assert.equal(yes.ok, true, JSON.stringify(yes));
  const hash = jobNow(b).sheet.hash;
  assert.deepEqual(J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'I want 170k CAD base.')).json.readAgain, [a.key]);
  const no = check(a, steps[0]);
  assert.deepEqual([no.code, no.json.why], [4, 'sheet_changed']);
  assert.equal(jobNow(b).sheet.hash, hash);
  J('batch', 'close');
  // a new rule builds every sheet again, but not one that is going out: its result can still be recorded
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I used no AI').code, 0);
  assert.equal(J('ops', JSON.stringify([{ op: 'transition', key: b.key, to: 'submitted', step: steps[1] }])).code, 0);
  assert.equal(jobNow(b).status, 'submitted');
});

test('a note that changes while a filled form waits in its tab: the person hears that the tab has the old pay, and it never goes out twice', () => {
  const [a, b] = [jobAt(1, '140000-180000 CAD'), jobAt(2, '140000-180000 CAD')];
  put(a, b);
  round(usual);
  for (const j of [a, b]) { J('ask', 'approval', '--key', j.key); assert.equal(J('approve', j.key).code, 0); }
  store.updateState((s) => { for (const j of [a, b]) s.jobs[j.key].fillReady = { at: new Date().toISOString(), tab: 't1' }; });
  const set = J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'I want 170k CAD base.')).json;
  assert.equal(set.readAgain, undefined);
  assert.match(set.say, /Acme 1, Acme 2 is already filled in an open tab/);
  // they had submitted one of them
  assert.equal(J('submitted', a.key).code, 0);
  assert.equal(jobNow(a).status, 'submitted');
  // "Submit it now" for the other: not with the old pay
  J('ask', 'approval', '--key', b.key);
  const now = J('approve', b.key, '--submit-now');
  assert.deepEqual([now.code, now.json.why], [4, 'sheet_changed']);
  round(() => says(170000));
  assert.deepEqual([paid(b), jobNow(b).fillReady, store.loadState().approvals[b.key]], ['170000 CAD', null, undefined]);
});

test('a form the person finishes after a bot check stays theirs when the note and then a rule change: it is never handed out again', () => {
  const a = jobAt(1, '140000-180000 CAD');
  put(a);
  round(usual);
  J('ask', 'approval', '--key', a.key);
  assert.equal(J('approve', a.key).code, 0);
  store.updateState((s) => { s.jobs[a.key].fillReady = { at: new Date().toISOString(), tab: 't1', captcha: true }; });
  J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'Remote is fine too. I want 150k CAD base.'));
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never tick those boxes').code, 0);
  assert.deepEqual([jobNow(a).status, Boolean(jobNow(a).fillReady), Boolean(jobNow(a).needsWriting)], ['apply_ready', true, false]);
  assert.equal(J('submitted', a.key).code, 0);
  assert.equal(jobNow(a).status, 'submitted');
});

test('every form takes the whole note to the writer, once, whatever it asks; only a field that requires the pay they want gets one', () => {
  prefs.setNote(`${NOTE} I was laid off at Globex.`);
  for (const [n, label, required, read, want] of [
    [1, 'Will you pay for your own relocation?', true, 'work', [undefined, 0]],
    [2, 'Desired salary', false, 'wanted_pay', [undefined, 0]],
    [3, 'What number would make you move?', true, { source: 'wanted_pay', pay: says(150000) }, ['150000 CAD', 0]],
    [4, 'Desired salary', true, 'wanted_pay', [undefined, 1]],
    [5, 'Desired salary', null, { source: 'wanted_pay', pay: says(150000) }, [undefined, 1]],
  ]) {
    const j = jobAt(n, null, { questions: undefined });
    put(j);
    J('sheet', 'build', j.key, '--questions', save('q.json', [{ ...FIELD, label, required }]));
    J('work');
    assert.match(writerReads(J('write-prompt', '--round').json), /laid off at Globex/, label);
    const r = J('write-result', '--round', '--result', save('round.json', { map: { [j.key]: { pay: read } }, answers: { [j.key]: { pay: 'Yes.' } } }), ...partId(home));
    assert.equal(r.code, 0, r.stdout);
    assert.equal(Boolean(jobNow(j).needsWriting), false, `${label}: one trip`);
    assert.deepEqual([read === 'work' ? undefined : paid(j), jobNow(j).sheet.unanswered.length], want, `${label}, required ${required}`);
  }
});

test('a pay in the note with no currency goes to the main session first, also when nobody is there: with its code in the note the forms go on and nobody is asked', () => {
  J('profile', 'set', '{"applyMode":"auto_no_new"}');
  prefs.setNote('Backend roles in Toronto. I want 150k.');
  const jobs = [jobAt(1, '140000-180000 CAD'), jobAt(2, null)];
  put(...jobs);
  assert.match(round(() => null).next, /J prefs set --wants same/);
  assert.deepEqual(jobs.map((j) => jobNow(j).parked.reasons), [['needs_facts'], ['needs_facts']]);
  assert.equal(J('prefs', 'set', '--wants', 'same', '--file', save('note.txt', 'Backend roles in Toronto. I want 150k (CAD).')).code, 0);
  const settled = round(usual);
  assert.deepEqual([settled.waiting.length, settled.next, jobs.map(paid)], [2, undefined, ['160000 CAD', '160000 CAD']]);
  assert.deepEqual(jobs.map((j) => needsYes(jobNow(j), { applyMode: 'auto_no_new' }, { rules: [] })), [null, null], 'a clear pay goes out with no yes');
  assert.deepEqual(jobs.map((j) => jobNow(j).parked), [null, null]);
});

test('sending automatically hands out a form with a clear pay and no yes, also before an update note was said; a job they want to be asked about waits', () => {
  J('profile', 'set', JSON.stringify({ applyMode: 'auto_no_new', autoAllow: ['terms'], places: ['Toronto'] }));
  J('consent', 'record', 'unattended');
  testFormSeen(store);
  const [clear, askFirst] = [jobAt(1, '140000-180000 CAD'), jobAt(2, null)];
  put(clear, askFirst);
  round((j) => (j.key === clear.key ? usual() : { ask: 'you said to ask you first' }));
  store.updateState((s) => { s.notesSeen = 9; for (const x of Object.values(s.jobs)) x.wantsFor = wantsNow(); });
  J('batch', 'open', '--unattended');
  assert.deepEqual((J('apply', 'next', '--all', '--unattended').json.handouts || []).map((h) => h.key), [clear.key]);
  J('batch', 'close');
  assert.deepEqual(jobNow(askFirst).parked.reasons, ['needs_facts']);
});

test('the reader picks another office: the form starts over, what the person answered for every form stays, and an old yes does not count', () => {
  const work = { id: 'work', label: 'Are you authorized to work in the office\'s country?', required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] };
  const own = { id: 'why', label: 'When can you start?', required: true, type: 'input_text' };
  const a = jobAt(1, 'Toronto 150000 CAD, New York 200000 USD', { city: 'Toronto, New York', office: 'Toronto', questions: [{ ...FIELD }, work, own] });
  put(a);
  fs.writeFileSync(path.join(path.dirname(profileFile), 'answers.json'), JSON.stringify({ entries: [{ q: 'when can you start', answer: 'May', how: 'typed', type: 'input_text', source: a.key }] }));
  const write = (pay, right) => {
    J('work');
    const prompt = writerReads(J('write-prompt', '--round').json);
    const map = { [a.key]: { pay: { source: 'wanted_pay', pay }, work: 'work', why: 'none' } };
    const r = J('write-result', '--round', '--result', save('round.json', { map, answers: { [a.key]: { work: right } } }), ...partId(home));
    assert.equal(r.code, 0, r.stdout);
    return prompt;
  };
  const values = () => Object.fromEntries(jobNow(a).sheet.fields.map((f) => [f.id, f.value]));
  assert.match(write(says(150000), 'Yes'), /Toronto/);
  assert.deepEqual(values(), { pay: '150000 CAD', work: 'Yes', why: 'May' });
  J('ask', 'approval', '--key', a.key);
  assert.equal(J('approve', a.key).code, 0);
  let edits = 0; // another change of what they want, which no answer on the form rests on
  const answer = (office) => { J('profile', 'set', JSON.stringify({ search: { role: 'engineer', roleWords: [`word ${edits++}`] } })); const { rev } = J('review', 'show', a.key).json.jobs[0]; assert.equal(J('ops', JSON.stringify([{ op: 'rank', key: a.key, rev, fit: 90, action: 'send', office, line: 'fits' }])).code, 0); J('work'); };
  answer('Toronto');
  assert.equal(Boolean(jobNow(a).needsWriting), false, 'the same office changes nothing');
  answer('New York');
  assert.equal(jobNow(a).needsWriting, true);
  assert.deepEqual(values(), {}, 'the form starts over');
  assert.match(write({ value: '200000 USD', reason: 'the posted pay for New York' }, 'No'), /"place": ?"New York"/);
  assert.deepEqual(values(), { pay: '200000 USD', work: 'No', why: 'May' });
  assert.equal(store.loadState().approvals[a.key], undefined);
  // the same for a pay they typed for that office
  assert.equal(J('answer', 'add', '--key', a.key, '--label', FIELD.label, '--value', '210000 USD').code, 0);
  assert.deepEqual(values(), { pay: '210000 USD', work: 'No', why: 'May' });
  // code does not judge if two texts are one office: in other words the form starts over, and what they typed for this job is asked again once
  store.updateState((s) => { s.jobs[a.key].questions.push({ id: 'years', label: 'How many years of Go do you have?', required: false, type: 'input_text' }); });
  assert.equal(J('answer', 'add', '--key', a.key, '--label', 'years', '--value', '4').code, 0);
  answer('New York, NY');
  assert.deepEqual([values(), jobNow(a).needsWriting], [{}, true]);
  write({ value: '200000 USD', reason: 'the posted pay for New York' }, 'No');
  assert.deepEqual([values(), jobNow(a).sheet.unanswered.map((u) => u.id)], [{ work: 'No', why: 'May' }, ['pay', 'years']]);
  const said = { pay: '215000 USD', years: '5' };
  for (const { ids } of J('ask', 'facts').json.cards) for (const id of ids) assert.equal(J('facts', 'answer', id, said[/salary/i.test(id) ? 'pay' : 'years']).code, 0, id);
  J('work');
  assert.deepEqual([values(), jobNow(a).sheet.unanswered], [{ ...said, work: 'No', why: 'May' }, []]);
});

test('another office: no answer about the old one stays on the form, the person\'s or the writer\'s, also when the form is filled in an open tab', () => {
  const range = { id: 'range', label: 'Does the posted range for this office work for you?', required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] };
  const why = { id: 'why', label: 'Why this office?', required: true, type: 'textarea' };
  for (const [inTab, next] of [[false, 'New York'], [false, null], [true, 'New York']]) { // `null`: the posting names only one place now
    const a = jobAt(1, null, { city: 'Toronto, New York', office: undefined, status: 'prepared', mappedAt: new Date().toISOString(), fieldMap: { range: { source: 'other_pay' }, why: { source: 'none' } }, drafts: { why: 'I live in Toronto.' } });
    put(a);
    let edits = 0;
    const pick = (office) => { J('profile', 'set', JSON.stringify({ search: { role: 'engineer', roleWords: [`word ${edits++}`] } })); const { rev } = J('review', 'show', a.key).json.jobs[0]; assert.equal(J('ops', JSON.stringify([{ op: 'rank', key: a.key, rev, fit: 90, action: 'send', office, line: 'fits' }])).code, 0); J('work'); };
    const values = () => jobNow(a).sheet.fields.map((f) => f.value);
    assert.equal(J('sheet', 'build', a.key, '--questions', save('q.json', [range, why])).code, 0);
    pick('Toronto');
    assert.equal(J('answer', 'add', '--key', a.key, '--label', range.label, '--value', 'Yes').code, 0);
    pick('Toronto ');
    assert.deepEqual([values(), Boolean(jobNow(a).needsWriting)], [['Yes', 'I live in Toronto.'], false], 'the same text');
    if (inTab) store.updateState((s) => { s.jobs[a.key].fillReady = { at: new Date().toISOString() }; });
    pick(next);
    if (inTab) {
      assert.match(J('report').stdout, /may be out of date/);
      J('ask', 'approval', '--key', a.key);
      assert.equal(J('approve', a.key, '--submit-now').code, 4);
    }
    assert.deepEqual([values(), jobNow(a).needsWriting], [[], true], `${next}, in a tab: ${inTab}`);
    writerReads(J('write-prompt', '--round').json);
    assert.equal(J('write-result', '--round', '--result', save('round.json', { map: { [a.key]: { range: 'other_pay', why: 'none' } }, answers: { [a.key]: { why: 'I like the team.' } } }), ...partId(home)).code, 0);
    assert.deepEqual([values(), jobNow(a).sheet.unanswered.map((u) => u.id)], [['I like the team.'], ['range']], `${next}, in a tab: ${inTab}: what they typed is asked again`);
  }
});

test('another office: a form with standard fields only has nothing to write again and still goes out, and a text approved for the old office is not used', () => {
  J('profile', 'set', JSON.stringify({ applyMode: 'auto_no_new', autoAllow: ['answers'], places: ['Toronto'], facts: { first_name: 'Sam' } }));
  J('consent', 'record', 'unattended');
  testFormSeen(store);
  const name = { id: 'first_name', label: 'First Name', required: true, type: 'input_text', ghField: 'first_name' };
  const why = { id: 'why', label: 'Why this office?', required: true, type: 'textarea' };
  const plain = jobAt(1, null, { office: 'Toronto' });
  const essay = jobAt(2, null, { office: 'Toronto', status: 'prepared', mappedAt: new Date().toISOString(), fieldMap: { why: { source: 'none' } }, drafts: { why: 'I live in Toronto.' } });
  put(plain, essay);
  for (const [j, q] of [[plain, name], [essay, why]]) assert.equal(J('sheet', 'build', j.key, '--questions', save('q.json', [q])).code, 0);
  J('profile', 'set', JSON.stringify({ search: { role: 'engineer', roleWords: ['golang'] } }));
  const read = J('review', 'show', plain.key, essay.key).json.jobs;
  assert.equal(J('ops', JSON.stringify(read.map(({ key, rev }) => ({ op: 'rank', key, rev, fit: 90, action: 'send', office: 'New York', line: 'fits' })))).code, 0);
  assert.equal(J('writing', 'approve', essay.key).json.approved, 1);
  J('work');
  assert.deepEqual([plain, essay].map((j) => Boolean(jobNow(j).needsWriting)), [false, true]);
  J('batch', 'open', '--unattended');
  assert.deepEqual((J('apply', 'next', '--all', '--unattended').json.handouts || []).map((h) => h.key), [plain.key]);
  J('batch', 'close');
  writerReads(J('write-prompt', '--round').json);
  assert.equal(J('write-result', '--round', '--result', save('round.json', { map: { [essay.key]: { why: 'none' } }, answers: { [essay.key]: { why: 'I want to work in New York.' } } }), ...partId(home)).code, 0);
  assert.deepEqual(jobNow(essay).sheet.fields.map((f) => f.value), ['I want to work in New York.']);
});

test('the writer says which question is about the pay they want, not a word in it: an answer to any other one holds for the next form too', () => {
  const answers = [['Do you have experience with pay equity?', 'Yes'], ['What number would make you move?', '120000 USD']].map(([label, answer]) => ({ q: label.toLowerCase().replace('?', ''), answer, how: 'typed', type: 'input_text', source: 'other' }));
  const on = (label, source) => sheets.buildSheet({ job: mkJob({ key: 'k', status: 'prepared', mappedAt: 'x', fieldMap: { pay: source } }), questions: [{ ...FIELD, label }], profile: {}, answers }).fields.map((f) => f.value);
  assert.deepEqual(on('Do you have experience with pay equity?', { source: 'none' }), ['Yes']);
  assert.deepEqual(on('What number would make you move?', { source: 'wanted_pay' }), []);
});

test('a pay whose currency is unclear is asked once for every form; code writes nothing into the note, and the note the main session saves fills them all', () => {
  prefs.setNote('Backend roles in Toronto. I want 150k.');
  const jobs = [jobAt(1, '140000-180000 CAD'), jobAt(2, null)];
  put(...jobs, jobAt(3, null, { questions: [{ ...FIELD, required: false }] }));
  round(() => null);
  assert.deepEqual(store.loadState().jobs['https://boards.greenhouse.io/acme/jobs/3'].status, 'apply_ready', 'an optional pay field stays blank and holds nothing');
  const card = J('ask', 'facts').json;
  assert.equal(card.cards ? card.cards.flatMap((c) => c.questions).length : card.questions.length, 1, 'one question, though two forms need it');
  const id = Object.keys(store.loadState().factPlan)[0];
  assert.match(J('facts', 'answer', id, '150k CAD base').json.next, /J prefs set/);
  assert.equal(prefs.noteOf(), 'Backend roles in Toronto. I want 150k.');
  const file = path.join(home, 'note.txt');
  fs.writeFileSync(file, 'Backend roles in Toronto. I want 150k CAD base.');
  assert.equal(J('prefs', 'set', '--file', file, '--wants', 'same').code, 0);
  round(usual);
  assert.deepEqual(jobs.map(paid), ['160000 CAD', '160000 CAD']);
});

test('the yes card of one job asks the same general question; a yes that carries the pay saves nothing until the pay is in the note', () => {
  prefs.setNote('Backend roles in Toronto.');
  const a = jobAt(1, null, { questions: [{ ...FIELD, type: 'multi_value_single_select', options: ['$140,000 - $160,000', '$160,000 - $180,000'] }] });
  put(a);
  round(() => null);
  const card = J('ask', 'approval', '--key', a.key).json;
  assert.deepEqual(card.plain.map((x) => x.fact), ['wanted_pay']);
  assert.doesNotMatch(card.plain[0].plain, /Acme|\$140,000 - \$160,000/, 'no job and no choice of one form');
  const r = J('approve', a.key, '--facts', '{"wanted_pay":"150k CAD base"}');
  assert.deepEqual([r.code, /J prefs set/.test(r.json.error)], [2, true]);
  assert.equal(prefs.noteOf(), 'Backend roles in Toronto.');
  assert.equal(store.loadState().approvals[a.key], undefined);
});

test('what the note does not settle is asked for that job, and the answer stays on that job', () => {
  const [a, b] = [jobAt(1, null), jobAt(2, null)];
  put(a, b);
  J('profile', 'set', '{"applyMode":"auto_no_new"}');
  round(() => ({ ask: 'this form asks for pay in USD and you gave yours in CAD' }));
  assert.deepEqual([a, b].map((j) => jobNow(j).parked.reasons), [['needs_facts'], ['needs_facts']], 'with nobody there the jobs wait');
  J('profile', 'set', '{"applyMode":"attended"}');
  const r = J('ask', 'approval', '--key', a.key).json;
  assert.match(JSON.stringify(r), /asks for pay in USD and you gave yours in CAD/);
  J('answer', 'add', '--key', a.key, '--label', 'pay', '--value', '120000 USD');
  assert.equal(paid(a), '120000 USD');
  assert.equal(paid(b), undefined, 'the other form still waits');
  // an edit of the note does not touch it, and it can go out
  J('prefs', 'set', '--wants', 'same', '--file', save('note.txt', `${NOTE} No crypto companies.`));
  J('ask', 'approval', '--key', a.key);
  assert.equal(J('approve', a.key).code, 0);
  store.updateState((s) => { handOut(s, a.key); });
  J('batch', 'open');
  const sent = lastCheck(home, a.key, jobNow(a).sheet.hash);
  assert.equal(sent.code, 0, sent.stdout);
  J('batch', 'close');
  assert.equal(J('fact', 'set', 'salary_expectation', '120000 USD').code, 2);
  // current or past pay is the person's to say, for one job
  const past = jobAt(3, null, { questions: [{ id: 'pay', label: 'Current base salary', required: true, type: 'input_text' }], fieldMap: { pay: { source: 'other_pay' } }, mappedAt: 'x' });
  const sheet = sheets.buildSheet({ job: past, questions: past.questions, profile: {}, answers: [] });
  assert.deepEqual([sheet.fields, sheet.unanswered.map((u) => u.ask)], [[], [true]]);
});
