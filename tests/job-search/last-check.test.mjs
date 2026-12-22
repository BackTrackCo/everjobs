// What an employer gets, on a form of our own that counts it (helpers/test-form.mjs): a form goes out once, only after its own tab was
// read back whole and matches, and nothing goes out while sending is paused or when nobody can tell what happened.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { JOBS, mkJob, noReferrals, runJobs, testFormSeen, tmpHome, wantsNow } from './helpers/env.mjs';
import { CONFIRMATION, openTab, testForm } from './helpers/test-form.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const sheets = await import(`${S}sheet.mjs`);
const { questionKey } = await import(`${S}answers.mjs`);
const { park, unpark } = await import(`${S}work.mjs`);
const { IN_FLIGHT_MS } = await import(`${S}apply.mjs`);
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
async function jobOn(n, fields = FIELDS, answers = ANSWERS) {
  const form = await testForm(fields);
  open.push(form);
  const questions = fields.map((f) => ({ required: false, type: f.options ? 'multi_value_single_select' : 'input_text', options: [], ...f }));
  const job = mkJob({ key: `https://jobs.site${n}.test/${n}`, ats: 'employer_site', company: `Co${n}`, status: 'prepared', fit: 95, mark: 'fit', placeFit: 'yes', placeFitFor: ['Berlin'], verifiedAt: new Date().toISOString(), questions, mappedAt: 'x', fieldMap: { email: { source: 'email' }, phone: { source: 'phone' }, bonus: { source: 'other_pay' } } });
  job.employerPosting = { url: form.url, system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed' };
  const typed = fields.filter((f) => answers[f.id]).map((f) => ({ q: questionKey(f), field: f.id, answer: answers[f.id], how: 'typed', type: f.options ? 'multi_value_single_select' : 'input_text', source: job.key, perJob: true }));
  job.sheet = sheets.buildSheet({ job, questions, profile: { facts: FACTS }, answers: typed });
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
const sentOps = (job, confirmation) => J('ops', JSON.stringify([{ op: 'transition', key: job.key, to: 'submitted', ...(confirmation ? { confirmation } : {}) }]));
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
  assert.equal(sentOps(job, CONFIRMATION).code, 0);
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

// What Claude in Chrome's read_page gives: no id for any control, and a label or an option text cut at 100 characters with no sign of it.
const LONG = 'This role works from our Lisbon office on Tuesdays, Wednesdays and Thursdays. Can you be there on all three days from your first week?';
const YES = 'Yes, I can work from the Lisbon office on Tuesdays, Wednesdays and Thursdays, and I do not need help to move there';
const cut = (s) => s.slice(0, 100);
const shown = (f) => ({ ...f, id: undefined, label: cut(f.label), ...(f.options ? { options: f.options.map(cut) } : {}), ...(f.value === undefined ? {} : { value: cut(f.value) }) });
const officeForm = (label = LONG) => [...FIELDS.slice(0, 2), { id: 'office', label, required: true, options: [YES, 'No'] }, { id: 'why', label: `${LONG.replace('This', 'If not: this')}` }];

test('a form read with no ids, and with long questions and choices cut by the browser tool, goes out', async () => {
  const { form, job } = await jobOn(26, officeForm(), { office: YES });
  load([job]);
  J('batch', 'open');
  const h = nextHandout();
  const t = await fillIn(h, { live: shown });
  assert.equal(t.hash, h.sheetHash, 'nothing is asked again and the yes holds');
  const other = t.read().map(shown).map((f) => (f.label === cut(LONG) ? { ...f, value: 'No' } : f));
  assert.deepEqual(may(h, t, { read: other }).json.fields.map((f) => [f.id, f.shown]), [['office', 'No']]);
  assert.equal(may(h, t, { read: t.read().map(shown) }).code, 0);
  await t.submit();
  assert.equal(form.received[0].office, YES);
  J('batch', 'close');
});

test('a short or changed label, and a start that two fields or two choices share, are not taken for a cut one', async () => {
  const { readBack } = await import(`${S}sends.mjs`);
  const twin = `${cut(LONG)} the first week, or later?`;
  const check = (label, value, { fields = [LONG], options = [YES, 'No'] } = {}) => {
    const all = fields.map((l, n) => ({ id: `pos-${n + 1}`, label: l, value: YES, tag: 'answer' }));
    return readBack({ fields: all }, [{ label, value }, ...all.slice(1).map((f) => ({ label: cut(f.label), value: f.value }))], { questions: all.map((f) => ({ id: f.id, options })) }).ok;
  };
  assert.equal(check(cut(LONG), cut(YES)), true);
  assert.equal(check(`${LONG.slice(0, 97)}...`, YES), true);
  assert.equal(check(LONG.slice(0, 77), YES), false, 'a shorter question is another one');
  assert.equal(check(LONG.slice(0, 120), YES), false, 'the tool never cuts there');
  assert.equal(check(cut(LONG.replace('Lisbon', 'London')), YES), false);
  assert.equal(check(cut(LONG), YES, { fields: [LONG, twin] }), false, 'two questions start the same');
  assert.equal(check(LONG, cut(YES), { options: [YES, `${cut(YES)} yet`] }), false, 'two choices start the same');
  assert.equal(check(LONG, cut(YES), { options: [] }), false, 'an answer in the person\'s name is never taken cut');
  // on the live form such a pair waits for the person before anything is filled
  const { unclearLabels } = await import(`${S}fields.mjs`);
  assert.equal(unclearLabels([{ label: cut(LONG) }, { label: cut(twin) }]).length, 1);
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
  assert.deepEqual(['Canada', '+44', 'United States +1', 'Canada +44', ''].map(ok), [false, false, false, false, false]);
  assert.deepEqual(may(h, t, { read: read('+44') }).json.fields.map((f) => [f.id, f.want]), [['country', 'the country code of +1 416 555 0123']]);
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
    assert.equal(sentOps({ key: h.key }, CONFIRMATION).code, 0);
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
  sentOps(a.job, CONFIRMATION);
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
  assert.equal(sentOps(job).code, 0);
  assert.deepEqual([form.received.length, store.loadState().sendPause], [1, null]);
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
  assert.equal(J('stop', b.job.key, '--kind', 'captcha', '--filled').code, 0);
  J('batch', 'close');
  for (const { job } of [a, b]) {
    assert.equal(J('submitted', job.key).code, 0);
    const rec = J('sent', job.key).json;
    assert.deepEqual([rec.outcome, rec.fields.find((f) => f.id === 'bonus').value], ['sent', '150000']);
  }
  assert.equal(store.loadState().sendPause, null);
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
  assert.equal(sentRecord(h.step).outcome, 'unknown');
  // it did not go out: the place is free again
  J('batch', 'close');
  assert.equal(J('unpark', a.job.key).code, 0);
  assert.equal(sentRecord(h.step).outcome, 'not_sent');
  J('batch', 'open', '--unattended');
  assert.equal(J('apply', 'next', '--all', '--unattended').json.handouts.length, 1);
  J('batch', 'close');
});
const sentRecord = (step) => JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'sent', `${step}.json`), 'utf8'));

