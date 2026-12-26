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
const fresh = (i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, status: 'new', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: ['MixRank', 'Ledgebrook', 'Rippling'][i % 3], title: `Engineer ${i}`, employerWebsite: `co${i}.test`, hash: `h${i}`, v: 1, reviewRead: { wants: wantsNow(), at: '2026-12-01T00:00:00Z' } });
const reset = (jobs = []) => {
  fs.rmSync(path.join(dir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify({ updates: false }));
  noReferrals();
};
const run = async (opts = {}) => {
  const lines = [];
  const r = await watcher.runWatcher({ write: (l) => lines.push(l), sleep: async () => {}, runner: async () => ({ code: 0 }), ...opts });
  return { ...r, out: lines };
};
const rank = (jobs) => jobs.map((j) => ({ op: 'rank', key: j.key, fit: 100, line: 'ok' }));

test('the live-run sequence: ops makes three employer_page items, they are claimed by J work --commit, and the watcher does not exit for them', async () => {
  const jobs = [fresh(1), fresh(2), fresh(3)];
  reset(jobs);
  assert.deepEqual(J('work', '--commit', '--groups').json.groups.map((g) => g.count), [3], 'the round handed out the three new jobs, now claimed');
  let n = 0;
  const log = [];
  const sleep = async () => {
    n++;
    if (n !== 1) return;
    // the model's turn, while the watcher runs: ops, then the next hand-out
    assert.equal(J('ops', JSON.stringify(rank(jobs))).code, 0);
    const w = J('work', '--commit').json;
    log.push(w.items.map((i) => i.reason));
  };
  const r = await run({ maxTicks: 7, sleep });
  assert.equal(r.reason, 'max_ticks', 'no exit for the three claimed items, over six more ticks');
  assert.deepEqual(log[0], ['employer_page', 'employer_page', 'employer_page']);
  assert.equal(Object.keys(store.loadState().claims).length, 3);
  // started again as the last step, with everything claimed, it runs
  assert.equal((await run({ maxTicks: 2 })).reason, 'max_ticks');
});

test('a watcher started in the middle of a round refuses with one line naming the unclaimed items, then runs once they are claimed', async () => {
  const jobs = [fresh(1), fresh(2), fresh(3)];
  reset(jobs);
  J('work', '--commit');
  J('ops', JSON.stringify(rank(jobs)));
  const mid = await run({ maxTicks: 3 });
  assert.equal(mid.reason, 'unclaimed');
  assert.equal(lease.readLease(), null, 'nothing was started');
  const cli = J('watch');
  assert.match(cli.stdout, /not started: 3 employer_page/);
  assert.equal(cli.code, 0);
  J('work', '--commit');
  assert.equal((await run({ maxTicks: 2 })).reason, 'max_ticks', 'claimed: it runs');
  // work that waits for the person never blocks the restart
  reset([mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/57', status: 'apply_ready', fit: 90, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1 })]);
  assert.notEqual((await run({ maxTicks: 1 })).reason, 'unclaimed');
});

test('without the claim the same three items woke the watcher: that was the noise', async () => {
  const jobs = [fresh(1), fresh(2), fresh(3)];
  reset(jobs);
  J('work', '--commit');
  let n = 0;
  const r = await run({ maxTicks: 7, sleep: async () => { n++; if (n === 1) J('ops', JSON.stringify(rank(jobs))); } });
  assert.equal(r.reason, 'due');
  assert.match(r.out[1], /3 employer_page/);
});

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

// The watcher over 70 minutes, one tick a minute; each wake, the session hands the item out again (a new claim).
const wakesOver70Minutes = async (changeAt) => {
  const j = fresh(4);
  reset([j]);
  store.updateState((s) => { Object.assign(s.jobs[j.key], { status: 'reviewed', reviewedHash: s.jobs[j.key].hash, fit: 70, mark: 'fit', wantsFor: wantsNow() }); });
  const T0 = Date.parse('2026-11-25T10:00:00Z');
  work.workList({ now: T0, commit: true });
  await lease.claimLease({ holder: 'w', pid: process.pid, now: T0 });
  const wakes = [];
  for (let m = 1; m <= 70; m++) {
    const at = T0 + m * 60000;
    if (m === changeAt) store.updateState((s) => { store.bump(s.jobs[j.key]); });
    const { lines } = await watcher.tick({ holder: 'w', now: at });
    if (!lines.length) continue;
    wakes.push(m);
    work.workList({ now: at, commit: true });
  }
  return wakes;
};

test('an unchanged item that is claimed again after its wake does not wake the session again', async () => {
  assert.deepEqual(await wakesOver70Minutes(), [20]);
});

test('an item whose version changes during a later claim wakes again when that claim ends', async () => {
  assert.deepEqual(await wakesOver70Minutes(30), [20, 40]);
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
  store.updateState((s) => { s.tenjin = { status: 'missing' }; });
};

test('a free daily search that never finishes wakes again in each later period', async () => {
  freeSearch();
  assert.deepEqual(await wakesByPeriod('search_due', 1), [2, 2, 2]);
});

test('a finished free search does not wake again in the same period', async () => {
  freeSearch();
  const finish = (at) => store.updateState((s) => { s.routed.lastSearchAt = new Date(at).toISOString(); ((s.search ||= {}).rounds ||= []).push({ at: new Date(at).toISOString(), period: new Date(new Date(at).setHours(0, 0, 0, 0)).toISOString() }); }); // the round is closed
  assert.equal((await wakesByPeriod('search_due', 1, finish))[0], 1);
});

test('an events search that never finishes wakes again in each later week', async () => {
  reset([mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/58', status: 'shortlisted', fit: 90, v: 1 })]);
  J('profile', 'set', JSON.stringify({ events: true }));
  assert.deepEqual(await wakesByPeriod('events_due', 7), [2, 2, 2]);
});

test('a claim ends when its result is ingested, when the item is left, and when the item is no longer due', () => {
  const [a, b, c] = [fresh(5), fresh(6), fresh(7)];
  reset([a, b, c]);
  store.updateState((s) => { for (const j of [a, b, c]) Object.assign(s.jobs[j.key], { status: 'reviewed', reviewedHash: s.jobs[j.key].hash, fit: 70, mark: 'fit', wantsFor: wantsNow() }); });
  J('work', '--commit');
  const claims = () => Object.keys(store.loadState().claims || {}).map((k) => k.split('|')[0]).sort();
  assert.deepEqual(claims(), [a.key, b.key, c.key].sort());
  // ingest of the page lookup for a job
  const file = path.join(dir(), 'careers.json');
  fs.writeFileSync(file, JSON.stringify({ need: 'careers_page', jobKey: a.key, status: 'fulfilled', applyUrl: null, reason: 'none found' }));
  J('ingest', file);
  assert.ok(!claims().includes(a.key), 'ingest ends the claim');
  // J leave ends it too
  J('leave', b.key, '--reason', 'low_score');
  assert.ok(!claims().includes(b.key), 'leave ends the claim');
  // an item that is no longer due (its outcome ran) is dropped when the claims settle
  store.updateState((s) => { s.jobs[c.key].status = 'skipped'; });
  const items = work.workList({ commit: false }).items;
  store.updateState((s) => work.settleClaims(s, items));
  assert.deepEqual(claims(), []);
});

test('claims hide nothing from the person: J work still lists claimed items, and items that wait for the person are never claimed', () => {
  const waiting = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/55', status: 'apply_ready', fit: 90, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1 });
  reset([fresh(8), waiting]);
  const first = J('work', '--commit', '--groups').json;
  assert.deepEqual([first.items.length, first.groups.length], [1, 1]);
  assert.equal(J('work', '--groups').json.items.length, 1, 'the same list again');
  const claimed = Object.keys(store.loadState().claims);
  assert.equal(claimed.length, 1, 'only the item the model can act on');
  assert.match(claimed[0], /new_job$/);
});

test('an apply loop keeps its claims alive: each hand-out refreshes the apply_ready claims', () => {
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/56', status: 'apply_ready', fit: 90, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1 });
  reset([j]);
  const old = new Date(Date.now() - 15 * 60000).toISOString();
  store.updateState((s) => { s.claims = { [`${j.key}|apply_ready`]: { at: old } }; work.refreshClaims(s, 'apply_ready'); });
  assert.ok(Date.now() - Date.parse(store.loadState().claims[`${j.key}|apply_ready`].at) < 60000);
});
