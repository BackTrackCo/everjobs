// What an employer gets, on a form of our own that counts it (helpers/test-form.mjs): a form goes out once, only after its own tab was
// read back whole and matches, and nothing goes out while sending is paused or when nobody can tell what happened.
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
const { questionKey } = await import(`${S}answers.mjs`);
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
  const job = mkJob({ key: `https://jobs.site${n}.test/${n}`, ats: 'employer_site', company: `Co${n}`, status: 'prepared', fit: 95, mark: 'fit', placeFit: 'yes', placeFitFor: ['Berlin'], verifiedAt: new Date().toISOString(), questions, mappedAt: 'x', fieldMap: { email: { source: 'email' }, phone: { source: 'phone' }, bonus: { source: 'other_pay' }, location: { source: 'location' } } });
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

test('no read-back, a part of one, an old one, one of another tab or another page: nothing goes out. The form that matches goes out once, however the page writes the values', async () => {
  const { form, job } = await jobOn(1);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  assert.equal(runJobs(home, ['may-submit', h.step, t.hash], {}).json.why, 'no_read_back');
  assert.equal(may(h, t, { read: [] }).json.why, 'no_read_back');
  assert.equal(may(h, t, { tab: 'tab-of-another-job' }).json.why, 'other_tab');
  assert.equal(may(h, t, { url: 'https://example.test/apply' }).json.why, 'other_page');
  assert.equal(runJobs(home, ['may-submit', 'an-old-step', t.hash, '--tab', t.id, '--url', t.url, '--read', '-'], { input: JSON.stringify(t.read()) }).json.why, 'step_over');
  assert.equal(runJobs(home, ['may-submit', h.step, 'an-old-sheet', '--tab', t.id, '--url', t.url, '--read', '-'], { input: JSON.stringify(t.read()) }).json.why, 'sheet_changed');
  assert.deepEqual(t.read().map((f) => f.value), ['pat@example.test', '(416) 555-0123', '$150,000', ''], 'the page writes the phone and the money its own way');
  // one field was not read back
  const part = may(h, t, { read: t.read().slice(1) });
  assert.deepEqual([part.code, part.json.why, part.json.fields.map((f) => f.id)], [4, 'form_differs', ['email']]);
  assert.equal(form.received.length, 0);
  assert.equal(may(h, t).code, 0);
  assert.equal(await t.submit(), CONFIRMATION);
  assert.equal(may(h, t).json.why, 'already_checked', 'one pass, one click');
  assert.equal(sentOps(h, CONFIRMATION).code, 0);
  assert.deepEqual(form.received, [{ email: 'pat@example.test', phone: '(416) 555-0123', bonus: '$150,000', notes: '' }]);
  assert.equal(jobNow(job).status, 'submitted');
  assert.equal(store.loadState().sendPause, null);
  // the person can see what went out: every field with its value and where it came from, and what the employer's page said
  assert.match(J('report').stdout, /Co1 \| submitted, and the employer's page confirmed it/);
  const sent = J('sent', job.key).json;
  assert.deepEqual([sent.company, sent.outcome, sent.confirmation], ['Co1', 'sent', CONFIRMATION]);
  assert.deepEqual(sent.fields.map((f) => [f.label, f.value, f.from]), [['Email', 'pat@example.test', 'your profile'], ['Phone', '+1 416 555 0123', 'your profile'], ['Expected signing bonus', '150000', 'your answer']]);
  J('batch', 'close');
});

test('a form that shows another value is filled again once; the second time it waits for the person, who sees what the form shows', async () => {
  const { form, job } = await jobOn(2);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  t.set('bonus', '$15,000');
  const first = may(h, t);
  assert.deepEqual([first.json.why, first.json.held, first.json.fields.map((f) => [f.label, f.want, f.shown])], ['form_differs', undefined, [['Expected signing bonus', '150000', '$15,000']]]);
  assert.equal(may(h, t).json.held, 'fill_problem');
  assert.deepEqual(jobNow(job).parked.reasons, ['fill_problem']);
  assert.equal(may(h, t).code, 4, 'the step is over');
  // a value in a field the sheet leaves empty is a no as well
  J('unpark', job.key);
  store.updateState((s) => { s.approvals[job.key] = { sheetHash: s.jobs[job.key].sheet.hash }; });
  const h2 = nextHandout();
  assert.notEqual(h2.step, h.step);
  const t2 = await fillIn(h2);
  t2.set('notes', 'left over from another form');
  assert.equal(may(h2, t2).json.why, 'form_differs');
  assert.equal(form.received.length, 0);
  J('batch', 'close');
});

test('the same fields at two employers on one hiring site: only the job\'s own posting passes, however its page is written', async () => {
  const { checkFilled } = await import(`${S}sends.mjs`);
  const [A, B] = ['6f1c1a52-6a0e-4a43-9a43-0d6a2f4f1a01', '0b7e5c3e-93f4-4b53-8b7e-5d1f0c2ab902'];
  const read = [{ id: 'email', label: 'Email', value: 'pat@example.test' }];
  const sheet = { fields: [{ id: 'email', label: 'Email', value: 'pat@example.test', tag: 'fact' }] };
  const at = (employerPosting) => (url) => checkFilled({}, { key: 'k', employerPosting, sheet, inFlight: { step: 's', tab: 't', live: [] } }, { tab: 't', url, read }).why || 'ok';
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

const CITY = { ...FACTS, location: 'Toronto, ON' };
const CITY_FORM = [...FIELDS.slice(0, 2), { id: 'location', label: 'Location (City)', required: true }];
test('a city the site writes in other words: the main session says once that it means the same, and the record shows both', async () => {
  const { form, job } = await jobOn(23, CITY_FORM, {}, CITY);
  load([job], { profile: { facts: CITY } });
  J('batch', 'open');
  // each step that ends this way gives the job back, and the next handout fills it again
  let h;
  let t;
  const fillWith = async (city) => { h = nextHandout(); t = await fillIn(h); t.set('location', city); return may(h, t); };
  const settle = (id) => J('sheet', 'same', job.key, id);
  assert.equal(settle('location').code, 2, 'nothing to settle before a check read it');
  const first = (await fillWith('Toronto, Ontario, Canada')).json;
  assert.deepEqual([first.why, first.reworded, first.fields.map((f) => [f.id, f.want, f.shown])], ['form_differs', true, [['location', 'Toronto, ON', 'Toronto, Ontario, Canada']]]);
  assert.deepEqual([jobNow(job).fillTries, jobNow(job).inFlight], [undefined, null], 'it is no fill try, and the job is free for the next handout');
  const { hash } = jobNow(job).sheet;
  assert.equal(settle('location').code, 0);
  // the yes to this one text covers no other
  assert.equal((await fillWith('Toronto, Ohio, United States')).json.reworded, true);
  assert.equal(form.received.length, 0);
  assert.equal((await fillWith('Toronto, Ontario, Canada')).code, 0);
  assert.equal(jobNow(job).sheet.hash, hash, 'the person\'s yes stands');
  const { value, shown } = J('sent', job.key).json.fields.find((f) => f.id === 'location');
  assert.deepEqual([value, shown], ['Toronto, ON', 'Toronto, Ontario, Canada']);
  J('batch', 'close');
});

test('the city settled on one form passes on the next one at its first check', async () => {
  const LONG = 'Toronto, Ontario, Canada';
  const [a, b] = [await jobOn(25, CITY_FORM, {}, CITY), await jobOn(26, CITY_FORM, {}, CITY)];
  load([a.job, b.job], { profile: { facts: CITY } });
  J('batch', 'open');
  const fill = async (job) => {
    store.updateState((s) => { s.approvals = { [job.key]: { sheetHash: s.jobs[job.key].sheet.hash } }; });
    const h = nextHandout();
    const t = await fillIn(h);
    t.set('location', LONG);
    return may(h, t);
  };
  assert.equal((await fill(a.job)).json.reworded, true);
  assert.equal(J('sheet', 'same', a.job.key, 'location').code, 0);
  assert.equal((await fill(b.job)).code, 0);
  J('batch', 'close');
});

test('a yes to a typed answer or an approved draft covers that exact text: another one is filled again once, then waits, and no model call lets it out', async () => {
  const WHY = 'I built payment rails for six years. Yours is the team I would like to do it with next.';
  const rows = [
    ['years', 'How many years of Kubernetes experience do you have?', '3', '8'],
    ['compete', 'Are you bound by a non-compete?', 'Yes, until March 2027', 'No'],
    ['why', 'Why us?', { answer: WHY, how: 'approved' }, 'I built payment rails for six years.'],
    ['office', 'Which office do you prefer?', 'Toronto, ON', 'Toronto, Ontario, Canada'],
  ];
  for (const [i, [id, label, answer, shown]] of rows.entries()) {
    const { form, job } = await jobOn(30 + i, [...CITY_FORM, { id, label, required: true }], { [id]: answer }, CITY);
    load([job], { profile: { facts: CITY } });
    store.updateState((s) => { s.settledTexts.push({ want: 'Toronto, ON', shown: 'Toronto, Ontario, Canada' }); });
    J('batch', 'open');
    const h = nextHandout();
    const t = await fillIn(h);
    t.set(id, shown);
    const [first, second] = [may(h, t).json, may(h, t).json];
    assert.deepEqual([first.why, first.reworded, first.fields.map((f) => [f.id, f.shown])], ['form_differs', undefined, [[id, shown]]], label);
    assert.equal(second.held, 'fill_problem');
    assert.equal(J('sheet', 'same', job.key, id).code, 2);
    assert.equal(form.received.length, 0);
    J('batch', 'close');
  }
});

test('a person who moved: the text settled for the old city passes no more', async () => {
  const { job } = await jobOn(28, CITY_FORM, {}, { ...FACTS, location: 'Ottawa, ON' });
  load([job], { profile: { facts: { ...FACTS, location: 'Ottawa, ON' } } });
  store.updateState((s) => { s.settledTexts.push({ want: 'Toronto, ON', shown: 'Toronto, Ontario, Canada' }); });
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  t.set('location', 'Toronto, Ontario, Canada');
  assert.equal(may(h, t).json.why, 'form_differs');
  J('batch', 'close');
});

test('a city in other words that nobody settles is a difference like any other: filled again once, then the job waits; a yes the person gives later lets it go out', async () => {
  const { job } = await jobOn(24, CITY_FORM, {}, CITY);
  load([job], { profile: { facts: CITY } });
  J('batch', 'open');
  const fillIt = async () => { const h = nextHandout(); const t = await fillIn(h); t.set('location', 'Toronto'); return () => may(h, t); };
  assert.equal((await fillIt())().json.reworded, true);
  const check = await fillIt();
  assert.deepEqual([check().json, check().json].map((r) => [r.reworded, r.held]), [[undefined, undefined], [undefined, 'fill_problem']]);
  J('unpark', job.key);
  J('stop', job.key, '--kind', 'fill_problem'); // the main session cannot tell, and nobody is there
  assert.deepEqual([jobNow(job).parked.reasons, J('apply', 'next').json.handouts], [['fill_problem'], []]);
  assert.equal(J('sheet', 'same', job.key, 'location').code, 0);
  J('unpark', job.key);
  assert.equal((await fillIt())().code, 0);
  J('batch', 'close');
});

test('the last check compares what was picked and typed, not how a list or an amount reads as text', async () => {
  const TEAM = { id: 'team', label: 'Which team?', required: true, options: ['Sales, Marketing', 'Sales', 'Marketing'] };
  const PAY = { id: 'bonus', label: 'Expected signing bonus', required: true };
  const { job } = await jobOn(45, [TEAM, PAY], { team: 'Sales, Marketing', bonus: '150000 CAD base' }, {});
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  const shows = (over) => {
    store.updateState((s) => { s.jobs[job.key].fillTries = null; });
    const r = may(h, t, { read: t.read().map((f) => (f.id in over ? { ...f, value: over[f.id] } : f)) }).json;
    return (r.fields || []).map((f) => f.id);
  };
  const right = { team: ['Sales, Marketing'], bonus: '$150,000 CAD base' };
  assert.deepEqual(shows({ ...right, team: ['Sales', 'Marketing'] }), ['team'], 'two picks are not the one option that names both');
  assert.deepEqual(shows({ ...right, team: ['Sales, Marketing', 'Sales'] }), ['team']);
  assert.deepEqual(shows({ ...right, team: ['Sales'] }), ['team']);
  assert.deepEqual(shows({ ...right, bonus: '150000 CAD' }), ['bonus'], 'a word the person approved is gone');
  assert.deepEqual(shows({ ...right, bonus: '150000 CAD total' }), ['bonus']);
  assert.equal(jobNow(job).mayAt ?? null, null);
  assert.deepEqual(shows(right), [], 'the same answers in the form\'s own format');
  assert.ok(jobNow(job).mayAt);
  J('batch', 'close');
});

test('a box the page filled itself and the helper did not mention is a no', async () => {
  const { form, job } = await jobOn(21);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  t.set('notes', 'read from the resume by the site');
  assert.deepEqual(may(h, t, { read: t.read().filter((f) => f.id !== 'notes') }).json.fields.map((f) => [f.id, f.why]), [['notes', 'not read back']]);
  assert.equal(form.received.length, 0);
  t.set('notes', '');
  assert.equal(may(h, t).code, 0);
  J('batch', 'close');
});

test('the form as the page script gives it: long texts, picks, ticks, a file and the parts of a date are read as they stand, and what nobody read is a no', async () => {
  const { readBack } = await import(`${S}sends.mjs`);
  const { fields: read } = fixture('read-form-output.json');
  const row = (id) => read.find((r) => r.id === id);
  const value = { phone: '+1 416 555 0123', visa: 'No', lang: 'French', why: row('why').value.join(''), truth: 'checked', resume: '<resume>' };
  const sheet = { fields: [...['email', 'phone', 'office', 'visa', 'lang', 'why', 'truth', 'resume'].map((id) => ({ id, label: row(id).label, value: value[id] || row(id).value, tag: id === 'truth' ? 'ack' : 'answer', ...(id === 'phone' ? { kind: 'phone' } : {}) })),
    { id: 'start', label: 'When can you start?', value: 'March 2027', kind: 'date', parts: [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }] }] };
  const live = ['news', 'letter', 'source', 'notes'].map(row);
  const wrong = (now = {}) => readBack(sheet, read.map((r) => (r.id in now ? { ...r, value: now[r.id] } : r)), { file: { name: 'Pat-Resume.pdf' }, live }).fields.map((f) => [f.id, f.why]);
  // the script gives no value for a file box or a drawn dropdown that holds none: the helper looks at those
  assert.deepEqual(wrong(), [['letter', 'not read back'], ['source', 'not read back']]);
  const looked = { letter: '', source: '' };
  assert.deepEqual(wrong(looked), []);
  for (const [id, v] of Object.entries({ visa: ['Yes'], lang: ['German', 'French'], why: [row('why').value[0]], truth: false, news: true, notes: 'typed by the site', email: null })) assert.deepEqual(wrong({ ...looked, [id]: v }).map((f) => f[0]), [id]);
  assert.deepEqual(wrong({ ...looked, start_y: '2026' }), [['start', 'the form shows another value']]);
  // a file box holds the staged file and no other, also when the helper read its name from the page
  for (const files of [['Other.pdf'], ['old-Pat-Resume.pdf'], ['Pat-Resume.pdf', 'Pat-Cover.pdf'], [], '']) assert.deepEqual(wrong({ ...looked, resume: files }).map((f) => f[0]), ['resume'], JSON.stringify(files));
  assert.deepEqual(wrong({ ...looked, resume: 'Pat-Resume.pdf' }), []);
  assert.deepEqual(wrong({ ...looked, letter: ['Pat-Resume.pdf'] }).map((f) => f[0]), ['letter'], 'nothing goes into a second file box');
});

test('a question that comes up after the live check: a blank one that the form requires is not sent, and the next live check asks for it; an optional one stays blank', async () => {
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
  assert.equal(again.json.held, 'needs_facts', again.stdout);
  assert.deepEqual(jobNow(job2).sheet.unanswered.map((u) => u.label), ['Which month can you start?']);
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

test('a question that changed on the page under the same id is not the one that was answered, also when one sign is all that changed', async () => {
  const { readBack } = await import(`${S}sends.mjs`);
  const sheet = { fields: [{ id: 'q1', label: 'Years of C++ experience?', value: '8', tag: 'answer' }] };
  const ok = (label) => readBack(sheet, [{ id: 'q1', label, value: '8' }]).ok;
  assert.deepEqual(['Years of C++ experience *', 'Years of C# experience?'].map(ok), [true, false]);
});

test('the country picker of a phone, which the site sets from the number: the number\'s own code goes out with the yes on file and into the record, anything else never', async () => {
  const { form, job } = await jobOn(25);
  form.fields = [FIELDS[0], { id: 'country', label: 'Country', parent: 'Phone', required: true }, ...FIELDS.slice(1)];
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h, { live: (f) => (f.id === 'country' ? { ...f, kind: 'phone_country' } : f) });
  assert.equal(t.hash, h.sheetHash, 'the sheet is the one the person said yes to');
  const read = (country) => t.read().map((f) => (f.id === 'country' ? { ...f, value: country } : f));
  const { readBack } = await import(`${S}sends.mjs`);
  const { buildSheet } = await import(`${S}sheet.mjs`);
  assert.deepEqual(buildSheet({ job: { key: 'k' }, questions: [{ id: 'country', label: 'Country', required: true, kind: 'phone_country' }], profile: {}, answers: [] }).unanswered, [], 'a first read that names it asks nothing');
  const { live } = jobNow(job).inFlight;
  const ok = (country) => readBack(job.sheet, read(country), { live }).ok;
  assert.deepEqual(['+1', 'Canada +1', 'Canada (+1)'].map(ok), [true, true, true]);
  // "Canada" with no code is what a question about where they live shows, so a wrong reading of one never passes
  assert.deepEqual(['Canada', '+44', 'Canada +44', ''].map(ok), [false, false, false, false]);
  assert.deepEqual(may(h, t, { read: read('+44') }).json.fields.map((f) => [f.id, f.want]), [['country', 'the country code of +1 416 555 0123']]);
  // a number shown without its code: only the code that the picker shows may be missing
  const uk = (country, number) => readBack({ fields: [{ id: 'phone', label: 'Phone', value: '+44 20 7946 0958', kind: 'phone' }] }, [{ id: 'phone', label: 'Phone', value: number }, { id: 'country', label: 'Country', value: country }], { live: live.filter((f) => f.id === 'country') }).ok;
  assert.deepEqual([uk('United Kingdom +44', '020 7946 0958'), uk('United Kingdom +44', '07946 0958'), uk('+1', '020 7946 0958')], [true, false, false]);
  assert.equal(may(h, t, { read: read('+1') }).code, 0);
  assert.deepEqual(J('sent', job.key).json.fields.filter((f) => f.id === 'country'), [{ id: 'country', label: 'Country', value: '+1', from: 'the country code of your phone number' }]);
  J('batch', 'close');
});

const TWICE = (ids) => [
  { id: 'email', label: 'Email', required: true },
  { id: 'q1', label: 'Have you worked here before?', required: true, options: ['Yes', 'No'] },
  { ...(ids ? { id: 'q1b' } : {}), label: 'If yes, please explain', parent: 'Have you worked here before?', required: true },
  { ...(ids ? { id: 'q2b' } : {}), label: 'If yes, please explain', parent: 'Do you know anyone here?', required: true },
];
test('two fields with one name: with the page\'s own ids each gets its own answer, and a mix-up is a no; without ids the form waits for the person', async () => {
  const answers = { q1: 'Yes', q1b: 'An internship in 2024.', q2b: 'Sam, from school.' };
  const { form, job } = await jobOn(3, TWICE(true), answers);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  const right = t.read();
  assert.deepEqual(right.slice(2).map((f) => f.value), ['An internship in 2024.', 'Sam, from school.']);
  // the first one wrong and the last one right passed before
  assert.deepEqual(may(h, t, { read: right.map((f) => (f.id === 'q1b' ? { ...f, value: 'Sam, from school.' } : f)) }).json.fields.map((f) => f.id), ['q1b']);
  assert.equal(may(h, t).code, 0);
  await t.submit();
  assert.deepEqual([form.received.length, form.received[0].q1b, form.received[0].q2b], [1, 'An internship in 2024.', 'Sam, from school.']);
  J('batch', 'close');
  // the same page with no ids on the two: nobody can tell which is which
  const other = await jobOn(4, TWICE(true), answers);
  other.form.fields = TWICE(false);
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
const AUTO = { applyMode: 'auto_no_new', unattended: { minScore: 50 } };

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

test('after a round that sent three forms on its own, the next report shows the values the skill chose or wrote, once, and one command shows every field', async () => {
  const WHY = { id: 'why', label: 'Why us?', required: true };
  const three = [];
  for (const n of [31, 32, 33]) three.push(await jobOn(n, [...FIELDS, WHY], { ...ANSWERS, why: 'x' }));
  for (const { job } of three) { // the writer wrote this answer
    job.fieldMap = { ...job.fieldMap, why: { source: 'none' } };
    job.drafts = { why: `I built a queue like the one ${job.company} runs.` };
    job.sheet = { ...sheets.buildSheet({ job, questions: job.questions, profile: { facts: FACTS }, answers: saved.filter((a) => a.field !== 'why'), drafts: job.drafts }), passed: true };
  }
  for (let i = saved.length - 1; i >= 0; i--) if (saved[i].field === 'why') saved.splice(i, 1);
  load(three.map((x) => x.job), { auto: true, profile: { ...AUTO, autoAllow: ['terms', 'answers'] } });
  assert.equal(J('consent', 'record', 'unattended').code, 0);
  testFormSeen(store);
  J('batch', 'open', '--unattended');
  for (let i = 0; i < 3; i++) {
    const h = nextHandout('--unattended');
    const t = await fillIn(h);
    const r = may(h, t);
    assert.equal(r.code, 0, r.stdout);
    await t.submit();
    assert.equal(sentOps(h, CONFIRMATION).code, 0);
  }
  J('batch', 'close');
  const report = J('report').stdout;
  for (const { job } of three) {
    assert.match(report, new RegExp(`${job.company} \\| submitted, and the employer's page confirmed it\\n  - "Why us\\?": I built a queue like the one ${job.company} runs\\. \\(written for this job\\)`));
    const { fields } = J('sent', job.key).json;
    assert.deepEqual(fields.map((f) => [f.label, Boolean(f.mine)]), [['Email', false], ['Phone', false], ['Expected signing bonus', false], ['Why us?', true]]);
  }
  assert.doesNotMatch(J('report').stdout, /I built a queue/, 'once');
});

test('a job handed out again: the read-back of the helper that was too slow counts for nothing', async () => {
  const { form, job } = await jobOn(17);
  load([job]);
  J('batch', 'open');
  const old = nextHandout();
  const oldTab = await fillIn(old);
  store.updateState((s) => { s.jobs[job.key].inFlight.at = new Date(Date.now() - IN_FLIGHT_MS - 1000).toISOString(); });
  const h = nextHandout();
  const t = await fillIn(h);
  assert.equal(may(old, oldTab).json.why, 'step_over');
  assert.equal(may(h, t).code, 0);
  await t.submit();
  assert.equal(form.received.length, 1);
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

test('a late result of an earlier step leaves the outcome nobody saw as it is; the step itself, or the person, still settles it', async () => {
  const { job, old, h, t } = await twoSteps(42);
  assert.equal(may(h, t).code, 0);
  assert.equal(J('stop', h.key, '--step', h.step).json.parked, 'sent_unknown');
  for (const [what, tell] of Object.entries(late)) { const before = picture(job); assert.notEqual(tell(old).code, 0, what); assert.deepEqual(picture(job), before, what); }
  assert.equal(sentOps(h, CONFIRMATION).code, 0);
  assert.deepEqual([J('sent', job.key).json.outcome, jobNow(job).parked ?? null], ['sent', null]);
  J('batch', 'close');
});

test('a late stop of an earlier step leaves the job with the step that fills it now', async () => {
  const { form, job, old, h, t } = await twoSteps(43);
  for (const what of Object.keys(late).filter((k) => !k.includes('it went out'))) { const before = picture(job); assert.notEqual(late[what](old).code, 0, what); assert.deepEqual(picture(job), before, what); }
  assert.equal(may(h, t).code, 0);
  await t.submit();
  assert.equal(form.received.length, 1);
  J('batch', 'close');
});

test('a helper that leaves its step out is told so and the round goes on; with the step the same stop ends the round. A first read has no step, also after a helper that died', async () => {
  const { job } = await jobOn(47);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const none = J('stop', job.key, '--kind', 'no_chrome_tools');
  assert.deepEqual([none.code, none.json.why, Boolean(store.loadState().batch)], [4, 'no_step', true]);
  assert.equal(J('stop', job.key, '--step', h.step, '--kind', 'no_chrome_tools').json.batchClosed, true);
  // the next helper never came back, and the job went to a new first read
  J('unpark', job.key);
  store.updateState((s) => { s.jobs[job.key].noChromeTools = false; });
  J('batch', 'open');
  nextHandout();
  store.updateState((s) => { Object.assign(s.jobs[job.key], { status: 'shortlisted', sheet: null }); s.jobs[job.key].inFlight.at = new Date(Date.now() - IN_FLIGHT_MS - 1000).toISOString(); });
  assert.equal(J('stop', job.key, '--kind', 'captcha').json.parked, 'captcha');
  J('batch', 'close');
});

test('an earlier step that sent with no last check, while another one fills: it is recorded, the other one is stopped and all sending pauses', async () => {
  const { form, job, old, h, t } = await twoSteps(44);
  assert.equal(sentOps(old, 'Thanks from the first helper').code, 0);
  assert.equal(may(h, t).code, 4);
  assert.deepEqual([jobNow(job).status, store.loadState().sendPause.why, form.received.length], ['submitted', 'unchecked_send', 0]);
  J('batch', 'close');
});

test('two helpers on one step together: one application goes out', async () => {
  const { form, job } = await jobOn(7);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  const rs = await together([0, 1].map(() => ({ args: mayArgs(h, t), input: JSON.stringify(t.read()) })));
  await Promise.all(rs.map((r) => r.code === 0 && t.submit()));
  assert.deepEqual(rs.map((r) => r.json.why || 'ok').sort(), ['already_checked', 'ok']);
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
  assert.match(J('report').stdout, /Sending is paused/);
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
  assert.match(J('report').stdout, /Sending is paused\. The application to Co10 went out/);
  assert.equal(J('sending', 'resume').code, 0);
  assert.equal(nextHandout().key, b.job.key);
  J('batch', 'close');
});

test('"Submit it now" on a filled form: the same tab is read back again, and one that changed since is not sent', async () => {
  const { form, job } = await jobOn(18);
  load([job]);
  assert.equal(J('fillonly', job.key, 'on').code, 0);
  J('batch', 'open');
  const h = nextHandout();
  assert.equal(h.submit, false);
  const t = await fillIn(h);
  const done = (read) => runJobs(home, ['fill', 'done', h.step, '--tab', t.id, '--url', t.url, '--read', '-'], { input: JSON.stringify(read) });
  assert.equal(done([]).json.why, 'no_read_back', 'a fill that was not read back is not ready for the person');
  assert.equal(done(t.read()).code, 0);
  assert.equal(may(h, t).code, 4, 'the fill is over: only the person\'s word sends it');
  J('ask', 'approval', '--key', job.key);
  assert.equal(J('approve', job.key, '--submit-now').code, 0);
  const h2 = nextHandout();
  assert.deepEqual([h2.submit, h2.tab], [true, t.id]);
  t.set('email', 'typed-over@example.test');
  const live = runJobs(home, ['sheet', 'check', h2.key, '--live', '-', '--step', h2.step, '--tab', t.id], { input: JSON.stringify(t.live()) });
  assert.equal(live.code, 0, live.stdout);
  const t2 = { ...t, hash: h2.sheetHash };
  assert.deepEqual(may(h2, t2).json.fields.map((f) => [f.id, f.shown]), [['email', 'typed-over@example.test']]);
  t.set('email', 'pat@example.test');
  assert.equal(may(h2, t2).code, 0);
  await t.submit();
  assert.equal(sentOps(h2).code, 0);
  assert.deepEqual([form.received.length, store.loadState().sendPause], [1, null]);
  assert.equal(placesUsed(store.loadState(), {}), 1, 'filled, then sent: one application');
  assert.match(J('report').stdout, /Co18 \| submitted; I saw no confirmation from the employer/);
  J('batch', 'close');
});

test('a form the person submits: the record says what was filled, and that it went out once they say so', async () => {
  const [a, b] = [await jobOn(23), await jobOn(24)];
  load([a.job, b.job]);
  J('fillonly', a.job.key, 'on');
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  assert.equal(runJobs(home, ['fill', 'done', h.step, '--tab', t.id, '--url', t.url, '--read', '-'], { input: JSON.stringify(t.read()) }).code, 0);
  assert.deepEqual(J('sent').json.sent, [], 'nothing went out yet');
  // the other one stops at a bot check at its submit, and the person finishes it
  const h2 = nextHandout();
  const t2 = await fillIn(h2);
  assert.equal(may(h2, t2).code, 0);
  assert.equal(J('stop', b.job.key, '--step', h2.step, '--kind', 'captcha', '--filled').code, 0);
  J('batch', 'close');
  for (const { job } of [a, b]) {
    assert.equal(J('submitted', job.key).code, 0);
    const rec = J('sent', job.key).json;
    assert.deepEqual([rec.outcome, rec.fields.find((f) => f.id === 'bonus').value], ['sent', '150000']);
  }
  assert.equal(store.loadState().sendPause, null);
});

test('a second try that a bot check stopped before its last check: it holds the place, and the form of the first try is never shown as the one that went out', async () => {
  const { job } = await jobOn(46);
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h);
  assert.equal(may(h, t).code, 0);
  J('stop', job.key, '--step', h.step, '--kind', 'fill_problem', '--not-sent', 'enter a valid email');
  assert.deepEqual([J('sent', job.key).json.outcome, placesUsed(store.loadState(), {})], ['not_sent', 0]);
  J('unpark', job.key);
  J('batch', 'open'); // a call with nothing to hand out closes the batch
  const h2 = nextHandout();
  assert.equal(J('stop', job.key, '--step', h2.step, '--kind', 'captcha', '--filled').code, 0);
  assert.equal(placesUsed(store.loadState(), {}), 1);
  assert.equal(J('submitted', job.key).code, 0);
  assert.deepEqual([J('sent').json.sent, J('sent', job.key).code, placesUsed(store.loadState(), {})], [[], 2, 1]);
  assert.match(J('report').stdout, /Co46 \| submitted/);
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
  assert.deepEqual([r.handouts, r.refused], [[], 'period_max'], 'it may have gone out, so it counts');
  assert.deepEqual(jobNow(a.job).parked.reasons, ['sent_unknown']);
  assert.match(J('report').stdout, /Co12, Software Engineer: I can't tell if this application went out/);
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
  assert.equal(may(h2, t2).code, 0);
  J('stop', h2.key, '--step', h2.step, '--kind', 'unknown_field', '--not-sent', 'the page says: please enter a valid email', '--unattended');
  const h3 = nextHandout('--unattended');
  assert.ok(![h1.key, h2.key].includes(h3.key));
  const t3 = await fillIn(h3);
  assert.equal(may(h3, t3).code, 0);
  J('stop', h3.key, '--step', h3.step, '--kind', 'email_code', '--unattended');
  assert.deepEqual(store.loadState().jobs[h3.key].parked.reasons, ['sent_unknown']);
  J('unpark', h1.key);
  assert.equal(J('apply', 'next', '--all', '--unattended').json.refused, 'period_max', 'an unknown one stays counted');
  J('batch', 'close');
  // the person entered the code on the page, and it went out
  assert.equal(J('submitted', h3.key).code, 0);
  assert.deepEqual([J('sent', h3.key).json.outcome, Boolean(store.loadState().sendPause)], ['sent', false]);
});