test('a failure before the submit gives the place back; one after it keeps it unless the page showed that nothing went out', async () => {
  const jobs = [await jobOn(14), await jobOn(15), await jobOn(16)];
  load(jobs.map((x) => x.job), { auto: true, profile: AUTO });
  assert.equal(J('rules', 'add', '--effect', 'period_max', '--value', '1', '--words', 'one a day').code, 0);
  assert.equal(J('consent', 'record', 'unattended').code, 0);
  testFormSeen(store);
  J('batch', 'open', '--unattended');
  const h1 = nextHandout('--unattended');
  J('stop', h1.key, '--kind', 'unknown_field', '--unattended');
  const h2 = nextHandout('--unattended');
  assert.notEqual(h2.key, h1.key, 'the place went to the next job');
  const t2 = await fillIn(h2);
  assert.equal(may(h2, t2).code, 0);
  J('stop', h2.key, '--kind', 'unknown_field', '--not-sent', 'the page says: please enter a valid email', '--unattended');
  const h3 = nextHandout('--unattended');
  assert.ok(![h1.key, h2.key].includes(h3.key));
  const t3 = await fillIn(h3);
  assert.equal(may(h3, t3).code, 0);
  J('stop', h3.key, '--kind', 'email_code', '--unattended');
  assert.deepEqual(store.loadState().jobs[h3.key].parked.reasons, ['sent_unknown']);
  J('unpark', h1.key);
  assert.equal(J('apply', 'next', '--all', '--unattended').json.refused, 'period_max', 'an unknown one stays counted');
  J('batch', 'close');
  // the person entered the code on the page, and it went out
  assert.equal(J('submitted', h3.key).code, 0);
  assert.deepEqual([sentRecord(h3.step).outcome, Boolean(store.loadState().sendPause)], ['sent', false]);
});
