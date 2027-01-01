import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const J = (...a) => runJobs(home, a);

test('claims hide nothing from the person: J work still lists every item it handed out, and it claims no job', () => {
  J('profile', 'set', JSON.stringify({ updates: false }));
  const fresh = mkJob({ key: 'https://www.linkedin.com/jobs/view/8', status: 'new', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: 'Rippling', title: 'Engineer', employerWebsite: 'rippling.test', v: 1 });
  const waiting = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/55', status: 'apply_ready', fit: 90, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1 });
  store.updateState((s) => { for (const j of [fresh, waiting]) s.jobs[j.key] = j; });
  noReferrals();
  const first = J('work', '--commit', '--groups').json;
  assert.deepEqual([first.items.length, first.groups.length], [1, 1]);
  assert.equal(J('work', '--groups').json.items.length, 1, 'the same list again');
  assert.deepEqual(Object.keys(store.loadState().claims), []);
});
