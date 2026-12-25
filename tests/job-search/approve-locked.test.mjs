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
const { answersFile, loadAnswers } = await import(`${S}answers.mjs`);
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

test('a yes to fill the form only is no yes to send it', () => {
  const job = setup();
  assert.equal(J('approve', job.key, '--fill-only').code, 0);
  assert.equal(J('fillonly', job.key, 'off').code, 0);
  assert.equal(store.loadState().approvals[job.key], undefined);
  assert.equal(yes(job).code, 0);
});

test('two new answers of the same label: an edit goes to the one it names, and one that fails its check saves neither', () => {
  const MORE = 'If yes, please explain';
  const questions = [QUESTIONS[0], { id: 'visa_more', label: MORE, parent: 'Do you need a visa?', required: true, type: 'textarea' }, { id: 'worked_more', label: MORE, parent: 'Have you worked here before?', required: true, type: 'textarea', maxLength: 60 }];
  const job = setup([], { questions, job: { fieldMap: { 'first name': { source: 'first_name' }, visa_more: { source: 'none' }, worked_more: { source: 'none' } } }, drafts: { visa_more: 'I have a work permit.', worked_more: 'I was an intern here in 2019.' } });
  assert.equal(yes(job).code, 0, 'the form takes the yes');
  const edit = (text) => { const f = path.join(home, 'edits.json'); fs.writeFileSync(f, JSON.stringify({ worked_more: text })); return J('writing', 'approve', job.key, '--edits', f).code; };
  assert.notEqual(edit('I was an intern on the tools team for a whole summer, and I would like to come back.'), 0);
  assert.deepEqual(loadAnswers().entries, []);
  assert.equal(edit('I was an intern on the tools team.'), 0);
  assert.deepEqual(store.loadState().jobs[job.key].sheet.fields.map((f) => f.value), ['Ada', 'I have a work permit.', 'I was an intern on the tools team.']);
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

test('"Not for me" on a job that waits for its yes says it is skipped and will not be submitted, not that a yes waits for a new approval', () => {
  const job = setup();
  const r = J('approve', job.key, '--withdraw', '--skip', 'location: the person said not for me');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(store.loadState().jobs[job.key].status, 'skipped');
});

test('taking back a yes says which jobs had already gone out, and leaves a sent job as it is', () => {
  const sent = mkJob({ key: 'https://boards.greenhouse.io/harbor/jobs/4', company: 'Harbor', status: 'submitted', statusAt: ago(0), fit: 88 });
  const busy = mkJob({ key: 'https://boards.greenhouse.io/pebble/jobs/5', company: 'Pebble', status: 'apply_ready', fit: 85, inFlight: { step: 'step1', at: ago(0), host: 'boards.greenhouse.io', mode: 'attended', submit: true, sheetHash: 'h' } });
  const quill = setup([sent, busy]);
  assert.equal(yes(quill).code, 0);
  store.updateState((s) => { for (const j of [sent, busy]) s.approvals[j.key] = { sheetHash: 'h', at: ago(0) }; });
  const r = J('approve', quill.key, sent.key, busy.key, '--withdraw');
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual([r.json.revoked, r.json.alreadySent, r.json.inFlight], [[quill.key], [sent.key], [busy.key]]);
  assert.doesNotMatch(r.json.state, /Submitted: none/);
  const s = store.loadState();
  assert.equal(s.jobs[sent.key].status, 'submitted');
  assert.equal(s.approvals[quill.key], undefined);
  assert.equal(s.approvals[busy.key], undefined, 'the job a browser has loses its yes, so its last check says no');
  assert.equal(s.jobs[busy.key].inFlight, null);
});

test('a second take-back still reports a job that passed its last check and has no result yet', () => {
  const job = setup();
  assert.equal(yes(job).code, 0);
  store.updateState((s) => { handOut(s, job.key); s.jobs[job.key].mayAt = ago(0); });
  for (const n of [1, 2]) {
    const r = J('approve', job.key, '--withdraw');
    assert.deepEqual([r.json.inFlight, r.json.revoked], [[job.key], []], `take-back ${n}`);
  }
});

test('"Not for me" waits while a submit that passed its last check has no result yet', () => {
  const job = setup();
  assert.equal(yes(job).code, 0);
  store.updateState((s) => { handOut(s, job.key); s.jobs[job.key].mayAt = ago(0); });
  const r = J('approve', job.key, '--withdraw', '--skip', 'pay');
  assert.deepEqual([r.code, r.json.why], [4, 'sending'], r.stdout);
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
  assert.equal(J('approve', job.key, '--withdraw', '--skip', 'pay').code, 0);
  const live = path.join(home, 'live.json');
  fs.writeFileSync(live, JSON.stringify(QUESTIONS));
  const check = J('sheet', 'check', job.key, '--live', live);
  assert.deepEqual([check.code, check.json.why], [4, 'skipped'], 'the browser fills nothing');
  const stage = J('uploads', 'stage', job.key);
  assert.deepEqual([stage.code, stage.json.why], [4, 'skipped'], 'no resume goes into the form');
  assert.notEqual(lastCheck(home, job.key, job.sheet.hash).code, 0);
  J('batch', 'close');
});

test('"Not for me" in an unattended round stops a job Chrome has not checked yet, and waits for one that passed its last check', () => {
  const [queued, checked] = [readyJob(71), readyJob(72)];
  store.updateState((s) => { Object.assign(s, stateOf([queued, checked])); handOut(s, queued.key); handOut(s, checked.key); s.jobs[checked.key].mayAt = ago(0); });
  assert.equal(J('batch', 'open', '--unattended').code, 0);
  const r = J('approve', queued.key, '--withdraw', '--skip', 'pay');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(store.loadState().jobs[queued.key].status, 'skipped');
  assert.equal(r.json.state, 'Skipped: Co71. I won\'t submit it.', 'Chrome had it but had not passed its last check');
  assert.deepEqual(lastCheck(home, queued.key, 'h71').json.why, 'already_applied', 'its last check says no');
  const busy = J('approve', checked.key, '--withdraw', '--skip', 'pay');
  assert.deepEqual([busy.code, busy.json.why], [4, 'sending']);
  assert.equal(store.loadState().jobs[checked.key].status, 'apply_ready', 'the result can still be recorded');
  assert.equal(J('approve', queued.key, '--withdraw').code, 4, 'a plain take-back still waits for the round');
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

test('the route stays while a submit that passed its last check has no result yet', () => {
  const job = setup([], { job: { siteLinks: INDEED }, profile: EMPLOYER_FIRST });
  assert.equal(yes(job).code, 0);
  store.updateState((s) => { handOut(s, job.key); s.jobs[job.key].mayAt = ago(0); });
  const r = J('approve', job.key, '--via', 'site');
  assert.deepEqual([r.code, r.json.why], [4, 'sending']);
  const s = store.loadState();
  assert.equal(s.jobs[job.key].applyVia, undefined);
  assert.ok(s.approvals[job.key], 'the yes stays with the application that may be going out');
});

test('a new answer held under "only saved answers" shows in the chat report, and its approval there ends the hold', () => {
  const job = setup([], { profile: { applyMode: 'auto_no_new' } });
  store.updateState((s) => { work.park(s.jobs[job.key], ['new_answer_needs_yes']); });
  assert.match(J('report').stdout, new RegExp(DRAFT['Why do you want to work here?']), 'the chat shows the draft to approve');
  assert.equal(J('writing', 'approve', job.key).code, 0);
  const j = store.loadState().jobs[job.key];
  assert.equal(j.parked, null, 'nothing holds the job now');
  assert.ok(j.sheet.passed && !j.sheet.fields.some((f) => f.tag === 'new_writing'), 'the answer is a saved one, which this mode sends');
});

test('"I applied" said twice records one application', () => {
  const j = readyJob(22, { siteLinks: INDEED, siteShownAt: ago(0) });
  store.updateState((s) => { Object.assign(s, stateOf([j])); });
  assert.equal(J('site', 'applied', j.key, 'yes').code, 0);
  const r = J('site', 'applied', j.key, 'yes');
  assert.equal(r.code, 0, r.stdout);
  const s = store.loadState();
  assert.equal(s.jobs[j.key].status, 'submitted');
  assert.equal(s.applications.length, 1);
});

test('nothing after the submit is recorded: a transition from submitted to an outcome is refused', () => {
  const sent = readyJob(35, { status: 'submitted', statusAt: ago(DAY) });
  store.updateState((s) => { Object.assign(s, stateOf([sent], { applications: [{ key: sent.key, companyKey: 'co35|x', at: ago(DAY) }] })); });
  for (const to of ['confirmed', 'interview', 'offer', 'rejected', 'withdrawn']) assert.equal(J('ops', JSON.stringify([{ op: 'transition', key: sent.key, to }])).code, 2, to);
  assert.equal(store.loadState().jobs[sent.key].status, 'submitted');
});
