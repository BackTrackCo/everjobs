import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');
const reset = (jobs = []) => {
  runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', 'none', '--words', 'no limit']);
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  noReferrals();
};

const noBoard = (i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: `Co${i}`, title: `Engineer ${i}`, applyLinks: [`https://www.linkedin.com/jobs/view/${i}`], v: 1 });

test('a left item comes back only on its triggers: news about the job or the person\'s answer', async () => {
  const dedupe = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
  const j = noBoard(7);
  const k = noBoard(8);
  reset([j, k]);
  const due = () => work.workList({ now: NOW, commit: true }).items.map((i) => i.key);
  runJobs(home, ['leave', j.key, '--reason', 'no_match']);
  assert.deepEqual(due(), [k.key]);
  // time alone does nothing
  assert.deepEqual(work.workList({ now: NOW + 90 * 86400000 }).items.map((i) => i.key), [k.key]);
  // news about the job: a changed posting (new data) bumps its version
  store.updateState((s) => { dedupe.mergeJobs(s, [{ ...s.jobs[j.key], desc: 'a changed posting', title: s.jobs[j.key].title }], new Date(NOW).toISOString()); });
  assert.ok(due().includes(j.key), 'new data comes back');
  // the person's answer
  runJobs(home, ['leave', j.key, '--reason', 'no_careers_page']);
  assert.deepEqual(due(), [k.key]);
  runJobs(home, ['fact', 'set', 'phone', '+49 151 0000000']);
  assert.ok(!due().includes(j.key), 'a saved form fact revives no left job (B1)');
  runJobs(home, ['leave', j.key, '--reason', 'sign_in']);
  runJobs(home, ['fact', 'set', 'account', 'linkedin.com']);
  assert.ok(due().includes(j.key), 'the person says they have an account there: it comes back');
  // the person says "try again"
  runJobs(home, ['leave', j.key, '--reason', 'sign_in']);
  assert.ok(!due().includes(j.key));
  assert.equal(runJobs(home, ['retry', j.key]).json.retried, 1);
  assert.ok(due().includes(j.key), 'try again');
  // a re-verify that changes the content hash comes back; one that only touches the clock does not
  store.updateState((st) => { dedupe.mergeJobs(st, [{ ...st.jobs[k.key] }], new Date(NOW).toISOString()); }); // settle the content hash
  runJobs(home, ['leave', k.key, '--reason', 'no_match']);
  store.updateState((st) => { dedupe.mergeJobs(st, [{ ...st.jobs[k.key] }], new Date(NOW + 86400000).toISOString()); });
  assert.ok(!due().includes(k.key), 'verified again with no change: still left');
});

test('what waits for the person is pushed once, by the round that lists it', () => {
  const waiting = mkJob({ status: 'apply_ready', company: 'Initech', fit: 90, verifiedAt: new Date(NOW).toISOString(), sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1 });
  reset([waiting]);
  assert.ok(work.workList({ now: NOW, commit: true, unattended: true }).notify, 'the first round carries the push');
  assert.equal(work.workList({ now: NOW + 86400000, commit: true, unattended: true }).notify, null, 'and no later one repeats it');
});
