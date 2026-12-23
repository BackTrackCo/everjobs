import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { handOut, lastCheck, mkJob, noReferrals, partId, runJobs, testFormSeen, tmpHome, wantsNow } from './helpers/env.mjs';

// The pay on a form: the writer picks it from the person's note and the posting. Code compares it only with what the writer did not write.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const prefs = await import(`${S}prefs.mjs`);
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const sheets = await import(`${S}sheet.mjs`);
const { workList } = await import(`${S}work.mjs`);
const { sameValue } = await import(`${S}values.mjs`);
const { approvalLines } = await import(`${S}questions.mjs`);
const { writingHold } = await import(`${S}apply.mjs`);
const J = (...a) => runJobs(home, a);

const NOTE = 'Backend roles in Toronto. I want 150k CAD base.';
const CAD = { currency: 'CAD' };
const FIELD = { id: 'pay', label: 'What are your salary expectations?', required: true, type: 'input_text' };
// What the writer gives for a field: the answer as it goes on the form, its unit, and the reason the person sees.
const says = (amount, over = {}) => ({ value: `${amount} CAD`, ...CAD, reason: 'your number; no pay is posted', ...over });

test('the pay the writer picked goes on the form only when the form itself agrees: one of its own choices, and no other currency than its label names', () => {
  const on = (pay, q = {}) => {
    const job = mkJob({ key: 'k', status: 'prepared', fieldMap: { pay: { source: 'wanted_pay', pay, by: sheets.mapContext(mkJob({ key: 'k' })).pay } } });
    const { fields: [f], unanswered: [u] } = sheets.buildSheet({ job, questions: [{ ...FIELD, ...q }], profile: {}, answers: [] });
    return f ? f.value : [u.ask, u.about];
  };
  const list = { type: 'multi_value_single_select', options: ['Under $140,000', '$140,000 - $160,000', 'Negotiable'] };
  assert.equal(on(says(150000, { value: list.options[1] }), list), '$140,000 - $160,000');
  for (const value of ['$140,000 to $160,000', '150000 CAD']) assert.equal(on(says(150000, { value }), list)[0], true, `"${value}" is no choice of this form`);
  for (const label of ['Desired salary (CAD)', 'Desired salary in $', 'Salary, USD or CAD', 'Desired salary']) assert.equal(on(says(150000), { label }), '150000 CAD', label);
  for (const label of ['Desired salary (USD)', 'Desired salary in €', 'Desired salary in USD ($)']) assert.match(on(says(150000), { label })[1], /another currency than the one in your note/, label);
  // the answer itself names a currency, with a "$" beside it or not: it must be the one the writer picked the pay in
  for (const value of ['150000 USD', '$150,000 USD']) assert.match(on(says(150000, { value }), { label: 'Desired salary (CAD)' })[1], /another currency than the one in your note/);
  // a number whose currency the writer did not say
  for (const value of ['150000', '150000 USD']) assert.match(on({ value }, { label: 'Desired salary (USD)' })[1], /which currency/);
  // their words can give an answer with no number
  assert.equal(on({ value: 'Negotiable', reason: 'you never give a number' }, list), 'Negotiable');
  assert.equal(on({ value: 'Negotiable' }, { label: 'Desired salary (USD)' }), 'Negotiable');
  assert.match(on({ ask: 'this job lists pay for two places' })[1], /two places/);
  for (const nothing of [undefined, {}, '150000', { currency: 'CAD' }]) assert.equal(on(nothing)[0], true, JSON.stringify(nothing));
});

// ---- through the commands ------------------------------------------------------------------------------------------------------------------
const profileFile = path.join(home, '.tenjin-skills', 'job-search', 'profile.json');
const save = (name, value) => { const f = path.join(home, name); fs.writeFileSync(f, typeof value === 'string' ? value : JSON.stringify(value)); return f; };
const jobAt = (n, salary, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, company: `Acme ${n}`, city: 'Toronto', country: 'CA', status: 'shortlisted', mark: 'fit', fit: 90, placeFit: 'yes', fieldMap: { pay: { source: 'wanted_pay' } }, questions: [{ ...FIELD }], salary, ...over });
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
  return { prompt: asked.prompt, waiting: waiting.map((j) => j.key), next: r.json.next };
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
  assert.deepEqual(set.payAgain, [a.key, b.key]);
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
  const ask = (name, shows) => { const p = J('write-prompt', '--round').json; assert.match(p.prompt, shows); ids[name] = /--part-id (\S+)/.exec(p.next)[1]; };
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
  assert.deepEqual(J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'I want 170k CAD base.')).json.payAgain, [a.key]);
  const no = check(a, steps[0]);
  assert.deepEqual([no.code, no.json.why], [4, 'sheet_changed']);
  assert.equal(jobNow(b).sheet.hash, hash);
  J('batch', 'close');
  // a new rule builds every sheet again, but not one that is going out: its result can still be recorded
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I used no AI').code, 0);
  assert.equal(J('ops', JSON.stringify([{ op: 'transition', key: b.key, to: 'submitted' }])).code, 0);
  assert.equal(jobNow(b).status, 'submitted');
});

