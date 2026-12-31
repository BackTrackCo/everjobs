// What an employer gets, on a form of our own that counts it (helpers/test-form.mjs): a form goes out once, only after its own tab was
// read back with no required field blank, and nothing goes out while sending is paused or when nobody can tell what happened.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { JOBS, fixture, mkJob, noReferrals, runJobs, testFormSeen, tmpHome, wantsNow } from './helpers/env.mjs';
import { CONFIRMATION, openTab, testForm } from './helpers/test-form.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const sheets = await import(`${S}sheet.mjs`);
const { questionKey } = await import(`${S}fields.mjs`);
const { park, unpark } = await import(`${S}work.mjs`);
const { IN_FLIGHT_MS } = await import(`${S}apply.mjs`);
const { placesUsed } = await import(`${S}sends.mjs`);
const J = (...a) => runJobs(home, a);
const open = [];
after(() => Promise.all(open.map((f) => f.close())));
const FACTS = { email: 'pat@example.test', phone: '+1 416 555 0123' };

// The job's fields as the page gives them; the bonus is a money field, as the writer's map says.
const FIELDS = [
  { id: 'email', label: 'Email', required: true },
  { id: 'phone', label: 'Phone', required: true, shows: 'phone' },
  { id: 'bonus', label: 'Expected signing bonus', required: true, shows: 'money' },
  { id: 'notes', label: 'Anything else?' },
];
const ANSWERS = { bonus: '150000' };
const saved = []; // the answers the person typed for these jobs, as the skill keeps them

// A job on a test form of its own, prepared and with its sheet checked.
async function jobOn(n, fields = FIELDS, answers = ANSWERS, facts = FACTS) {
  const form = await testForm(fields);
  open.push(form);
  const questions = fields.map((f) => ({ required: false, type: f.options ? 'multi_value_single_select' : 'input_text', options: [], ...f }));
  const job = mkJob({ key: `https://jobs.site${n}.test/${n}`, ats: 'employer_site', company: `Co${n}`, status: 'prepared', fit: 95, mark: 'fit', action: 'send', verifiedAt: new Date().toISOString(), questions, form: { ...Object.fromEntries(fields.map((f) => [f.id, { from: 'ask' }])), email: { is: 'email' }, phone: { is: 'phone' }, location: { is: 'location' } } });
  job.employerPosting = { url: form.url, system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed' };
  const typed = fields.filter((f) => answers[f.id]).map((f) => ({ q: questionKey(f), field: f.id, how: 'typed', ...(answers[f.id].answer ? answers[f.id] : { answer: answers[f.id] }), type: f.options ? 'multi_value_single_select' : 'input_text', source: job.key, perJob: true }));
  job.sheet = sheets.buildSheet({ job, questions, profile: { facts }, answers: typed });
  const c = sheets.checkSheet(job.sheet);
  assert.equal(c.ok, true, c.problems.join('; '));
  Object.assign(job.sheet, { passed: true });
  job.status = 'apply_ready';
  saved.push(...typed);
  return { form, job };
}
const load = (jobs, { profile = {}, auto = false } = {}) => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) { s.jobs[j.key] = j; if (!auto) s.approvals[j.key] = { sheetHash: j.sheet.hash }; } });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  fs.writeFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'answers.json'), JSON.stringify({ entries: saved }));
  assert.equal(J('profile', 'set', JSON.stringify({ facts: FACTS, places: ['Berlin'], eeoText: 'Decline every voluntary demographic question (test placeholder).', ...profile })).code, 0);
  noReferrals();
  store.updateState((s) => { for (const j of Object.values(s.jobs)) j.wantsFor = wantsNow(); });
};
const jobNow = (job) => store.loadState().jobs[job.key];

