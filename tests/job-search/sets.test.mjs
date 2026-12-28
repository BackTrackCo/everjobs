import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, tmpHome } from './helpers/env.mjs';

// Sets of 8: prepare takes at most 8 planned jobs at a time, best first, and a freed slot fills at once. It paces the work and never
// lowers the total.
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const sets = await import(`${S}sets.mjs`);
const ov = await import(`${S}overlay.mjs`);
const report = await import(`${S}report.mjs`);
const { wantsVersion } = await import(`${S}wants.mjs`);

const NOW = Date.parse('2026-12-02T10:00:00Z');
const { recordConsent } = await import(`${S}apply.mjs`);
const profile = { applyMode: 'attended' };
const auto = { applyMode: 'auto_no_new', places: ['Berlin'] };
const reset = () => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  ov.addRule({ effect: 'period_max', value: 'none', words: 'no limit' }); // a named no limit
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
};
// n planned jobs, read for this profile, job 1 the best fit
const seed = (n, p = profile) => store.updateState((s) => { for (let i = 1; i <= n; i++) { const j = mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i}`, status: 'reviewed', mark: 'fit', fit: 100 - i, company: `Co${i}`, wantsFor: wantsVersion(p) }); s.jobs[j.key] = j; } });
const run = (p = profile) => prep.prepareInCode({ fetch: null, profile: p });
const inSet = () => Object.values(store.loadState().jobs).filter((j) => ['shortlisted', 'prepared', 'apply_ready'].includes(j.status));
const nums = (jobs) => jobs.map((j) => Number(j.key.split('/').pop())).sort((a, b) => a - b);
const setStatus = (num, over) => store.updateState((s) => { Object.assign(s.jobs[`https://boards.greenhouse.io/acme/jobs/${num}`], over); });

test('25 planned jobs: the 8 best are shortlisted, then 8 as the first ones are submitted, then 8, then the last 1, and all 25 in the end', async () => {
  reset();
  seed(25);
  assert.equal(sets.setSize(), 8);
  await run();
  assert.deepEqual(nums(inSet()), [1, 2, 3, 4, 5, 6, 7, 8], 'the best eight, best first');
  await run();
  assert.equal(inSet().length, 8, 'two callers in a row never shortlist past 8');
  const everShortlisted = new Set(nums(inSet()));
  const sizes = [8];
  for (let round = 0; round < 5 && everShortlisted.size < 25; round++) {
    store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.status === 'shortlisted') j.status = 'submitted'; });
    await run();
    const now = inSet();
    sizes.push(now.length);
    for (const n of nums(now)) everShortlisted.add(n);
  }
  assert.deepEqual(sizes, [8, 8, 8, 1]);
  assert.equal(everShortlisted.size, 25, 'every planned job was shortlisted');
});

test('a parked job, a referral hold and an opened page free their slots', async () => {
  reset();
  seed(14);
  await run();
  setStatus(1, { parked: { key: 'k', reasons: ['needs_facts'] } });
  setStatus(2, { openedAt: new Date(NOW).toISOString() });
  setStatus(3, { siteShownAt: new Date(NOW).toISOString() });
  await run();
  assert.deepEqual(nums(inSet()).filter((n) => n > 8), [9, 10, 11], 'three slots refilled');
  assert.equal(nums(inSet()).length, 11);
  store.updateState((s) => { s.jobs['https://boards.greenhouse.io/acme/jobs/4'].parked = { key: 'k', reasons: ['stopped'] }; });
  await run();
  assert.ok(nums(inSet()).includes(12), 'a stop frees a slot too');
});

test('an auto mode: a job that waits for a yes frees its slot at once; one that goes by itself holds it', async () => {
  reset();
  store.updateState((s) => { recordConsent(s, auto, NOW); });
  seed(12, auto);
  await run(auto);
  store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.status === 'shortlisted') { j.status = 'apply_ready'; j.sheet = { hash: 'h', passed: true, fields: [] }; j.action = Number(j.key.split('/').pop()) <= 6 ? 'send' : 'prepare'; } });
  await run(auto);
  const held = nums(inSet());
  assert.deepEqual(held.filter((n) => n <= 8), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(held.includes(9) && held.includes(10), 'the two jobs of the set that need the yes freed slots: 9 and 10 entered');
});
