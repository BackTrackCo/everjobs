import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const sweep = await import('../../skills/everjobs-start/scripts/lib/sweep.mjs');
const { screenJob } = await import('../../skills/everjobs-start/scripts/lib/verify.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');

const NOW = Date.parse('2026-11-23T10:00:00Z');
const empty = { rules: [], lessons: [] };

test('place checks in code only warn on the exact fact of a missing place, never guessing place fit', () => {
  const noPlace = mkJob({ city: '', region: '', country: '', remote: false });
  const remoteOnly = mkJob({ city: '', region: '', country: '', remote: true });
  const berlin = mkJob({ city: 'Berlin' });
  const base = { places: ['Berlin'], includeOld: true };
  assert.deepEqual(screenJob(noPlace, base, empty, NOW).drop, []);
  assert.deepEqual(screenJob(noPlace, base, empty, NOW).warnings, ['no place named']);
  assert.deepEqual(screenJob(remoteOnly, base, empty, NOW).warnings, []);
  assert.deepEqual(screenJob(berlin, base, empty, NOW).warnings, []);
  assert.deepEqual(screenJob(remoteOnly, { ...base, remote: true }, empty, NOW).warnings, []);
});

test('routed postings: the catch-up window is checked first, includeOld widens it, the 60-day warning only on a kept job', () => {
  const at = (days) => mkJob({ posted: new Date(NOW - days * 864e5).toISOString() });
  const screen = (days, profile) => screenJob(at(days), { windowDays: 14, ...profile }, empty, NOW);
  assert.deepEqual(screen(10, {}), { drop: [], warnings: [] });
  assert.deepEqual(screen(30, {}).drop, ['outside_date_window'], '15 to 60 days old is dropped');
  assert.deepEqual(screen(90, {}).drop, ['outside_date_window'], 'over 60 days is dropped too, with no warning');
  assert.deepEqual(screen(90, {}).warnings, []);
  assert.deepEqual(screen(30, { includeOld: true }), { drop: [], warnings: [] });
  assert.deepEqual(screen(90, { includeOld: true }), { drop: [], warnings: ['listed over 60 days'] });
  assert.deepEqual(screenJob(at(20), { windowDays: 30 }, empty, NOW).drop, [], 'a wider window keeps it');
});

test('watched boards: age never drops a job, a job over 60 days only warns', () => {
  const at = (days) => mkJob({ posted: new Date(NOW - days * 864e5).toISOString() });
  const screen = (days, profile) => screenJob(at(days), { windowDays: 14, ...profile }, empty, NOW, { source: 'watched' });
  for (const includeOld of [false, true]) {
    assert.deepEqual(screen(10, { includeOld }), { drop: [], warnings: [] });
    assert.deepEqual(screen(30, { includeOld }), { drop: [], warnings: [] });
    assert.deepEqual(screen(90, { includeOld }), { drop: [], warnings: ['listed over 60 days'] });
  }
});

test('a contract job is neither dropped nor flagged by code: whether it is contract work is the review\'s call', () => {
  assert.deepEqual(screenJob(mkJob({ type: 'Contract', title: 'Contract Engineer' }), {}, empty, NOW), { drop: [], warnings: [] });
});

test('cross-source merge keeps one job and records the other URL', () => {
  const a = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/1', url: 'https://boards.greenhouse.io/acme/jobs/1', title: 'Backend Engineer' });
  store.updateState((s) => { s.jobs = {}; s.jobs[a.key] = a; });
  const dupe = { ...a, url: 'https://jobs.lever.co/acme/abc', ats: 'lever' };
  store.updateState((s) => { return require_merge(s, [dupe]); });
  const s = store.loadState();
  assert.equal(Object.keys(s.jobs).length, 1);
  assert.deepEqual(s.jobs[a.key].alsoAt, ['https://jobs.lever.co/acme/abc']);
});
import { mergeJobs } from '../../skills/everjobs-start/scripts/lib/dedupe.mjs';
function require_merge(s, jobs) { return mergeJobs(s, jobs, new Date().toISOString()); }

test('an unchanged content hash skips review; a changed one asks again', () => {
  const j = mkJob({ status: 'new', reviewedHash: 'h1', hash: 'h1' });
  store.updateState((s) => { s.jobs = { [j.key]: j }; });
  assert.deepEqual(work.workList({ now: NOW, groups: true }).items.filter((i) => i.key === j.key), []);
  store.updateState((s) => { s.jobs[j.key].hash = 'h2'; });
  assert.equal(work.workList({ now: NOW, groups: true }).items.find((i) => i.key === j.key).reason, 'review_due');
});

