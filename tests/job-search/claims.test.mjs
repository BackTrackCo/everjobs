import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const { CLAIM_MS } = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const J = (...a) => runJobs(home, a);

// The daily task and an open chat share one state folder. Each has its own session id.
const as = (id, ...a) => { process.env.CLAUDE_CODE_SESSION_ID = id; return J(...a).json; };
const keys = (list) => (list || []).map((i) => i.key).sort();

test('what one session was handed is no work for a second one, until the claim ends by time', () => {
  J('profile', 'set', JSON.stringify({ updates: false }));
  const fresh = mkJob({ key: 'https://www.linkedin.com/jobs/view/8', status: 'new', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: 'Rippling', title: 'Engineer', employerWebsite: 'rippling.test', v: 1 });
  const lookup = mkJob({ key: 'https://www.linkedin.com/jobs/view/9', status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: 'Deel', title: 'Engineer', employerWebsite: 'deel.test', fit: 90, mark: 'fit', v: 1 });
  store.updateState((s) => { for (const j of [fresh, lookup]) s.jobs[j.key] = j; });
  noReferrals();
  const first = as('a', 'work', '--commit', '--groups');
  assert.deepEqual([first.items.length, first.groups.length], [1, 1]);
  assert.equal(as('a', 'work', '--groups').items.length, 1, 'the session that holds it still gets it');

  for (const other of [as('b', 'work'), as('b', 'work', '--commit', '--unattended')]) {
    assert.deepEqual([keys(other.items), other.judgeWaits, other.empty], [[], undefined, true], 'nothing for the second session to do');
    assert.deepEqual(keys(other.taken), [lookup.key]);
    assert.deepEqual([other.taken[0].reason, other.taken[0].at], ['employer_page', store.loadState().claims[`${lookup.key}|employer_page`].at]);
  }

  const back = (t) => new Date(Date.parse(t) - CLAIM_MS).toISOString();
  store.updateState((s) => { for (const c of Object.values(s.claims)) c.at = back(c.at); s.jobs[fresh.key].handedOut = back(s.jobs[fresh.key].handedOut); }); // session a died 20 minutes ago
  const later = as('b', 'work', '--commit', '--groups');
  assert.deepEqual([keys(later.items), later.groups.length, later.taken], [[lookup.key], 1, undefined]);
});
