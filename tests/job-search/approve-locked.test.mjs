import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, lastCheck, handOut, withFieldIds } from './helpers/env.mjs';

// The locked approval commands, run as the chat runs them: a yes bound to the sheet hash, "Not for me" as one locked take-back and
// skip, the employer route at the last submit check, and "I applied" and an offer recorded once.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const { answersFile } = await import(`${S}answers.mjs`);
const work = await import(`${S}work.mjs`);
const J = (...a) => runJobs(home, a);
const DAY = 86400000;
const RESUME = path.join(home, 'r.pdf');
fs.writeFileSync(RESUME, 'resume');

// The person's yes: the card is shown, then answered.
const yes = (job) => { J('ask', 'approval', '--key', job.key); return J('approve', job.key); };
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const QUESTIONS = [
  { label: 'First Name', required: true, type: 'input_text' },
  { label: 'Resume/CV', required: true, type: 'input_file' },
  { label: 'Why do you want to work here?', required: true, type: 'textarea', maxLength: 400 },
];
const DRAFT = { 'Why do you want to work here?': 'I build the developer tools this team makes.' };
const INDEED = [{ site: 'Indeed', url: 'https://www.indeed.com/viewjob?jk=abc' }];
const EMPLOYER_FIRST = { apply: { where: 'employer', source: 'person' } };
const EMAIL_FIELD = { label: 'Email', value: 'ada@example.test', tag: 'fact', required: true };
const readyJob = (i, over = {}) => mkJob({ key: `https://boards.greenhouse.io/co${i}/jobs/${i}`, company: `Co${i}`, status: 'apply_ready', fit: 80, sheet: { hash: `h${i}`, passed: true, fields: [EMAIL_FIELD] }, ...over });
const stateOf = (jobs, more = {}) => ({ ...store.emptyState(), jobs: Object.fromEntries(jobs.map((j) => [j.key, j])), ...more });

// A person with a saved profile and one job whose checked sheet waits for a yes. The sheet carries one new answer.
function setup(extra = [], { job: over = {}, profile = {}, questions = QUESTIONS, drafts = DRAFT } = {}) {
  J('profile', 'set', JSON.stringify({ eeoText: 'Decline every voluntary demographic question.', referralList: { answeredAt: ago(DAY), words: 'none' }, resumePath: RESUME, facts: { first_name: 'Ada', email: 'ada@example.test' }, applyMode: 'attended', ...profile }));
  const job = mkJob({ key: 'https://boards.greenhouse.io/quill/jobs/1', company: 'Quill', status: 'apply_ready', fit: 91, drafts, ...over });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of [job, ...extra]) s.jobs[j.key] = j; });
  fs.rmSync(answersFile(), { force: true });
  const qf = path.join(home, 'q.json');
  fs.writeFileSync(qf, JSON.stringify(withFieldIds(questions)));
  assert.equal(J('sheet', 'build', job.key, '--questions', qf).code, 0);
  { const c = J('sheet', 'check', job.key); assert.equal(c.code, 0, c.stdout); }
  return store.loadState().jobs[job.key];
}

test('a yes counts only for the form a card showed: none with no card, none for a form that changed since, none through J ops', () => {
  const job = setup();
  const ops = (hash) => J('ops', JSON.stringify([{ op: 'approve', key: job.key, sheetHash: hash }])).code;
  assert.deepEqual([J('approve', job.key).json.why, ops(job.sheet.hash)], ['not_shown', 4]);
  J('ask', 'approval', '--key', job.key);
  J('answer', 'add', '--key', job.key, '--label', 'First Name', '--value', 'Eve');
  assert.equal(J('approve', job.key).json.why, 'not_shown');
  assert.deepEqual(store.loadState().approvals, {});
});

test('a yes to fill the form only is no yes to send it, and `--submit-now` is only for a form that is filled', () => {
  const job = setup();
  assert.equal(J('approve', job.key, '--fill-only').code, 0);
  assert.equal(J('fillonly', job.key, 'off').code, 0);
  J('ask', 'approval', '--key', job.key);
  assert.notEqual(J('approve', job.key, '--submit-now').code, 0);
  assert.equal(store.loadState().approvals[job.key], undefined);
  assert.equal(yes(job).code, 0);
});

