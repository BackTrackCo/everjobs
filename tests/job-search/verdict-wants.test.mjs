import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, wantsNow } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const wants = await import('../../skills/everjobs-start/scripts/lib/wants.mjs');
const J = (...a) => runJobs(home, a);
const dir = path.join(home, '.tenjin-skills', 'job-search');
const NOW = Date.parse('2026-12-14T10:00:00Z');
const empty = { rules: [], lessons: [] };
const U = { roles: ['engineer'], places: ['Berlin'], minScore: 0, hosts: ['*'] };
const profile = (extra = {}) => ({ eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'auto_no_new', places: ['Berlin'], unattended: U, referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, ...extra });
const setProfile = (p) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(p)); };
const noteFile = (text) => { const f = path.join(home, 'note.txt'); fs.writeFileSync(f, text); return f; };
const reviewed = (over = {}) => mkJob({ status: 'apply_ready', fit: 95, mark: 'fit', placeFit: 'yes', sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields: [] }, ...over });
const reset = (...jobs) => { fs.rmSync(dir, { recursive: true, force: true }); setProfile(profile()); store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; }); };
const failure = (j) => ap.jobFailure({ job: j, state: store.loadState(), profile: profile(), overlay: empty, mode: 'unattended', now: NOW });

test('a verdict names the wants it judged: a new note with no word about it sends the job back to review', () => {
  const j = reviewed();
  reset(j);
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only.'), '--wants', 'changed').code, 0);
  const job = { ...reviewed(), wantsFor: wantsNow() };
  assert.notEqual(failure(job), 'review_due', 'a verdict at the current wants is not stale');
  // the person adds "no junior roles": the model rewrites the note and says nothing about wants
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only. No junior roles.')).code, 0);
  assert.equal(failure(job), 'review_due', 'no word means a want changed');
  const items = work.buildWorkList({ ...store.loadState(), jobs: { [job.key]: { ...job, status: 'apply_ready' } } }, empty, NOW, profile(), { groups: true }).items;
  assert.ok(items.some((i) => i.key === job.key && i.reason === 'review_due'), 'the job is reviewed again before it is sent');
});

test('a note rewrite that the model says changed no want keeps the verdicts', () => {
  reset();
  J('prefs', 'set', '--file', noteFile('Senior backend roles only.'), '--wants', 'changed');
  const job = { ...reviewed(), wantsFor: wantsNow() };
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only. Skipped a Stripe job: pay was low.'), '--wants', 'same').json.wantsChanged, false);
  assert.notEqual(failure(job), 'review_due');
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile())), false);
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only. Skipped a Stripe job: pay was low. Remote only.'), '--wants', 'maybe').code, 2, 'only changed or same');
});

test('upkeep marks a verdict from before this change with the current wants, so the upgrade alone reviews nothing again', () => {
  const j = { ...reviewed(), wantsFor: undefined };
  reset(j);
  assert.equal(failure(store.loadState().jobs[j.key]), 'review_due');
  J('start', 'status');
  assert.equal(store.loadState().jobs[j.key].wantsFor, wantsNow());
  assert.notEqual(failure(store.loadState().jobs[j.key]), 'review_due');
});