// One helper's work on a handout: the live form checked in its own tab, then filled from the handout.
async function fillIn(h, { tab, live = (f) => f } = {}) {
  const t = tab || await openTab(h.url);
  const c = runJobs(home, ['sheet', 'check', h.key, '--live', '-', '--step', h.step, '--tab', t.id], { input: JSON.stringify(t.live().map(live)) });
  assert.equal(c.code, 0, c.stdout);
  t.fill([...h.fields, ...(c.json.alsoFill || [])]);
  return { ...t, hash: c.json.sheetHash || h.sheetHash };
}
const mayArgs = (h, t, { tab = t.id, url = t.url } = {}) => ['may-submit', h.step, t.hash, '--tab', tab, '--url', url, '--read', '-'];
const may = (h, t, { read = t.read(), ...o } = {}) => runJobs(home, mayArgs(h, t, o), { input: JSON.stringify(read) });

// What a helper's result records: the step of its handout, and what the employer's page said.
const sentOps = ({ key, step }, confirmation) => J('ops', JSON.stringify([{ op: 'transition', key, to: 'submitted', step, ...(confirmation ? { confirmation } : {}) }]));
const nextHandout = (...f) => { const r = J('apply', 'next', ...f); assert.ok(r.json.handout, r.stdout); return r.json.handout; };

test('no look at the form, an old one, one of another tab or another page, or a blank required field: nothing goes out. The filled form goes out once, and the record has what it held', async () => {
  const { form, job } = await jobOn(1);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  assert.equal(runJobs(home, ['may-submit', h.step, t.hash], {}).json.why, 'no_read_back');
  assert.equal(may(h, t, { tab: 'tab-of-another-job' }).json.why, 'other_tab');
  assert.equal(may(h, t, { url: 'https://example.test/apply' }).json.why, 'other_page');
  assert.equal(runJobs(home, ['may-submit', 'an-old-step', t.hash, '--tab', t.id, '--url', t.url, '--read', '-'], { input: JSON.stringify(t.read()) }).json.why, 'step_over');
  assert.equal(runJobs(home, ['may-submit', h.step, 'an-old-sheet', '--tab', t.id, '--url', t.url, '--read', '-'], { input: JSON.stringify(t.read()) }).json.why, 'sheet_changed');
  assert.deepEqual(t.read().map((f) => f.value), ['pat@example.test', '(416) 555-0123', '$150,000', ''], 'the page writes the phone and the money its own way');
  const part = may(h, t, { read: [{ id: 'email', label: 'Email', value: '' }] });
  assert.deepEqual([part.code, part.json.why, part.json.fields.map((f) => f.id)], [4, 'left_blank', ['email']]);
  assert.equal(form.received.length, 0);
  assert.equal(may(h, t, { read: { fields: t.read().slice(1), frames: [] } }).code, 0, 'the object that the page script returns is taken too, and a field it leaves out holds its answer');
  assert.equal(await t.submit(), CONFIRMATION);
  assert.equal(may(h, t).json.why, 'already_checked', 'one pass, one click');
  assert.equal(sentOps(h, CONFIRMATION).code, 0);
  assert.deepEqual(form.received, [{ email: 'pat@example.test', phone: '(416) 555-0123', bonus: '$150,000', notes: '' }]);
  assert.equal(jobNow(job).status, 'submitted');
  assert.equal(store.loadState().sendPause, null);
  assert.deepEqual(J('apply', 'next').json.wentOut, [{ key: job.key, company: 'Co1', title: job.title, confirmation: CONFIRMATION }], 'told once');
  assert.equal(J('apply', 'next').json.wentOut, undefined);
  // the person can see what went out: every field with its value and where it came from, and what the employer's page said
  assert.deepEqual(J('report').json.sent.map((x) => [x.company, x.confirmation]), [['Co1', CONFIRMATION]]);
  const sent = J('sent', job.key).json;
  assert.deepEqual([sent.company, sent.outcome, sent.confirmation], ['Co1', 'sent', CONFIRMATION]);
  assert.deepEqual(sent.fields.map((f) => [f.label, f.value, f.from]), [['Email', 'pat@example.test', 'your profile'], ['Phone', '(416) 555-0123', 'your profile'], ['Expected signing bonus', '$150,000', 'your answer']]);
  assert.deepEqual(sent.fields.map((f) => f.approved), [undefined, '+1 416 555 0123', '150000']);
  J('batch', 'close');
});

