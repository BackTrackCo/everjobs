import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { byLabelSheet, formRead, handOut, mkJob, partId, readFromNow, runJobs, stepOf, tmpHome, withFieldIds, writerSays } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const sheet = byLabelSheet(await import(`${S}sheet.mjs`));
const ap = await import(`${S}apply.mjs`);
const approval = await import(`${S}approval.mjs`);
const report = await import(`${S}report.mjs`);
const qs = await import(`${S}questions.mjs`);
const J = (...a) => runJobs(home, a);
const empty = { rules: [], lessons: [] };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'live-'));
const file = (v) => { const f = path.join(tmp(), 'x.json'); fs.writeFileSync(f, JSON.stringify(Array.isArray(v) ? withFieldIds(v) : v)); return f; };
const id = (label) => withFieldIds([{ label }])[0].id;
const PROFILE = { eeoText: 'Decline every voluntary demographic question (test placeholder).', facts: { email: 'ada@example.test', first_name: 'Ada', last_name: 'L', phone: '+49 1', github: 'https://github.com/ada', current_company: 'Initech' } };
const reset = (profile = {}) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  J('profile', 'set', JSON.stringify({ ...PROFILE, ...profile }));
};
// `kinds`: what the writer called a question, where it is an agreement
const withSheet = (questions, kinds = {}) => {
  const job = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/9', status: 'prepared', company: 'Acme', questions, form: { ...formRead(), ...formRead(Object.fromEntries(Object.entries(kinds).map(([label, is]) => [label, { is, agree: 'Yes' }]))) } });
  store.updateState((s) => { s.jobs[job.key] = job; });
  return job;
};
const build = (job, qfile) => J('sheet', 'build', job.key, '--questions', qfile);
const Q = (label, extra = {}) => ({ label, required: true, type: 'input_text', options: [], maxLength: null, ...extra });

test('a required field that only the live page has goes to the writer; what it leaves open is asked and the job waits as needs_facts with no fill; unattended nobody is asked', () => {
  reset({ places: ['Berlin'] });
  const job = withSheet([Q('Email'), Q('First name')]);
  build(job, file([Q('Email'), Q('First name')]));
  const live = [Q('Email'), Q('First name'), Q('Earliest start date'), Q('Work authorization', { type: 'multi_value_single_select', options: ['Yes', 'No'] })];
  const check = (...more) => J('sheet', 'check', job.key, '--live', file(live), ...more);
  const first = check();
  assert.deepEqual([first.code, first.json.readAgain, first.json.ask], [4, [job.key], undefined], first.stdout);
  const work = store.loadState().jobs[job.key].questions.find((q) => q.label === 'Work authorization').id;
  const writer = (entry) => { J('write-prompt', '--round'); assert.equal(J('write-result', '--round', '--result', file(writerSays({ [job.key]: { email: ['email'], [id('First name')]: ['first_name'], [work]: entry } })), ...partId(home)).code, 0); };
  writer({ from: 'ask' });
  const r = check();
  assert.equal(r.code, 4, r.stdout);
  assert.equal(r.json.held, 'needs_facts');
  assert.equal(store.loadState().jobs[job.key].parked.reasons[0], 'needs_facts');
  assert.match(r.json.ask.next, /J ask facts/);
  const open = () => J('ask', 'facts').json.forms[0].open.map((x) => [x.question, x.options]);
  assert.deepEqual([open(), open()], Array(2).fill([['Earliest start date', undefined], ['Work authorization', ['Yes', 'No']]]), 'also when they are asked again');
  // unattended: nobody is asked
  const u = check('--unattended');
  assert.equal(u.json.ask, undefined);
  assert.match(u.json.next, /nobody is asked/);
  // the answer is saved, the sheet rebuilt from the live form and the check passes
  J('answer', 'add', '--key', job.key, '--label', 'Earliest start date', '--value', 'Next month');
  assert.equal(build(job, file(live)).code, 0);
  assert.deepEqual(store.loadState().jobs[job.key].sheet.unanswered.map((u) => u.label), ['Work authorization']);
  // the right to work: the writer answers it from their words
  readFromNow(store, job);
  J('fact', 'set', 'work_status', 'I can work in Germany.');
  writer({ from: 'said', answer: 'Yes' });
  const ok = check();
  assert.equal(ok.code, 0, ok.stdout);
  assert.equal(store.loadState().jobs[job.key].parked, null);
});

