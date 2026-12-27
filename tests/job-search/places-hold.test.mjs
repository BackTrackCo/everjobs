import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, noReferrals, runJobs, tmpHome } from './helpers/env.mjs';

const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const search = await import('../../skills/everjobs-start/scripts/lib/searchstate.mjs');
let home;
const J = (...a) => runJobs(home, a, { offline: true });

// A fresh home for each test: a person whose search started before today. The day's places are the recommended 5 unless a number is saved.
function setup() {
  home = tmpHome();
  const yesterday = new Date(Date.now() - 86400000).toISOString();
  J('profile', 'set', JSON.stringify({ updates: false, search: { role: 'engineer' }, places: ['Berlin'] }));
  noReferrals();
  store.updateState((s) => { s.start = { firstAt: yesterday, positionsAt: yesterday }; s.routed = { ...(s.routed || {}), lastSearchAt: yesterday }; });
}

// Judged jobs of one search: status reviewed, with a score and mark, as `J work` leaves them.
const addJudged = (sid, name, fit, n = 5) => store.updateState((s) => {
  for (let i = 0; i < n; i++) {
    const key = `https://boards.greenhouse.io/${name}${i}/jobs/${i + 1}`;
    s.jobs[key] = mkJob({ key, company: `${name}${i}`, status: 'reviewed', fit, mark: 'fit', v: 1, foundBy: sid });
  }
});
const placed = () => Object.values(store.loadState().jobs).filter((j) => j.status !== 'reviewed').map((j) => j.company).sort();
const startSearch = () => store.updateState((s) => search.startSearch(s, { kind: 'web', input: {} }));

test('with more search due, the best jobs of a search get the places when it is done, not the first ones judged', () => {
  setup();
  J('rules', 'add', '--effect', 'period_max', '--value', '20', '--words', 'twenty a day');
  const sid = startSearch();
  addJudged(sid, 'weak', 70);
  J('work', '--commit');
  assert.deepEqual(placed(), [], 'no place while the search is still due more jobs');
  addJudged(sid, 'best', 95);
  J('work', '--commit');
  assert.deepEqual(placed(), [], 'still none: the need is not met and the round is open');
  assert.equal(J('search', 'round', '--done').code, 0);
  J('work', '--commit');
  const got = placed();
  assert.ok(['best0', 'best1', 'best2', 'best3', 'best4'].every((c) => got.includes(c)), `the best five get places, got ${got.join(' ')}`);
});

test('a cut-off search whose need is met lifts the hold: five good jobs get the day\'s places', () => {
  setup();
  const sid = startSearch();
  addJudged(sid, 'good', 95);
  J('work', '--commit');
  assert.equal(placed().length, 5, 'the five good jobs take the places without a round end');
});

test('a search that runs after the round ended lifts the hold at once', () => {
  setup();
  const sid = startSearch();
  addJudged(sid, 'good', 95);
  assert.equal(J('search', 'round', '--done').code, 0);
  const names = path.join(home, 'names.json');
  fs.writeFileSync(names, JSON.stringify(['Acme Labs']));
  assert.equal(J('boards', 'add', '--file', names).code, 0);
  J('work', '--commit');
  assert.equal(placed().length, 5, 'the judged jobs take the places after the round ended');
});

test('work on a job that already has a place goes on while a search is open', () => {
  setup();
  store.updateState((s) => { s.jobs['https://boards.greenhouse.io/placed/jobs/1'] = mkJob({ key: 'https://boards.greenhouse.io/placed/jobs/1', company: 'placed', status: 'shortlisted', questions: [], foundBy: null }); });
  startSearch();
  J('work', '--commit');
  assert.notEqual(store.loadState().jobs['https://boards.greenhouse.io/placed/jobs/1'].status, 'shortlisted', 'the job with a place is prepared during the search');
});

test('placesHeld: only while more search is due this period, after a search of it ran, and not past the period', () => {
  const now = Date.now();
  const open = { jobs: {}, search: { history: [{ id: 's1', kind: 'web', at: new Date(now).toISOString(), found: 0, new: 0 }], rounds: [], boards: [], seq: 1 } };
  const none = { jobs: {}, search: { history: [], rounds: [], boards: [], seq: 0 } };
  assert.equal(search.placesHeld(open, {}, 0, now), false, 'need met: no hold');
  assert.equal(search.placesHeld(open, {}, 3, now), true, 'more due, a search ran: hold');
  assert.equal(search.placesHeld(none, {}, 3, now), false, 'no search this period: no hold');
  assert.equal(search.placesHeld(open, {}, 3, now + 2 * 86400000), false, 'the next period releases the hold');
  const ended = { ...open, search: { ...open.search, rounds: [{ at: new Date(now + 1000).toISOString(), period: new Date(new Date(now).setHours(0, 0, 0, 0)).toISOString(), searches: 1 }] } };
  assert.equal(search.placesHeld(ended, {}, 3, now + 2000), false, 'a round of the period ended: no hold');
});