test('words that change while a form is being filled: a yes to that exact form stands', async () => {
  const { form, job } = await jobOn(27);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  const note = path.join(home, 'words.txt');
  fs.writeFileSync(note, 'Just show me jobs from now on.');
  assert.equal(J('prefs', 'set', '--file', note, '--wants', 'changed').code, 0);
  assert.equal(may(h, t).json.ok, true);
  J('batch', 'close');
  assert.equal(form.received.length, 0);
});

test('a required field left blank is filled again once; the second time the job waits for the person', async () => {
  const { form, job } = await jobOn(2);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  t.set('bonus', '');
  const first = may(h, t);
  assert.deepEqual([first.json.why, first.json.held, first.json.fields.map((f) => [f.label, f.why])], ['left_blank', undefined, [['Expected signing bonus', 'blank']]]);
  assert.equal(may(h, t).json.held, 'fill_problem');
  assert.deepEqual(jobNow(job).parked.reasons, ['fill_problem']);
  assert.equal(may(h, t).code, 4, 'the step is over');
  assert.equal(form.received.length, 0);
  J('batch', 'close');
});

test('the same fields at two employers on one hiring site: only the job\'s own posting passes, however its page is written', async () => {
  const { checkFilled } = await import(`${S}sends.mjs`);
  const [A, B] = ['6f1c1a52-6a0e-4a43-9a43-0d6a2f4f1a01', '0b7e5c3e-93f4-4b53-8b7e-5d1f0c2ab902'];
  const read = [{ id: 'email', label: 'Email', value: 'pat@example.test' }];
  const sheet = { fields: [{ id: 'email', label: 'Email', value: 'pat@example.test', tag: 'fact' }] };
  const at = (employerPosting) => (url) => checkFilled({ key: 'k', employerPosting, sheet, inFlight: { step: 's', tab: 't' } }, { tab: 't', url, read }).why || 'ok';
  const lever = at({ system: 'lever', token: 'alpha', jobId: A, url: `https://jobs.lever.co/alpha/${A}` });
  assert.deepEqual([`https://jobs.lever.co/alpha/${A}/apply?source=x`, `https://jobs.lever.co/beta/${B}/apply`, `https://jobs.lever.co/alpha/${B}/apply`, 'https://jobs.lever.co/alpha', 'https://example.test/apply'].map(lever), ['ok', 'other_page', 'other_page', 'other_page', 'other_page']);
  // one board, whatever case its name is written in
  const ashby = at({ system: 'ashby', token: 'alpha', jobId: A, url: `https://jobs.ashbyhq.com/alpha/${A}` });
  assert.deepEqual([`https://jobs.ashbyhq.com/Alpha/${A}/application`, `https://jobs.ashbyhq.com/Beta/${A}/application`].map(ashby), ['ok', 'other_page']);
  // Greenhouse's embed can leave the board out, and never the job
  const gh = at({ system: 'greenhouse', token: 'alpha', jobId: '101', url: 'https://boards.greenhouse.io/alpha/jobs/101' });
  assert.deepEqual(['https://job-boards.greenhouse.io/alpha/jobs/101#app', 'https://boards.greenhouse.io/embed/job_app?token=101', 'https://boards.greenhouse.io/embed/job_app?for=beta&token=101', 'https://boards.greenhouse.io/embed/job_app?for=alpha&token=202'].map(gh), ['ok', 'ok', 'other_page', 'other_page']);
  const own = at({ system: 'employer_site', token: null, jobId: null, url: 'https://careers.alpha.test/roles/7?gh_jid=101' });
  assert.deepEqual(['https://careers.alpha.test/roles/7/?gh_jid=101', 'https://careers.alpha.test/roles/8?gh_jid=202', 'https://careers.beta.test/?gh_jid=101'].map(own), ['ok', 'other_page', 'other_page']);
  // a page of no known board: its host, as before
  const plain = at({ system: 'employer_site', token: null, jobId: null, url: 'https://careers.alpha.test/roles/7' });
  assert.deepEqual(['https://careers.alpha.test/roles/7/apply', 'https://careers.beta.test/roles/7'].map(plain), ['ok', 'other_page']);
});