test('a note that changes while a filled form waits in its tab: the person hears that the tab has the old pay, and it never goes out twice', () => {
  const [a, b] = [jobAt(1, '140000-180000 CAD'), jobAt(2, '140000-180000 CAD')];
  put(a, b);
  round(usual);
  for (const j of [a, b]) { J('ask', 'approval', '--key', j.key); assert.equal(J('approve', j.key).code, 0); }
  store.updateState((s) => { for (const j of [a, b]) s.jobs[j.key].fillReady = { at: new Date().toISOString(), tab: 't1' }; });
  const set = J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'I want 170k CAD base.')).json;
  assert.equal(set.payAgain, undefined);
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

// Every prompt that goes out for one form, with a writer that reads the field as `source` and offers a pay each time.
const PRIVATE = 'I was laid off at Globex';
const promptsFor = (field, source, over = {}) => {
  prefs.setNote(`${NOTE} ${PRIVATE}.`);
  const j = jobAt(1, null, { fieldMap: {}, questions: [{ ...FIELD, ...field }], ...over });
  put(j);
  const prompts = [];
  while (J('work') && jobNow(j).needsWriting) {
    assert.ok(prompts.length < 3, 'the form goes round and round');
    prompts.push(J('write-prompt', '--round').json.prompt);
    const read = source === 'wanted_pay' ? { source, pay: says(150000) } : source;
    const r = J('write-result', '--round', '--result', save('round.json', { map: { [j.key]: { pay: read } }, answers: { [j.key]: { pay: 'Yes.' } } }), ...partId(home));
    assert.equal(r.code, 0, r.stdout);
    assert.equal(Boolean(r.json.payAgain), jobNow(j).needsWriting, 'the hand-in says when the form needs the writer once more');
  }
  return { sent: prompts.map((x) => x.includes(PRIVATE)), pay: paid(j) };
};
for (const [label, required, source] of [
  ['Will you pay for your own relocation?', true, 'work'],
  ['Do you have experience with pay equity?', true, 'none'],
  ['What is your current salary?', true, 'other_pay'],
  ['Desired salary', false, 'wanted_pay'],
]) test(`the note never leaves with a form that does not require the pay they want: "${label}"${required ? '' : ', optional'}`, () => {
  assert.deepEqual(promptsFor({ label, required }, source).sent, [false]);
});

test('a required pay field gets the note only once the writer has read it as one, whatever its words; a pay given without the note never counts', () => {
  for (const label of ['Desired salary', 'What number would make you move?']) assert.deepEqual(promptsFor({ label }, 'wanted_pay'), { sent: [false, true], pay: '150000 CAD' }, label);
  assert.deepEqual(promptsFor({ label: 'Desired salary' }, 'wanted_pay', { fieldMap: { pay: { source: 'wanted_pay' } } }), { sent: [true], pay: '150000 CAD' }, 'a field already read as pay takes one trip');
});

test('a pay field whose required mark nobody saw sends no note and gets no pay', () => {
  const j = jobAt(1, null, { fieldMap: {}, questions: undefined });
  put(j);
  prefs.setNote(`${NOTE} ${PRIVATE}.`);
  J('sheet', 'build', j.key, '--questions', save('q.json', [{ ...FIELD, required: null }]));
  J('work');
  const { prompt } = J('write-prompt', '--round').json;
  assert.equal(prompt.includes(PRIVATE), false);
  J('write-result', '--round', '--result', save('round.json', { map: { [j.key]: { pay: { source: 'wanted_pay', pay: says(150000) } } }, answers: {} }), ...partId(home));
  assert.deepEqual([paid(j), jobNow(j).needsWriting, jobNow(j).sheet.unanswered.map((u) => u.id)], [undefined, false, ['pay']]);
});

test('a form the writer keeps reading without a pay asks the person after its one trip with the note', () => {
  const j = jobAt(1, null, { fieldMap: {} });
  put(j);
  round(() => undefined);
  assert.match(round(() => undefined).prompt, /150k/);
  assert.deepEqual([jobNow(j).needsWriting, jobNow(j).sheet.unanswered.length], [false, 1]);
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
  assert.deepEqual(jobs.map((j) => writingHold(store.loadState(), jobNow(j), { applyMode: 'auto_no_new' })), [null, null], 'a clear pay goes out with no yes');
  assert.deepEqual(jobs.map((j) => jobNow(j).parked), [null, null]);
});