test('a board that drops a second place changes the job: the old place verdict goes, while an unchanged job keeps its hash and verdict', async () => {
  const { contentHash } = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
  const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const read = (rawLocation) => ({ url: 'https://boards.greenhouse.io/acme/jobs/77', ats: 'greenhouse', board: 'greenhouse:acme', sourceId: '77', title: 'Backend Engineer', company: 'Acme', city: 'Toronto', region: '', country: '', remote: false, type: '', salary: null, desc: 'build things', rawLocation, place: 'Toronto|' });
  const key = 'https://boards.greenhouse.io/acme/jobs/77';
  const reviewed = (j, hash) => ({ ...j, key, hash, reviewedHash: hash, status: 'new', placeFit: 'yes', placeFitFor: ['Berlin'], firstSeen: new Date().toISOString(), warnings: [], parked: null });
  // stored before the place text counted: the hash left it out
  const legacy = contentHash({ ...read('Toronto | Berlin'), rawLocation: '' });
  store.updateState((s) => { s.jobs = { [key]: reviewed(read('Toronto | Berlin'), legacy) }; require_merge(s, [read('Toronto | Berlin')]); });
  let j = store.loadState().jobs[key];
  assert.deepEqual([j.hash, j.placeFit], [legacy, 'yes'], 'the same place text: no new review after the upgrade');
  // the board drops Berlin, the place that made the job fit
  store.updateState((s) => require_merge(s, [read('Toronto')]));
  j = store.loadState().jobs[key];
  assert.notEqual(j.hash, legacy);
  assert.equal(j.placeFit, undefined, 'the old verdict goes');
  assert.equal(ap.unattendedRuleFailure({ ...j, fit: 95, mark: 'fit' }, { places: ['Berlin'], unattended: { minScore: 50 } }, { rules: [], lessons: [] }), 'place_not_in_rules', 'auto apply cannot use it');
  assert.equal(work.workList({ now: NOW, groups: true }).items.find((i) => i.key === key).reason, 'review_due', 'the job goes back to review');
  // a read from a source with no place text keeps the stored one and changes nothing
  const h = j.hash;
  store.updateState((s) => require_merge(s, [{ ...read(undefined), rawLocation: undefined }]));
  assert.equal(store.loadState().jobs[key].hash, h);
});

test('a job stored under the old Greenhouse host stays one job when its board is read under the new host, and a changed place still sends it back to review', () => {
  const old = 'https://boards.greenhouse.io/acme/jobs/78';
  const read = (rawLocation, place) => ({ url: 'https://job-boards.greenhouse.io/acme/jobs/78', ats: 'greenhouse', board: 'greenhouse:acme', sourceId: '78', title: 'Backend Engineer', company: 'Acme', city: place, region: '', country: '', remote: false, type: '', salary: null, desc: 'build things', rawLocation, place: `${place}|` });
  const stored = { ...read('Berlin', 'Berlin'), url: old, key: old, hash: 'h-old', reviewedHash: 'h-old', status: 'reviewed', placeFit: 'yes', placeFitFor: ['Berlin'], firstSeen: new Date().toISOString(), warnings: [], parked: null };
  store.updateState((s) => { s.jobs = { [old]: stored }; require_merge(s, [read('Toronto', 'Toronto')]); });
  const jobs = Object.values(store.loadState().jobs);
  assert.deepEqual(jobs.map((j) => j.key), [old], 'one job, under the key it was stored with');
  assert.equal(jobs[0].placeFit, undefined, 'the place verdict goes, so sending automatically cannot use it');
  assert.equal(jobs[0].reviewAgain, true);
});

test('the window runs from the last routed search, at most 14 days, and 14 days when there was none', () => {
  assert.equal(sweep.catchUpDays(null, NOW), 14);
  assert.equal(sweep.catchUpDays(new Date(NOW - 40 * 864e5).toISOString(), NOW), 14);
  assert.equal(sweep.catchUpDays(new Date(NOW - 3 * 864e5).toISOString(), NOW), 4);
});

test('an unreplaced [PATH TO RESUME] asks and reads nothing', () => {
  const r = runJobs(home, ['resume', 'set', '--file', '[PATH TO RESUME]']);
  assert.equal(r.json.read, false);
  assert.equal(fs.existsSync(path.join(home, '.tenjin-skills', 'job-search', 'profile.json')), false);
});