test('the form as the page script gives it: a field that has an answer, optional or not, and no text, no pick, no tick or no file is blank, and one that nobody read is named as that', async () => {
  const { readBack } = await import(`${S}sends.mjs`);
  const { fields: read } = fixture('read-form-output.json');
  const row = (id) => read.find((r) => r.id === id);
  const sheet = { fields: ['email', 'phone', 'office', 'visa', 'lang', 'why', 'truth', 'resume'].map((id) => ({ id, label: row(id).label, value: 'x', required: id !== 'lang' })) };
  const blank = (now = {}) => readBack({ sheet, questions: read }, read.map((r) => (r.id in now ? { ...r, value: now[r.id] } : r))).blank.map((f) => [f.id, f.why]);
  assert.deepEqual(blank(), [], 'the optional cover letter and source, which the script could not read, stop nothing');
  assert.deepEqual(blank({ email: '', visa: [], truth: false, resume: [], lang: [] }), [['email', 'blank'], ['visa', 'blank'], ['lang', 'blank'], ['truth', 'blank'], ['resume', 'blank']]);
  assert.deepEqual(blank({ resume: undefined }), [['resume', 'not read']]);
});

test('a question that comes up after the live check: a blank one that the form requires, or may require, is not sent, and the next live check gives it to the writer; an optional one stays blank', async () => {
  const { form, job } = await jobOn(40);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  t.add({ id: 'month', label: 'Which month can you start?', required: true });
  const no = may(h, t);
  assert.deepEqual([no.code, no.json.fields.map((f) => f.id)], [4, ['month']]);
  assert.match(no.json.next, /check the live form again/);
  // the same with no mark that anyone saw
  assert.deepEqual(may(h, t, { read: t.read().map(({ required, ...f }) => (f.id === 'month' ? f : { ...f, required })) }).json.fields.map((f) => f.id), ['month']);
  assert.equal(form.received.length, 0);
  J('batch', 'close');
  const { form: form2, job: job2 } = await jobOn(41);
  load([job2]);
  J('batch', 'open');
  const h2 = nextHandout();
  const t2 = await fillIn(h2);
  t2.add({ id: 'month', label: 'Which month can you start?', required: true });
  const again = runJobs(home, ['sheet', 'check', h2.key, '--live', '-', '--step', h2.step, '--tab', t2.id], { input: JSON.stringify(t2.live()) });
  assert.deepEqual([again.code, again.json.readAgain], [4, [job2.key]], again.stdout);
  const back = jobNow(job2);
  assert.deepEqual([back.status, back.inFlight, back.parked, back.sheet.unmapped.map((u) => u.label)], ['shortlisted', null, null, ['Which month can you start?']], 'the writer reads it before anyone is asked');
  assert.equal(form2.received.length, 0);
  J('batch', 'close');
  const { job: job3 } = await jobOn(42);
  load([job3]);
  J('batch', 'open');
  const h3 = nextHandout();
  const t3 = await fillIn(h3);
  t3.add({ id: 'extra', label: 'Anything to add?', required: false });
  assert.equal(may(h3, t3).code, 0);
  J('batch', 'close');
});

test('a control that the page gives no id, or another id than the board\'s list, is still the field it is', async () => {
  const fields = [...FIELDS.slice(0, 2), { id: 'location', label: 'Location (City)', required: true }];
  const { form, job } = await jobOn(22, fields, { location: 'Berlin' });
  form.fields = [FIELDS[0], { ...FIELDS[1], id: undefined }, { ...fields[2], id: 'candidate-location' }];
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  assert.deepEqual(t.read().map((f) => f.id), ['email', undefined, 'candidate-location']);
  assert.equal(may(h, t).code, 0);
  await t.submit();
  assert.equal(form.received[0]['candidate-location'], 'Berlin');
  J('batch', 'close');
});

