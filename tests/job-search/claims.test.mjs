import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, noReferrals, wantsNow } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const wake = await import('../../skills/everjobs-start/scripts/lib/wake.mjs');
const { readProfile } = await import('../../skills/everjobs-start/scripts/lib/profile.mjs');
const { loadOverlay } = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const work = await import(`${S}work.mjs`);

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
const rank = (jobs) => jobs.map((j) => ({ op: 'rank', key: j.key, fit: 100, line: 'ok' }));

test('the live-run sequence: ops makes three employer_page items, they are claimed by J work --commit, and J wake takes the alarm', () => {
  const jobs = [fresh(1), fresh(2), fresh(3)];
  reset(jobs);
  assert.deepEqual(J('work', '--commit', '--groups').json.groups.map((g) => g.count), [3], 'the round handed out the three new jobs, now claimed');
  assert.equal(J('ops', JSON.stringify(rank(jobs))).code, 0);
  const refused = J('wake', '--next', 'none', '--why', 'x');
  assert.equal(refused.code, 4, 'due work that nobody has');
  assert.deepEqual(refused.json.due, { employer_page: 3 });
  assert.deepEqual(J('work', '--commit').json.items.map((i) => i.reason), ['employer_page', 'employer_page', 'employer_page']);
  assert.equal(Object.keys(store.loadState().claims).length, 3);
  assert.equal(J('wake', '--next', 'none', '--why', 'x', '--task', 't').code, 0); // the claims run out later: that time is the alarm
  // work that waits for the person never blocks the end of a round
  reset([mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/57', status: 'apply_ready', fit: 90, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1 })]);
  assert.equal(J('wake', '--next', 'none', '--why', 'x').code, 0);
});

// One session that sleeps until its alarm: at each one it hands out what is due and sets the next. `change` is news about the job in
// some turn. Gives the minutes at which an alarm came.
const due = (at) => wake.earliestDue(store.loadState(), readProfile(), loadOverlay(), at);
const alarms = (changeAt) => {
  const j = fresh(4);
  reset([j]);
  store.updateState((s) => { Object.assign(s.jobs[j.key], { status: 'reviewed', reviewedHash: s.jobs[j.key].hash, fit: 70, mark: 'fit', wantsFor: wantsNow() }); });
  const T0 = Date.parse('2026-11-25T10:00:00Z');
  work.workList({ now: T0, commit: true });
  const came = [];
  let next = due(T0);
  for (let m = 1; m <= 70; m++) {
    const at = T0 + m * 60000;
    if (m === changeAt) { store.updateState((s) => { store.bump(s.jobs[j.key]); }); next = due(at); }
    if (!next || next.at > at || !/employer page/.test(next.why)) continue;
    came.push(m);
    work.settleDue(at);
    work.workList({ now: at, commit: true });
    next = due(at);
  }
  return came;
};

test('work that is claimed again after its alarm gets no third alarm', () => {
  assert.equal(work.CLAIM_MS, 20 * 60000);
  assert.deepEqual(alarms(), [20]);
});

test('an item whose version changes during a later claim gets an alarm when that claim ends', () => {
  assert.deepEqual(alarms(30), [20, 40]);
});

// A search that is handed out at each alarm and never finishes, over three periods: how many times each period hands it out.
const searchesByPeriod = (reason, periodDays, finish = () => {}) => {
  const day = 86400000;
  const T0 = new Date(2026, 10, 23, 12).getTime(); // a Monday, local noon
  const end = new Date(2026, 10, 23 + 3 * periodDays).getTime();
  const counts = new Map();
  let at = T0;
  for (let n = 0; n < 200 && at < end; n++) {
    work.settleDue(at);
    const items = work.workList({ now: at }).items;
    if (work.unclaimedDue(store.loadState(), items, at).some((i) => i.reason === reason)) {
      const p = Math.floor((at - new Date(2026, 10, 23).getTime()) / (periodDays * day));
      counts.set(p, (counts.get(p) || 0) + 1);
      work.workList({ now: at, commit: true, unattended: true });
      finish(at);
    }
    const next = due(at);
    if (!next) break;
    at = next.at;
  }
  return [0, 1, 2].map((p) => counts.get(p) || 0);
};
const freeSearch = () => {
  reset();
  J('profile', 'set', JSON.stringify({ search: { role: 'engineer' }, places: ['Berlin'] }));
  store.updateState((s) => { s.tenjin = { status: 'missing' }; });
};

test('a free daily search that never finishes is handed out twice in each period', () => {
  freeSearch();
  assert.deepEqual(searchesByPeriod('search_due', 1), [2, 2, 2]);
});

test('a finished free search is handed out once in its period', () => {
  freeSearch();
  const finish = (at) => store.updateState((s) => { s.routed.lastSearchAt = new Date(at).toISOString(); });
  assert.deepEqual(searchesByPeriod('search_due', 1, finish), [1, 1, 1]);
});

test('an events search that never finishes is handed out again in each later week', () => {
  reset([mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/58', status: 'shortlisted', fit: 90, v: 1 })]);
  J('profile', 'set', JSON.stringify({ events: true }));
  assert.deepEqual(searchesByPeriod('events_due', 7), [2, 2, 2]);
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