test('"Not for me" on an approved, ready job takes the yes back and ends at skipped with the reason', () => {
  const job = setup();
  assert.equal(yes(job).code, 0);
  const r = J('approve', job.key, '--withdraw', '--skip', 'pay: the person said not for me');
  assert.equal(r.code, 0, r.stdout);
  const s = store.loadState();
  assert.equal(s.jobs[job.key].status, 'skipped');
  assert.equal(s.jobs[job.key].skipReason, 'pay: the person said not for me');
  assert.equal(s.approvals[job.key], undefined);
});

test('"Not for me" and a switch to the job site wait while a submit that passed its last check has no result yet', () => {
  const job = setup([], { job: { siteLinks: INDEED } });
  assert.equal(yes(job).code, 0);
  store.updateState((s) => { handOut(s, job.key); s.jobs[job.key].mayAt = ago(0); });
  const r = J('approve', job.key, '--withdraw', '--skip', 'pay');
  assert.deepEqual([r.code, r.json.why], [4, 'sending'], r.stdout);
  assert.equal(J('approve', job.key, '--via', 'site').json.why, 'sending');
  assert.equal(store.loadState().jobs[job.key].status, 'apply_ready', 'the result can still be recorded');
});

test('"Not for me" after Chrome passed its last check refuses, so the job stays where its result can be recorded', () => {
  const job = setup();
  assert.equal(yes(job).code, 0);
  assert.equal(J('batch', 'open').code, 0);
  assert.equal(J('apply', 'next').code, 0);
  { const r = lastCheck(home, job.key, job.sheet.hash); assert.equal(r.code, 0, r.stdout); }
  const r = J('approve', job.key, '--withdraw', '--skip', 'pay');
  assert.deepEqual([r.code, r.json.why], [4, 'sending']);
  assert.equal(store.loadState().jobs[job.key].status, 'apply_ready');
  J('batch', 'close');
});

test('"Not for me" after Chrome got the job stops it at its first step: no live check, no resume staged, and the last check says no', () => {
  const job = setup();
  assert.equal(yes(job).code, 0);
  assert.equal(J('batch', 'open').code, 0);
  assert.equal(J('apply', 'next').json.handout.key, job.key, 'Chrome has the job');
  assert.deepEqual(J('approve', job.key, '--withdraw', '--skip', 'pay').json.inFlight, [job.key], 'the person hears that it was already in Chrome');
  const live = path.join(home, 'live.json');
  fs.writeFileSync(live, JSON.stringify(QUESTIONS));
  const check = J('sheet', 'check', job.key, '--live', live);
  assert.deepEqual([check.code, check.json.why], [4, 'skipped'], 'the browser fills nothing');
  const stage = J('uploads', 'stage', job.key);
  assert.deepEqual([stage.code, stage.json.why], [4, 'skipped'], 'no resume goes into the form');
  assert.notEqual(lastCheck(home, job.key, job.sheet.hash).code, 0);
  J('batch', 'close');
});

test('"Not for me" and a take-back in an unattended round stop a job Chrome has not checked yet; "Not for me" waits for one that passed its last check', () => {
  const [queued, checked, held] = [readyJob(71), readyJob(72), readyJob(73)];
  store.updateState((s) => { Object.assign(s, stateOf([queued, checked, held])); for (const j of [queued, checked, held]) handOut(s, j.key); s.jobs[checked.key].mayAt = ago(0); });
  assert.equal(J('batch', 'open', '--unattended').code, 0);
  const r = J('approve', queued.key, '--withdraw', '--skip', 'pay');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(store.loadState().jobs[queued.key].status, 'skipped');
  assert.equal(r.json.state, 'Skipped: Co71. I won\'t submit it.', 'Chrome had it but had not passed its last check');
  assert.deepEqual(lastCheck(home, queued.key, 'h71').json.why, 'already_applied', 'its last check says no');
  const busy = J('approve', checked.key, '--withdraw', '--skip', 'pay');
  assert.deepEqual([busy.code, busy.json.why], [4, 'sending']);
  assert.equal(store.loadState().jobs[checked.key].status, 'apply_ready', 'the result can still be recorded');
  assert.equal(J('approve', held.key, '--withdraw').code, 0);
  assert.notEqual(lastCheck(home, held.key, 'h73').code, 0, 'a take-back holds the form: its last check says no');
  J('batch', 'close');
});