const TWICE = ({ ids = true, after = true } = {}) => [
  { id: 'email', label: 'Email', required: true },
  { id: 'q1', label: 'Have you worked here before?', required: true, options: ['Yes', 'No'] },
  { ...(ids ? { id: 'q1b' } : {}), label: 'If yes, please explain', ...(after ? { parent: 'Have you worked here before?' } : {}), required: true },
  { ...(ids ? { id: 'q2b' } : {}), label: 'If yes, please explain', ...(after ? { parent: 'Do you know anyone here?' } : {}), required: true },
];

test('two fields with one name: the page\'s own ids, or the question before each, say which is which; with neither the form waits for the person', async () => {
  const answers = { q1: 'Yes', q1b: 'An internship in 2024.', q2b: 'Sam, from school.' };
  const { form, job } = await jobOn(3, TWICE(), answers);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  const right = t.read();
  assert.deepEqual(right.slice(2).map((f) => f.value), ['An internship in 2024.', 'Sam, from school.']);
  assert.equal(may(h, t).code, 0);
  await t.submit();
  assert.deepEqual([form.received.length, form.received[0].q1b, form.received[0].q2b], [1, 'An internship in 2024.', 'Sam, from school.']);
  J('batch', 'close');
  // the same page with no ids on the two: the question before each one says which it is
  const named = await jobOn(5, TWICE(), answers);
  named.form.fields = TWICE({ ids: false });
  load([named.job]);
  J('batch', 'open');
  const n = await openTab(nextHandout().url);
  const told = runJobs(home, ['sheet', 'check', named.job.key, '--live', '-'], { input: JSON.stringify(n.live()) });
  assert.equal(told.code, 0, told.stdout);
  J('batch', 'close');
  // with nothing before them either, nobody can tell
  const other = await jobOn(4, TWICE(), answers);
  other.form.fields = TWICE({ ids: false, after: false });
  load([other.job]);
  J('batch', 'open');
  const h2 = nextHandout();
  const t2 = await openTab(h2.url);
  const c = runJobs(home, ['sheet', 'check', h2.key, '--live', '-', '--step', h2.step, '--tab', t2.id], { input: JSON.stringify(t2.live()) });
  assert.equal(c.code, 4, c.stdout);
  assert.deepEqual(jobNow(other.job).parked.reasons, ['same_label']);
  assert.notEqual(may(h2, { ...t2, hash: h2.sheetHash }).code, 0);
  assert.equal(other.form.received.length, 0);
  J('batch', 'close');
});

// Two real `J` processes at the same moment.
const together = (list) => Promise.all(list.map(({ args, input }) => new Promise((done) => {
  const p = spawn(process.execPath, [JOBS, ...args], { env: { ...process.env, HOME: home } });
  let text = '';
  p.stdout.on('data', (d) => { text += d; });
  p.on('close', (code) => done({ code, json: JSON.parse(text) }));
  p.stdin.end(input);
})));
const AUTO = { applyMode: 'auto_no_new' };

test('one place, and two helpers at their last check together (a slow one, and the one whose job got its place after 20 minutes): one application goes out', async () => {
  const [slow, better] = [await jobOn(5), await jobOn(6)];
  park(better.job, ['upload_blocked']); // the person clears it a little later
  load([better.job, slow.job], { auto: true, profile: AUTO });
  assert.equal(J('rules', 'add', '--effect', 'period_max', '--value', '1', '--words', 'one a day').code, 0);
  assert.equal(J('consent', 'record', 'unattended').code, 0);
  testFormSeen(store);
  J('batch', 'open', '--unattended');
  const h1 = nextHandout('--unattended');
  assert.equal(h1.key, slow.job.key);
  const t1 = await fillIn(h1);
  store.updateState((s) => { s.jobs[h1.key].inFlight.at = new Date(Date.now() - IN_FLIGHT_MS - 1000).toISOString(); unpark(s.jobs[better.job.key]); });
  const h2 = nextHandout('--unattended');
  assert.equal(h2.key, better.job.key);
  const t2 = await fillIn(h2);
  const rs = await together([[h1, t1], [h2, t2]].map(([h, t]) => ({ args: mayArgs(h, t), input: JSON.stringify(t.read()) })));
  await Promise.all(rs.map((r, i) => r.code === 0 && [t1, t2][i].submit()));
  assert.deepEqual(rs.map((r) => r.json.why || 'ok').sort(), ['ok', 'period_max']);
  assert.equal(slow.form.received.length + better.form.received.length, 1);
  J('batch', 'close');
});