test('after the update, sending automatically holds a pay the skill picked until the person was told; other jobs go on, and so does the pay of someone who lets new answers go out', () => {
  const plain = jobAt(2, null, { questions: [{ id: 'email', label: 'Email', required: true, type: 'input_text' }], fieldMap: { email: { source: 'email' } }, mappedAt: 'x' });
  const next = () => {
    J('batch', 'open', '--unattended');
    const keys = (J('apply', 'next', '--all', '--unattended').json.handouts || []).map((h) => h.key).sort();
    store.updateState((s) => { for (const j of Object.values(s.jobs)) delete j.inFlight; });
    J('batch', 'close');
    return keys;
  };
  const start = (autoAllow) => {
    store.updateState((s) => { s.jobs = {}; });
    J('profile', 'set', JSON.stringify({ applyMode: 'auto_no_new', autoAllow, places: ['Toronto'], facts: { email: 'pat@example.test' } }));
    J('consent', 'record', 'unattended');
    testFormSeen(store);
    const j = jobAt(1, '140000-180000 CAD');
    put(j, { ...plain });
    round(usual);
    store.updateState((s) => { s.notesSeen = 9; for (const x of Object.values(s.jobs)) x.wantsFor = wantsNow(); });
    return j;
  };
  // the forms the watcher may wake the agent for
  const wakesFor = () => workList().items.filter((i) => i.reason === 'apply_ready' && !i.waitsForPerson).map((i) => i.key).sort();
  const j = start(['terms']);
  assert.deepEqual([wakesFor(), next()], [[plain.key], [plain.key]], 'nothing wakes for a form that cannot go out yet');
  J('batch', 'open', '--unattended');
  assert.equal(J('notes', 'seen').code, 4, 'nobody was there to be told');
  J('batch', 'close');
  assert.match(J('report', '--unattended').stdout, /pay answer wait/);
  J('notes', 'seen');
  assert.ok(wakesFor().includes(j.key));
  assert.ok(next().includes(j.key), 'told: it goes out with no other step');
  assert.ok((start(['terms', 'answers']), next()).includes(j.key));
});

test('a pay whose currency is unclear is asked once for every form, and the answer goes into the note', () => {
  prefs.setNote('Backend roles in Toronto. I want 150k.');
  const jobs = [jobAt(1, '140000-180000 CAD'), jobAt(2, null)];
  put(...jobs, jobAt(3, null, { questions: [{ ...FIELD, required: false }] }));
  round(() => null);
  assert.deepEqual(store.loadState().jobs['https://boards.greenhouse.io/acme/jobs/3'].status, 'apply_ready', 'an optional pay field stays blank and holds nothing');
  const card = J('ask', 'facts').json;
  assert.equal(card.cards ? card.cards.flatMap((c) => c.questions).length : card.questions.length, 1, 'one question, though two forms need it');
  const id = Object.keys(store.loadState().factPlan)[0];
  assert.match(J('facts', 'answer', id, '$150k base').json.error, /currency code/);
  assert.equal(J('facts', 'answer', id, '150k CAD base').code, 0);
  assert.match(prefs.noteOf(), /I want 150k\.\nPay to ask for on forms: 150k CAD base$/);
  round(usual);
  assert.deepEqual(jobs.map(paid), ['160000 CAD', '160000 CAD']);
});

test('the yes card of one job asks the same general question, and its answer goes into the note too', () => {
  prefs.setNote('Backend roles in Toronto.');
  const a = jobAt(1, null, { questions: [{ ...FIELD, type: 'multi_value_single_select', options: ['$140,000 - $160,000', '$160,000 - $180,000'] }] });
  put(a);
  round(() => null);
  const card = J('ask', 'approval', '--key', a.key).json;
  assert.deepEqual(card.plain.map((x) => x.fact), ['wanted_pay']);
  assert.doesNotMatch(card.plain[0].plain, /Acme|\$140,000 - \$160,000/, 'no job and no choice of one form');
  assert.equal(J('approve', a.key, '--facts', '{"wanted_pay":"150k CAD base"}').code, 0);
  assert.match(prefs.noteOf(), /150k CAD base/);
  assert.equal(jobNow(a).needsWriting, true);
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
  assert.equal(J('answer', 'add', '--label', FIELD.label, '--value', '120000 USD').code, 2, 'no pay is saved for every form');
  assert.equal(J('fact', 'set', 'salary_expectation', '120000 USD').code, 2);
  // current or past pay is the person's to say, for one job
  const past = jobAt(3, null, { questions: [{ id: 'pay', label: 'Current base salary', required: true, type: 'input_text' }], fieldMap: { pay: { source: 'other_pay' } }, mappedAt: 'x' });
  const sheet = sheets.buildSheet({ job: past, questions: past.questions, profile: {}, answers: [] });
  assert.deepEqual([sheet.fields, sheet.unanswered.map((u) => u.ask)], [[], [true]]);
});