test('a switch to the job site drops the employer yes, and the last submit check then says no', () => {
  const job = setup([], { job: { siteLinks: INDEED }, profile: EMPLOYER_FIRST });
  assert.equal(yes(job).code, 0);
  assert.equal(J('batch', 'open').code, 0);
  assert.equal(J('apply', 'next').code, 0);
  assert.equal(J('approve', job.key, '--via', 'site').code, 0);
  assert.equal(store.loadState().approvals[job.key], undefined);
  const r = lastCheck(home, job.key, job.sheet.hash);
  assert.deepEqual([r.code, r.json.why], [4, 'site_path']);
  J('batch', 'close');
});

test('"I applied" is saved for a page the skill never opened, and said twice it records one application', () => {
  const j = readyJob(22, { siteLinks: INDEED });
  store.updateState((s) => { Object.assign(s, stateOf([j])); });
  assert.equal(J('site', 'applied', j.key, 'yes').code, 0);
  const r = J('site', 'applied', j.key, 'yes');
  assert.equal(r.code, 0, r.stdout);
  const s = store.loadState();
  assert.equal(s.jobs[j.key].status, 'submitted');
  assert.equal(s.jobs[j.key].applied.site, 'Indeed');
  assert.equal(s.applications.length, 1);
});

test('"It went through" is saved while the form that passed its last check has no result yet, and nothing sends it again', () => {
  const job = setup();
  assert.equal(yes(job).code, 0);
  assert.equal(J('batch', 'open').code, 0);
  assert.equal(J('apply', 'next').code, 0);
  assert.equal(lastCheck(home, job.key, job.sheet.hash).code, 0);
  assert.equal(J('submitted', job.key).code, 0);
  const s = store.loadState();
  assert.deepEqual([s.jobs[job.key].status, s.jobs[job.key].send.outcome, s.applications.length], ['submitted', 'sent', 1]);
  assert.notEqual(lastCheck(home, job.key, job.sheet.hash).code, 0);
  assert.equal(J('apply', 'next').json.handout, null);
  J('batch', 'close');
});

test('"It did not go out" is not saved while the form is being sent, and says so; once its helper has stopped it is saved', () => {
  const job = setup();
  assert.equal(yes(job).code, 0);
  assert.equal(J('batch', 'open').code, 0);
  const { step } = J('apply', 'next').json.handout;
  assert.equal(lastCheck(home, job.key, job.sheet.hash).code, 0);
  const early = J('unpark', job.key);
  assert.deepEqual([early.code, early.json.why], [4, 'sending'], early.stdout);
  assert.equal(J('apply', 'next').json.handout, null, 'nothing sends it a second time');
  assert.equal(J('stop', job.key, '--step', step).json.parked, 'sent_unknown');
  assert.equal(J('unpark', job.key).code, 0);
  assert.equal(store.loadState().jobs[job.key].send.outcome, 'not_sent');
  J('batch', 'close');
});

test('what the person says while a form is filled is saved at once: the form does not go out with the old answer, and is filled again with the new one', () => {
  const KEY = 'https://boards.greenhouse.io/quill/jobs/1';
  const said = [
    [['answer', 'add', '--key', KEY, '--label', 'Why do you want to work here?', '--value', 'My own words.'], 'sheet_changed'],
    [['fact', 'set', 'first_name', 'Adele'], 'sheet_changed'],
    [['rules', 'add', '--effect', 'exclude_company', '--value', 'Quill', '--words', 'never Quill'], 'company_excluded'],
  ];
  for (const [command, why] of said) {
    const job = setup();
    assert.equal(yes(job).code, 0);
    assert.equal(J('batch', 'open').code, 0);
    assert.equal(J('apply', 'next').json.handout.key, job.key);
    const r = J(...command);
    assert.equal(r.code, 0, r.stdout);
    const last = lastCheck(home, job.key, job.sheet.hash);
    assert.deepEqual([last.code, last.json.why], [4, why], command.join(' '));
    if (why === 'sheet_changed') {
      assert.equal(yes(job).code, 0);
      const again = J('apply', 'next').json.handout;
      assert.ok(again && again.sheetHash !== job.sheet.hash, 'after a new yes the form is filled again right away');
    }
    J('batch', 'close');
  }
});
