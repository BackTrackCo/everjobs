import test from 'node:test';
import { wantsVersion } from '../../skills/everjobs-start/scripts/lib/wants.mjs';
import assert from 'node:assert/strict';
import { mkJob, tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const apply = await import(`${S}apply.mjs`);
const report = await import(`${S}report.mjs`);
const qs = await import(`${S}questions.mjs`);
const empty = { rules: [], lessons: [] };
const profile = { search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' };

// ---- 12: a top job with a hold warning waits for a yes ---------------------------------------------------------------------------
test('in an auto mode a fit job of 90 or more with a hold warning needs the person\'s yes, and goes out after it', () => {
  const job = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/9', status: 'prepared', mark: 'fit', fit: 95, holdWarnings: ['layoff'] });
  assert.equal(apply.unattendedNeedsYes(job), true);
  assert.equal(apply.unattendedNeedsYes({ ...job, holdWarnings: [] }), false);
  assert.equal(apply.unattendedNeedsYes({ ...job, holdWarnings: [], warnings: ['injection_suspected'] }), true);
  const st = { ...store.emptyState(), approvals: {} };
  assert.equal(report.yesNeeded(st, { applyMode: 'auto_no_new' }, job, empty), true, 'the report asks for a yes');
  assert.equal(report.yesNeeded(st, { applyMode: 'auto_no_new' }, { ...job, holdWarnings: [] }, empty), false, 'without the warning no yes is asked');
  // the gate keeps refusing it unattended, and that reason never parks the job
  const refused = apply.unattendedRuleFailure({ ...job, title: 'Engineer', ats: 'greenhouse', placeFit: 'yes', placeFitFor: ['Berlin'] }, { places: ['Berlin'], unattended: { minScore: 50 } }, empty);
  assert.equal(refused, 'warning_blocks_unattended');
});

// ---- 12, the whole path: an auto mode, a top job with a hold warning ------------------------------------------------------------
test('the whole path: the gate refuses it with no person, the report waits for a yes, the approval shows the warning, and after the yes it goes out', () => {
  const NOW2 = Date.parse('2026-11-23T12:00:00Z');
  const U = { minScore: 70 };
  const prof = { applyMode: 'auto_no_new', eeoText: 'Decline every voluntary demographic question (test placeholder).', places: ['Berlin'], unattended: { ...U }, referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } };
  const job = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/12', title: 'Engineer', status: 'apply_ready', fit: 95, mark: 'fit', salary: '110000-130000 EUR', placeFit: 'yes', placeFitFor: ['Berlin'], sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields: [] }, verifiedAt: new Date(NOW2 - 3600000).toISOString(), warnings: ['layoff announced'], holdWarnings: ['layoff announced'] });
  job.wantsFor = wantsVersion(prof); // the verdict judged this person
  const state = store.emptyState();
  state.jobs[job.key] = job;
  apply.recordConsent(state, prof, NOW2);
  state.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date(NOW2).toISOString() };
  const next = (mode) => apply.applyNext({ state, profile: prof, overlay: empty, mode, now: NOW2, batchOpen: true });
  // no person: refused, and the reason is one that never parks it
  const un = next('unattended');
  assert.equal(un.handout, null);
  assert.deepEqual(un.queue.map((x) => x.reason), ['warning_blocks_unattended']);
  // the report waits for the person's yes and does not say applying next
  const text = report.renderReport(state, empty, { now: NOW2, profile: prof, short: true });
  assert.match(text, /waiting for your yes/);
  assert.doesNotMatch(text, /applying next/);
  // the approval shows the warning
  const q = qs.approvalQuestions(state.jobs[job.key], 'employer');
  assert.ok(q.application.includes('warning: layoff announced'));
  // after the person's yes, the attended path sends it out
  assert.equal(next('attended').handout, null, 'no yes yet');
  state.approvals[job.key] = { sheetHash: 'sh1', at: new Date(NOW2).toISOString() };
  const after = next('attended');
  assert.equal(after.handout.key, job.key);
  assert.equal(after.handout.submit, true);
  assert.match(report.renderReport(state, empty, { now: NOW2, profile: prof, short: true }), /approved, applying next/);
});