// Helper A was too slow, so the job went out to helper B: two steps for one job, and A's result comes late.
const late = {
  'a bot check': (h) => J('stop', h.key, '--step', h.step, '--kind', 'captcha'),
  'a bot check after the fill': (h) => J('stop', h.key, '--step', h.step, '--kind', 'captcha', '--filled'),
  'a stop with no step': (h) => J('stop', h.key, '--kind', 'captcha'),
  'a refusal of the page': (h) => J('stop', h.key, '--step', h.step, '--kind', 'fill_problem', '--not-sent', 'enter a valid email'),
  'a stop that nobody can judge': (h) => J('stop', h.key, '--step', h.step, '--kind', 'unknown_field'),
  'a page that says it went out': (h) => sentOps(h, 'Thanks from the first helper'),
  'the same with no step': (h) => sentOps({ key: h.key }, 'Thanks from nobody'),
};
async function twoSteps(n) {
  const { form, job } = await jobOn(n);
  load([job]);
  J('batch', 'open');
  const old = nextHandout();
  store.updateState((s) => { s.jobs[job.key].inFlight.at = new Date(Date.now() - IN_FLIGHT_MS - 1000).toISOString(); });
  const h = nextHandout();
  return { form, job, old, h, t: await fillIn(h) };
}

// All that a late result could change: the job, its place in the count, the pauses, and the record that the person can ask for.
const picture = (job) => { const { jobs, handouts, stops, sendPause, applications } = store.loadState(); return { job: jobs[job.key], handouts, stops, sendPause, applications, sent: J('sent', job.key).json }; };

test('a late result of an earlier step changes nothing while the step that passed its last check waits for its own, and nothing once that is in', async () => {
  const { form, job, old, h, t } = await twoSteps(41);
  assert.equal(may(h, t).code, 0);
  const nothing = (when) => { for (const [what, tell] of Object.entries(late)) { const before = picture(job); assert.notEqual(tell(old).code, 0, `${when}: ${what}`); assert.deepEqual(picture(job), before, `${when}: ${what}`); } };
  nothing('no result yet');
  assert.equal(jobNow(job).send.outcome, 'not_known_yet');
  assert.equal(await t.submit(), CONFIRMATION);
  assert.equal(sentOps(h, CONFIRMATION).code, 0, 'its own result still counts');
  nothing('confirmed');
  const sent = J('sent', job.key).json;
  assert.deepEqual([sent.step, sent.outcome, sent.confirmation, jobNow(job).status, jobNow(job).parked ?? null], [h.step, 'sent', CONFIRMATION, 'submitted', null]);
  assert.equal(form.received.length, 1);
  J('batch', 'close');
});