test('a legal acknowledgment is asked before the fill and the fill ticks it; an attestation is covered by the approval, but asked in fill-only', () => {
  reset();
  const live = [Q('Email'), Q('I agree to the arbitration agreement', { type: 'checkbox' }), Q('I confirm the information is accurate and complete', { type: 'checkbox' })];
  const kinds = { 'I agree to the arbitration agreement': 'legal', 'I confirm the information is accurate and complete': 'attest' };
  const job = withSheet(live, kinds);
  build(job, file(live));
  const r = J('sheet', 'check', job.key, '--live', file(live));
  assert.equal(r.code, 4);
  const ack = r.json.ask.questions.find((q) => q.ack);
  assert.equal(ack.ack, id('I agree to the arbitration agreement'));
  assert.deepEqual(ack.options.map((o) => o.label), ['Yes, I accept', 'Skip this job']);
  assert.equal(r.json.ask.questions.some((q) => /accurate/.test(q.question)), false, 'in a submit mode the attestation is covered by the approval');
  assert.equal(J('agree', job.key, 'I agree to the arbitration agreement').code, 0);
  build(job, file(live));
  const ok = J('sheet', 'check', job.key, '--live', file(live));
  assert.equal(ok.code, 0, ok.stdout);
  const fields = store.loadState().jobs[job.key].sheet.fields;
  assert.deepEqual(fields.filter((f) => f.tag === 'ack').map((f) => f.value), ['checked', 'checked'], 'the fill ticks both');
  // fill-only: the attestation is asked with the acknowledgments
  reset({ applyMode: 'fill_only' });
  const job2 = withSheet(live, kinds);
  build(job2, file(live));
  J('agree', job2.key, 'I agree to the arbitration agreement');
  build(job2, file(live));
  const r2 = J('sheet', 'check', job2.key, '--live', file(live));
  assert.equal(r2.code, 4, 'the fill-only attestation still needs a yes');
  assert.ok(r2.json.ask.questions.some((q) => q.ack === id('I confirm the information is accurate and complete')));
  J('agree', job2.key, 'I confirm the information is accurate and complete');
  build(job2, file(live));
  assert.equal(J('sheet', 'check', job2.key, '--live', file(live)).code, 0);
});

// The audited consents: Stripe 8301379 asks about BrightHire recordings (required, Yes or No); Okta 8237524 asks an optional consent with
// one option.
const STRIPE_REC = 'To ensure we can focus fully on our conversation, we use BrightHire to record and transcribe interviews. This helps us get to know you better without the distraction of note-taking. We also use BrightHire to help us analyze interview notes and for internal Stripe interview quality training and assurance purposes. After the recruitment process ends, recordings may be shared internally for recruiter and interviewer training to help us improve our interview processes. Please confirm if you consent to BrightHire being enabled for this interview and for your personal data to be collected and processed for the purposes mentioned above, by responding below';
const OKTA_DATA = 'By checking this box, you consent to Okta using your data to evaluate your candidacy for this role and any other current or future roles that may be a fit for your profile. You may request the removal of your data at any time by contacting greenhouse@okta.com.';

test('a consent question shows the whole terms and offers the form\'s own decline answer, required or not; only an optional one can be left blank', () => {
  reset();
  const OPT_YES_NO = 'Do you consent to receive marketing emails about future roles?';
  const live = [Q('Email'), Q(STRIPE_REC, { type: 'multi_value_single_select', options: ['Yes', 'No'] }), Q(OKTA_DATA, { required: false, type: 'multi_value_multi_select', options: ['Yes'] }), Q(OPT_YES_NO, { required: false, type: 'multi_value_single_select', options: ['Yes', 'No'] })];
  const job = withSheet(live, { [STRIPE_REC]: 'legal', [OKTA_DATA]: 'legal', [OPT_YES_NO]: 'legal' });
  build(job, file(live));
  const r = J('sheet', 'check', job.key, '--live', file(live));
  assert.equal(r.code, 4, r.stdout);
  const ask = (label) => r.json.ask.questions.find((q) => q.ack === id(label));
  assert.ok(ask(STRIPE_REC).question.includes('recordings may be shared internally for recruiter and interviewer training'), 'the person sees every term');
  assert.deepEqual(ask(STRIPE_REC).options.map((o) => o.label), ['Yes, I accept', 'Answer "No"', 'Skip this job'], 'a required consent the form lets the person decline');
  assert.deepEqual(ask(OKTA_DATA).options.map((o) => o.label), ['Yes, I accept', 'Leave it blank', 'Skip this job']);
  assert.deepEqual(ask(OPT_YES_NO).options.map((o) => o.label), ['Yes, I accept', 'Answer "No"', 'Skip this job']);
  assert.deepEqual(qs.validateAsk({ questions: r.json.ask.questions }), []);
  assert.equal(J('agree', job.key, STRIPE_REC, '--decline').code, 0);
  assert.equal(J('agree', job.key, OKTA_DATA, '--decline').code, 0);
  assert.equal(J('agree', job.key, OPT_YES_NO, '--decline').code, 0);
  build(job, file(live));
  const ok = J('sheet', 'check', job.key, '--live', file(live));
  assert.equal(ok.code, 0, ok.stdout);
  const fields = store.loadState().jobs[job.key].sheet.fields;
  assert.equal(fields.some((f) => f.label === OKTA_DATA), false, 'the declined optional consent stays empty');
  assert.equal(fields.find((f) => f.label === OPT_YES_NO).value, 'No', 'the form\'s own decline option');
  assert.equal(fields.find((f) => f.label === STRIPE_REC).value, 'No', 'the required consent takes the form\'s No, and the job goes on');
  // A required consent with no decline option (a checkbox) is never left empty: a decline keeps it asked.
  const must = [Q('Email'), Q('I agree to the arbitration agreement', { type: 'checkbox' })];
  const job2 = withSheet(must, { 'I agree to the arbitration agreement': 'legal' });
  assert.equal(J('agree', job2.key, 'I agree to the arbitration agreement', '--decline').code, 0);
  build(job2, file(must));
  assert.deepEqual(store.loadState().jobs[job2.key].sheet.unanswered.map((u) => u.label), ['I agree to the arbitration agreement'], 'the sheet itself still lacks it');
  const held = J('sheet', 'check', job2.key, '--live', file(must));
  assert.deepEqual([held.code, held.json.ask.questions.find((q) => q.ack).options.map((o) => o.label)], [4, ['Yes, I accept', 'Skip this job']], held.stdout);
});

