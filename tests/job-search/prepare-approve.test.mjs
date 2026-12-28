import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, wantsNow } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const qs = await import(`${S}questions.mjs`);
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const J = (...a) => runJobs(home, a);
const reset = (jobs = [], profile = { places: ['New York'], facts: { first_name: 'Ada', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', resumeText: 'Ada builds compilers.' }) => {
  fs.rmSync(path.join(dir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify({ ...profile, updates: false }));
  store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.wantsFor !== undefined) j.wantsFor = wantsNow(); }); // the verdicts here judged this profile
  return profile;
};
const plain = [{ label: 'First name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }, { label: 'Resume', required: true, type: 'input_file' }];
const student = { label: 'Are you currently a student?', required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] };
const planned = (n, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'reviewed', fit: 90 - n, company: `Co${n}`, title: `Engineer ${n}`, questions: plain, v: 1, layoffCheckedAt: '2026-12-01T00:00:00Z', ...over });

test('attended: a missing fact is asked inside the approval, with its fixed answers and "Skip this job"; the yes covers the completed sheet', async () => {
  const j = planned(4, { city: 'New York', region: 'NY', questions: [...plain, student, { label: 'Notice period', required: true, type: 'input_text' }] });
  const profile = reset([j]);
  await prep.prepareInCode({ fetch: null, profile });
  const held = store.loadState().jobs[j.key];
  assert.equal(held.status, 'prepared');
  assert.equal(held.awaitingApproval, true);
  assert.equal(held.parked, null, 'not parked: nothing is asked before the approval');
  assert.deepEqual(held.missingFacts.sort(), ['notice_period', 'student_status']);
  const ask = J('ask', 'approval', '--key', j.key).json;
  assert.equal(ask.step, 'facts first', 'a fact never shares a call with the approval');
  assert.equal(ask.questions[0].header, 'Missing fact');
  assert.deepEqual(ask.questions[0].options.map((o) => o.label), ['Yes', 'No', 'Skip this job'], 'the form\'s own options, word for word');
  assert.deepEqual(ask.plain.map((p) => p.fact), ['notice_period'], 'a fact with no fixed answers is a plain question');
  assert.deepEqual(qs.validateAsk({ questions: ask.questions }), []);
  assert.ok(ask.application.some((l) => /^Email: ada@example\.test \(fact\)/.test(l)), 'the prepared application is shown');
  // no yes without the completed sheet
  assert.equal(J('approve', j.key).code, 4);
  const before = store.loadState().jobs[j.key].sheet.hash;
  assert.equal(J('approve', j.key, '--facts', '{"student_status":"No"}').code, 4, 'still one fact short');
  const done = J('approve', j.key, '--facts', '{"notice_period":"Two weeks"}');
  assert.equal(done.code, 0, done.stdout);
  assert.equal(store.loadState().approvals[j.key], undefined, 'saving facts approves nothing');
  const ask2 = J('ask', 'approval', '--key', j.key).json;
  assert.equal(ask2.step, undefined, 'the approval comes after, with the completed sheet');
  assert.equal(ask2.record[qs.SEND_IT], `J approve ${j.key}`);
  const ok = J('approve', j.key);
  assert.equal(ok.code, 0, ok.stdout);
  assert.match(ok.json.state, /^Submitted: none\. Applying next: /);
  const s = store.loadState();
  assert.equal(s.jobs[j.key].status, 'apply_ready');
  assert.notEqual(s.jobs[j.key].sheet.hash, before);
  assert.equal(s.approvals[j.key].sheetHash, s.jobs[j.key].sheet.hash, 'the yes covers the completed sheet');
  assert.equal(J('profile', 'get').json.facts.student_status, 'No');
});