test('"pause" while a helper fills: its last check says no and nothing more is handed out, until the person says go on', async () => {
  const [a, b] = [await jobOn(8), await jobOn(9)];
  load([a.job, b.job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  assert.equal(J('sending', 'pause', 'hold on a minute').code, 0);
  assert.equal(may(h, t).json.why, 'sending_paused');
  assert.equal(J('apply', 'next', '--all').json.handout, null);
  assert.equal(J('report').json.sendingPaused.words, 'hold on a minute');
  assert.equal(a.form.received.length, 0);
  assert.equal(J('sending', 'resume').code, 0);
  assert.equal(may(h, t).code, 0, 'the same filled form goes on');
  J('batch', 'close');
});

test('an application that went out with no passed check stops all sending until the person looked', async () => {
  const [a, b] = [await jobOn(10), await jobOn(11)];
  load([a.job, b.job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  await t.submit(); // the helper skipped the last check
  sentOps(h, CONFIRMATION);
  assert.equal(jobNow(a.job).status, 'submitted', 'what went out is recorded');
  assert.equal(J('apply', 'next', '--all').json.handout, null);
  const { why, company } = J('report').json.sendingPaused;
  assert.deepEqual([why, company], ['unchecked_send', 'Co10']);
  assert.equal(J('sending', 'resume').code, 0);
  assert.equal(nextHandout().key, b.job.key);
  J('batch', 'close');
});

test('a yes to a filled form: the same tab is read back again, and one with a field that is blank by now is not sent', async () => {
  const { form, job } = await jobOn(18, FIELDS, { bonus: { answer: '150000', how: 'approved' } });
  load([job]);
  assert.equal(J('fillonly', job.key, 'on').code, 0);
  J('batch', 'open');
  const h = nextHandout();
  assert.equal(h.submit, false);
  const t = await fillIn(h);
  const done = (read) => runJobs(home, ['fill', 'done', h.step, '--tab', t.id, '--url', t.url, '--read', '-'], { input: JSON.stringify(read) });
  assert.equal(done(null).json.why, 'no_read_back', 'a fill nobody looked at is not ready for the person');
  assert.equal(done([{ id: 'email', label: 'Email', value: '' }, { id: 'phone', label: 'Phone' }]).code, 0, 'the person submits this one, so what is blank is theirs to fill');
  const [seen] = J('report').json.filled;
  assert.deepEqual([seen.company, seen.blank, seen.notRead], ['Co18', ['Email'], ['Phone']], 'what nobody could read is not called blank');
  assert.equal(may(h, t).code, 4, 'the fill is over: only the person\'s word sends it');
  J('ask', 'approval', '--key', job.key);
  assert.equal(J('approve', job.key, '--submit-now').code, 0);
  const h2 = nextHandout();
  assert.deepEqual([h2.submit, h2.tab], [true, t.id]);
  t.set('email', '');
  const live = runJobs(home, ['sheet', 'check', h2.key, '--live', '-', '--step', h2.step, '--tab', t.id], { input: JSON.stringify(t.live()) });
  assert.equal(live.code, 0, live.stdout);
  const t2 = { ...t, hash: h2.sheetHash };
  assert.deepEqual(may(h2, t2).json.fields.map((f) => f.id), ['email']);
  t.set('email', 'pat@example.test');
  assert.equal(may(h2, t2).code, 0);
  await t.submit();
  assert.equal(sentOps(h2).code, 0);
  assert.deepEqual([form.received.length, store.loadState().sendPause], [1, null]);
  assert.equal(placesUsed(store.loadState(), {}), 1, 'filled, then sent: one application');
  assert.deepEqual(J('report').json.sent.map(({ confirmation, weChose }) => [confirmation, weChose]), [['none seen', [{ label: 'Expected signing bonus', value: '$150,000', from: 'written for this job, with your yes' }]]], 'and what the skill wrote on it');
  J('batch', 'close');
});

const later = (job) => store.updateState((s) => { const at = new Date(Date.now() - IN_FLIGHT_MS - 1000).toISOString(); s.jobs[job.key].mayAt = at; s.jobs[job.key].inFlight.at = at; });

test('no result after the last check: it is told as unknown, keeps its place, is never sent again on its own, and the person\'s word settles it', async () => {
  const [a, b] = [await jobOn(12), await jobOn(13)];
  load([a.job, b.job], { auto: true, profile: AUTO });
  assert.equal(J('rules', 'add', '--effect', 'period_max', '--value', '1', '--words', 'one a day').code, 0);
  assert.equal(J('consent', 'record', 'unattended').code, 0);
  testFormSeen(store);
  J('batch', 'open', '--unattended');
  const h = nextHandout('--unattended');
  const t = await fillIn(h);
  assert.equal(may(h, t).code, 0);
  later(a.job);
  J('batch', 'close');
  J('batch', 'open', '--unattended');
  const r = J('apply', 'next', '--all', '--unattended').json;
  assert.deepEqual([r.handouts, r.queue.filter((q) => q.key === b.job.key)], [[], [{ key: b.job.key, reason: 'period_max' }]], 'it may have gone out, so it counts');
  assert.deepEqual(jobNow(a.job).parked.reasons, ['sent_unknown']);
  assert.deepEqual(J('report').json.maybeSent.map((x) => x.key), [a.job.key]);
  assert.equal(J('sent', a.job.key).json.outcome, 'unknown');
  // it did not go out: the place is free again
  J('batch', 'close');
  assert.equal(J('unpark', a.job.key).code, 0);
  assert.equal(J('sent', a.job.key).json.outcome, 'not_sent');
  J('batch', 'open', '--unattended');
  assert.equal(J('apply', 'next', '--all', '--unattended').json.handouts.length, 1);
  J('batch', 'close');
});

test('a failure before the submit gives the place back; one after it keeps it unless the page showed that nothing went out', async () => {
  const jobs = [await jobOn(14), await jobOn(15), await jobOn(16)];
  load(jobs.map((x) => x.job), { auto: true, profile: AUTO });
  assert.equal(J('rules', 'add', '--effect', 'period_max', '--value', '1', '--words', 'one a day').code, 0);
  assert.equal(J('consent', 'record', 'unattended').code, 0);
  testFormSeen(store);
  J('batch', 'open', '--unattended');
  const h1 = nextHandout('--unattended');
  J('stop', h1.key, '--step', h1.step, '--kind', 'unknown_field', '--unattended');
  const h2 = nextHandout('--unattended');
  assert.notEqual(h2.key, h1.key, 'the place went to the next job');
  const t2 = await fillIn(h2);
  J('apply', 'next', '--unattended'); // nothing more to hand out: the round stays open while this form is filled
  assert.equal(may(h2, t2).code, 0);
  J('stop', h2.key, '--step', h2.step, '--kind', 'unknown_field', '--not-sent', 'the page says: please enter a valid email', '--unattended');
  const h3 = nextHandout('--unattended');
  assert.ok(![h1.key, h2.key].includes(h3.key));
  const t3 = await fillIn(h3);
  assert.equal(may(h3, t3).code, 0);
  J('stop', h3.key, '--step', h3.step, '--kind', 'email_code', '--filled', '--unattended');
  assert.deepEqual(store.loadState().jobs[h3.key].parked.reasons, ['sent_unknown']);
  J('unpark', h1.key);
  assert.deepEqual(J('apply', 'next', '--all', '--unattended').json.handouts, [], 'an unknown one stays counted');
  J('batch', 'close');
  for (const c of [['ask', 'approval', '--key', h3.key], ['approve', h3.key, '--submit-now']]) assert.equal(J(...c).json.why, 'email_code', 'the skill does not offer to send it');
  // the person entered the code on the page, and it went out
  assert.equal(J('submitted', h3.key).code, 0);
  assert.deepEqual([J('sent', h3.key).json.outcome, Boolean(store.loadState().sendPause)], ['sent', false]);
  // a second try of the one the page refused, stopped by a bot check: it holds a place, and the first try is not told as what went out
  J('unpark', h2.key);
  store.updateState((s) => { s.approvals[h2.key] = { sheetHash: s.jobs[h2.key].sheet.hash }; });
  J('batch', 'open');
  const again = nextHandout();
  assert.equal(again.key, h2.key);
  J('stop', h2.key, '--step', again.step, '--kind', 'captcha', '--filled');
  assert.equal(placesUsed(store.loadState(), {}), 2);
  assert.equal(J('submitted', h2.key).code, 0);
  assert.equal(J('sent', h2.key).code, 2, 'no record of what the person sent');
  J('batch', 'close');
});
