import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const lease = await import('../../skills/everjobs-start/scripts/lib/lease.mjs');
const watcher = await import('../../skills/everjobs-start/scripts/lib/watcher.mjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');
const reset = (jobs = []) => { fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'run'), { recursive: true, force: true }); store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; }); noReferrals(); };

test('the work-list has items, held, inventory, rules; an empty one says so and still exits 0', () => {
  reset();
  const empty = work.workList({ now: NOW });
  assert.deepEqual(Object.keys(empty).sort(), ['bring', 'empty', 'held', 'heldForPeriod', 'inventory', 'items', 'notify', 'notifyQuiet', 'rules']);
  assert.equal(empty.empty, true);
  const r = runJobs(home, ['work']);
  assert.equal(r.code, 0, 'an empty list is not an error: a new user sees no failure');
  assert.equal(r.json.empty, true);
  reset([mkJob()]);
  assert.equal(work.workList({ now: NOW }).empty, true, 'a saved job nobody read is no work item: the model picks what to read');
});

test('a parked item never wakes the model again until its key or reasons change', () => {
  const j = mkJob();
  reset([j]);
  store.updateState((s) => work.park(s.jobs[j.key], ['captcha']));
  assert.equal(work.workList({ now: NOW }).items.length, 0);
  assert.equal(work.workList({ now: NOW }).empty, true);
  assert.equal(work.workList({ now: NOW }).inventory.length, 1);
  // same key, same reasons: no change
  assert.equal(store.updateState((s) => work.park(s.jobs[j.key], ['captcha'])), false);
  // changed reasons: a change
  assert.equal(store.updateState((s) => work.park(s.jobs[j.key], ['captcha', 'login'])), true);
  // changed content (key includes the hash): a change
  store.updateState((s) => { s.jobs[j.key].hash = 'other'; });
  assert.equal(store.updateState((s) => work.park(s.jobs[j.key], ['captcha', 'login'])), true);
});

test('a job past new whose verdict went stale stays in the plain list and wakes the watcher', async () => {
  reset();
  await lease.claimLease({ holder: 'w', now: NOW });
  const seen = { sig: null };
  const j = mkJob({ status: 'apply_ready', fit: 88, mark: 'fit', reviewedHash: 'old', hash: 'new' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const plain = work.workList({ now: NOW });
  assert.ok(plain.items.some((i) => i.key === j.key && i.reason === 'review_due'));
  const t = await watcher.tick({ holder: 'w', now: NOW + 2000, seen });
  assert.match(t.lines.join(' '), /1 review_due/);
});

test('an employer page is looked up only for the jobs this period can use: best fit within the number they set, whose form they want', () => {
  const jobs = [90, 80, 70, 20].map((fit, i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i + 1}`, status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: `Co${i + 1}`, fit, employerWebsite: `co${i + 1}.test` }));
  reset(jobs);
  const lookups = (max) => work.buildWorkList(store.loadState(), { rules: [{ id: 'p', effect: 'period_max', value: max, words: 'w', date: '2026-11-23' }], lessons: [] }, NOW, {}).items.filter((i) => i.reason === 'employer_page').map((i) => i.company).sort();
  assert.deepEqual([lookups('none'), lookups(2)], [['Co1', 'Co2', 'Co3', 'Co4'], ['Co1', 'Co2']]);
  store.updateState((s) => { jobs.forEach((j, i) => { s.jobs[j.key].action = ['show', 'skip', 'prepare', 'prepare'][i]; }); });
  assert.deepEqual(lookups(2), ['Co3', 'Co4'], 'a job they only want to see gets no lookup and takes no room');
});