test('attended: an answer to a field the writer left blank is on the next approval, which does not ask it again; a correction is on it too', async () => {
  const tell = { label: 'Tell us', required: true, type: 'textarea' };
  const j = planned(7, { city: 'New York', region: 'NY', questions: [...plain, tell], drafts: { 'Tell us': null }, mappedAt: new Date().toISOString() });
  const profile = reset([j]);
  await prep.prepareInCode({ fetch: null, profile });
  const ask = J('ask', 'approval', '--key', j.key).json;
  assert.equal(ask.step, 'facts first');
  assert.deepEqual(ask.plain.map((p) => p.label), ['Tell us']);
  assert.equal(J('answer', 'add', '--label', 'Tell us', '--value', 'I like building compilers.', '--key', j.key).code, 0);
  const ask2 = J('ask', 'approval', '--key', j.key).json;
  assert.equal(ask2.record[qs.SEND_IT], `J approve ${j.key}`, 'the answer is on the sheet: the approval is next');
  assert.ok(ask2.application.includes('Tell us: I like building compilers. (answer)'));
  // the person corrects it on the complete sheet: the sheet is built again, so the yes goes to the new answer
  assert.equal(J('answer', 'add', '--label', 'Tell us', '--value', 'I like databases.', '--key', j.key).code, 0);
  assert.ok(J('ask', 'approval', '--key', j.key).json.application.includes('Tell us: I like databases. (answer)'), 'the correction is on the sheet');
  assert.equal(J('approve', j.key).code, 0);
  // a correction after the yes: the yes was for the old sheet, so it is asked again, and a new yes covers the new sheet
  assert.equal(J('answer', 'add', '--label', 'Tell us', '--value', 'I like compilers and databases.', '--key', j.key).code, 0);
  assert.equal(store.loadState().approvals[j.key], undefined, 'the old yes no longer counts');
  assert.equal(J('approve', j.key).code, 4, 'a yes to the old prompt is refused');
  assert.ok(J('ask', 'approval', '--key', j.key).json.application.includes('Tell us: I like compilers and databases. (answer)'));
  assert.equal(J('approve', j.key).code, 0);
  assert.equal(store.loadState().approvals[j.key].sheetHash, store.loadState().jobs[j.key].sheet.hash);
  // a correction after the form was filled in Chrome: the open tab holds the old answer, so "Submit it now" is refused and the job is
  // filled again first
  store.updateState((s) => { s.jobs[j.key].fillReady = { at: new Date().toISOString() }; });
  assert.equal(J('answer', 'add', '--label', 'Tell us', '--value', 'Compilers.', '--key', j.key).code, 0);
  assert.equal(store.loadState().jobs[j.key].fillReady, null, 'the filled tab no longer matches the sheet');
  // "Submit it now" asked while Chrome was off, then a correction: the next handout after a new yes fills the form again
  store.updateState((s) => { s.jobs[j.key].fillReady = { at: new Date().toISOString() }; s.approvals[j.key] = { sheetHash: s.jobs[j.key].sheet.hash }; s.jobs[j.key].submitNow = { sheetHash: s.jobs[j.key].sheet.hash }; });
  assert.equal(J('answer', 'add', '--label', 'Tell us', '--value', 'Databases.', '--key', j.key).code, 0);
  assert.equal(store.loadState().jobs[j.key].submitNow, null, 'the old submit request is gone');
  J('ask', 'approval', '--key', j.key);
  assert.equal(J('approve', j.key).code, 0);
  J('batch', 'open');
  const h = J('apply', 'next').json.handout;
  assert.equal(h && h.key, j.key, JSON.stringify(h));
  assert.equal(h.fromFilled, undefined, 'filled again, not sent from the old tab');
});

test('in an auto mode nobody is asked: a missing fact holds the job as needs_facts', async () => {
  const profile = reset([], { facts: { first_name: 'Ada', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'auto_no_new' });
  const j = planned(5, { questions: [...plain, student], fit: 95 });
  store.updateState((s) => { s.jobs[j.key] = j; });
  await prep.prepareInCode({ fetch: null, profile });
  const held = store.loadState().jobs[j.key];
  assert.deepEqual(held.parked.reasons, ['needs_facts']);
  assert.notEqual(held.awaitingApproval, true);
});