test('a changed consent choice rebuilds the sheet at once, so the yes given to the old sheet no longer lets Chrome submit', () => {
  reset();
  const live = [Q('Email'), Q(STRIPE_REC, { type: 'multi_value_single_select', options: ['Yes', 'No'] })];
  const job = withSheet(live, { [STRIPE_REC]: 'legal' });
  build(job, file(live));
  assert.equal(J('agree', job.key, STRIPE_REC).code, 0);
  build(job, file(live));
  assert.equal(J('sheet', 'check', job.key, '--live', file(live)).code, 0);
  const hash = store.loadState().jobs[job.key].sheet.hash;
  store.updateState((s) => { s.approvals[job.key] = { sheetHash: hash }; handOut(s, job.key); });
  const why = () => approval.maySubmit(store.loadState(), PROFILE, empty, job.key, hash, true, { filled: { step: stepOf(job.key) } }).why;
  assert.equal(why(), 'no_read_back', 'only the filled form is still to check');
  assert.equal(J('agree', job.key, STRIPE_REC, '--decline').code, 0);
  assert.equal(why(), 'sheet_changed', 'the declined consent is a new sheet, which needs its own yes');
  assert.equal(store.loadState().approvals[job.key], undefined, 'the old approval is cleared, so the report asks again');
});

test('a filled job gets the same page as any other, with what is empty on it; "Send it" submits the filled tab, and may-submit checks it on the unchanged sheet', () => {
  reset({ applyMode: 'fill_only' });
  const job = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/50', status: 'apply_ready', company: 'Acme', verifiedAt: new Date().toISOString(), fillReady: { at: new Date().toISOString(), blank: ['Phone'], notRead: ['Cover letter'] }, sheet: { hash: 'h50', passed: true, eeoMissing: false, fields: [{ label: 'Email', value: 'a@b.test', tag: 'fact', required: true }] } });
  store.updateState((s) => { s.jobs[job.key] = job; });
  const q = J('ask', 'approval', '--key', job.key).json;
  assert.match(q.questions[0].question, /filled in an open Chrome tab\. Empty on it: Phone\. Not read: Cover letter\./);
  assert.equal(q.record[qs.SEND_IT], `J approve ${job.key} --submit-now`);
  assert.deepEqual(qs.validateAsk({ questions: q.questions }), []);
  const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'fill_only' };
  const may = () => { const s = store.loadState(); handOut(s, job.key); return approval.maySubmit(s, profile, empty, job.key, 'h50', true, { filled: { step: s.jobs[job.key].inFlight.step } }).why; };
  assert.equal(may(), 'fill_only', 'the fill-only mode never reaches a submit without that answer');
  const base = { overlay: empty, mode: 'attended', now: Date.now(), batchOpen: true, profile };
  assert.equal(ap.applyNext({ ...base, state: store.loadState() }).handouts.length, 0, 'a filled job is not handed out again');
  const r = J('approve', job.key, '--submit-now');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(may(), 'no_read_back', 'the unchanged sheet hash passes, and only the filled form is still to check');
  const h = ap.applyNext({ ...base, state: store.loadState() }).handouts[0];
  assert.deepEqual([h.key, h.submit, h.fillOnly, h.fromFilled], [job.key, true, false, true], 'handed out to submit, filling again first if the tab is gone');
  store.updateState((s) => { s.jobs[job.key].sheet.hash = 'changed'; });
  assert.equal(may(), 'fill_only', 'a changed sheet needs a new answer');
  assert.equal(J('approve', 'nonexistent', '--submit-now').code, 4);
});
