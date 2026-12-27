import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, noReferrals, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const search = await import('../../skills/everjobs-start/scripts/lib/searchstate.mjs');
const J = (...a) => runJobs(home, a, { offline: true });

// A person whose search started before today: the day's places are the number the code recommends (5 a day).
const yesterday = new Date(Date.now() - 86400000).toISOString();
J('profile', 'set', JSON.stringify({ updates: false, search: { role: 'engineer' }, places: ['Berlin'] }));
noReferrals();
store.updateState((s) => { s.start = { firstAt: yesterday, positionsAt: yesterday }; s.routed = { ...(s.routed || {}), lastSearchAt: yesterday }; });
const profile = store.readProfile ? store.readProfile() : {};

// Judged jobs of one search: status reviewed, with a score and mark, as `J work` leaves them.
const addJudged = (sid, name, fit, n = 5) => store.updateState((s) => {
  for (let i = 0; i < n; i++) {
    const key = `https://boards.greenhouse.io/${name}${i}/jobs/${i + 1}`;
    s.jobs[key] = mkJob({ key, company: `${name}${i}`, status: 'reviewed', fit, mark: 'fit', v: 1, foundBy: sid });
  }
});
const placed = () => Object.values(store.loadState().jobs).filter((j) => j.status !== 'reviewed').map((j) => j.company).sort();
const startSearch = () => store.updateState((s) => search.startSearch(s, { kind: 'web', input: {} }));

test('the best jobs of a search get the places at its end; jobs judged during the search wait', () => {
  const sid = startSearch();
  addJudged(sid, 'weak', 70);
  J('work', '--commit');
  assert.deepEqual(placed(), [], 'no place is taken while the search is open');
  addJudged(sid, 'best', 95);
  J('work', '--commit');
  assert.deepEqual(placed(), [], 'still none during the search, however good the jobs are');
  assert.equal(J('search', 'round', '--done').code, 0);
  J('work', '--commit');
  const got = placed();
  assert.equal(got.length, 5, 'the day has its 5 places');
  assert.ok(got.every((c) => c.startsWith('best')), `the best five take the places, got ${got.join(' ')}`);
});

test('work on a job that already has a place goes on while a search is open', () => {
  store.updateState((s) => { s.jobs['https://boards.greenhouse.io/placed/jobs/1'] = mkJob({ key: 'https://boards.greenhouse.io/placed/jobs/1', company: 'placed', status: 'shortlisted', questions: [], foundBy: null }); });
  startSearch();
  J('work', '--commit');
  assert.notEqual(store.loadState().jobs['https://boards.greenhouse.io/placed/jobs/1'].status, 'shortlisted', 'the job with a place is prepared during the search');
});

test('the hold ends with the period: an open search that never ended holds nothing past it; a day with no search holds nothing', () => {
  const fresh = { jobs: {}, search: { history: [], rounds: [], boards: [], seq: 0 } };
  assert.equal(search.placesHeld(fresh, profile), false, 'no search this period: no hold');
  const open = { jobs: {}, search: { history: [{ id: 's1', kind: 'web', at: new Date().toISOString(), found: 0, new: 0 }], rounds: [], boards: [], seq: 1 } };
  assert.equal(search.placesHeld(open, profile), true, 'an open search holds the places');
  assert.equal(search.placesHeld(open, profile, Date.now() + 2 * 86400000), false, 'the next period releases them');
});
