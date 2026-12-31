import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, noReferrals, wantsNow } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const lease = await import(`${S}lease.mjs`);
const watcher = await import(`${S}watcher.mjs`);
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const J = (...a) => runJobs(home, a);
const fresh = (i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, status: 'new', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: ['MixRank', 'Ledgebrook', 'Rippling'][i % 3], title: `Engineer ${i}`, employerWebsite: `co${i}.test`, hash: `h${i}`, v: 1 });
const reset = (jobs = []) => {
  fs.rmSync(path.join(dir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify({ updates: false }));
  noReferrals();
};
const rank = (jobs) => J('review', 'show', ...jobs.map((j) => j.key)).json.jobs.map((j) => ({ op: 'rank', key: j.key, rev: j.rev, fit: 100, action: 'send', line: 'ok' }));

test('a claim that times out on a still-open item wakes once, with a version change', async () => {
  const j = fresh(4);
  reset([j]);
  store.updateState((s) => { Object.assign(s.jobs[j.key], { status: 'reviewed', reviewedHash: s.jobs[j.key].hash, fit: 70, mark: 'fit', wantsFor: wantsNow() }); });
  const T0 = Date.parse('2026-11-25T10:00:00Z');
  work.workList({ now: T0, commit: true });
  assert.ok(store.loadState().claims[`${j.key}|employer_page`]);
  await lease.claimLease({ holder: 'w', pid: process.pid, now: T0 });
  const tick = async (at) => (await watcher.tick({ holder: 'w', now: at, seen: { sig: null } })).lines;
  assert.deepEqual(await tick(T0 + 60000), [], 'claimed: no wake');
  assert.deepEqual(await tick(T0 + 19 * 60000), [], 'still inside the limit');
  assert.equal(work.CLAIM_MS, 20 * 60000);
  const woke = await tick(T0 + 21 * 60000);
  assert.equal(woke.length, 1, 'the claim timed out on an item still open: one wake');
  assert.match(woke[0], /1 employer_page/);
  assert.deepEqual(await tick(T0 + 22 * 60000), [], 'once, not again');
  assert.equal(store.loadState().claims[`${j.key}|employer_page`], undefined);
});

// A search that is claimed at each wake and never finishes, seen at the start of three periods in a row, across its first claim timeout.
const wakesByPeriod = async (reason, periodDays, finish = () => {}) => {
  const day = 86400000;
  const T0 = new Date(2026, 10, 23, 12).getTime(); // a Monday, local noon
  await lease.claimLease({ holder: 'w', pid: process.pid, now: T0 });
  const counts = [0, 0, 0];
  for (let p = 0; p < 3; p++) {
    for (const m of [0, 10, 30, 40, 70]) {
      const at = T0 + p * periodDays * day + m * 60000;
      const { lines } = await watcher.tick({ holder: 'w', now: at });
      if (!lines.some((l) => l.includes(reason))) continue;
      counts[p]++;
      work.workList({ now: at, commit: true, unattended: true });
      finish(at);
    }
  }
  return counts;
};
const freeSearch = () => {
  reset();
  J('profile', 'set', JSON.stringify({ search: { role: 'engineer' }, places: ['Berlin'] }));
  store.updateState((s) => { s.tenjin = { status: 'missing' }; s.start = { firstAt: '2026-11-01T00:00:00Z' }; });
};

test('a free daily search that never finishes wakes again in each later period', async () => {
  freeSearch();
  assert.deepEqual(await wakesByPeriod('search_due', 1), [2, 2, 2]);
});

test('claims hide nothing from the person: J work still lists claimed items, and items that wait for the person are never claimed', () => {
  reset(); // the jobs below are judged for the profile this saves
  const waiting = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/55', status: 'apply_ready', fit: 90, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1 });
  const stale = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/8', status: 'apply_ready', fit: 88, mark: 'fit', reviewedHash: 'old', hash: 'new' });
  reset([stale, waiting]);
  const listed = (...f) => J('work', ...f).json.items.map((i) => i.reason).sort();
  const first = listed('--commit');
  assert.ok(first.includes('review_due') && first.includes('apply_ready'), first.join());
  assert.deepEqual(listed(), first, 'the same list again');
  const claimed = Object.keys(store.loadState().claims);
  assert.equal(claimed.length, 1, 'only the item the model can act on');
  assert.match(claimed[0], /review_due$/);
});
