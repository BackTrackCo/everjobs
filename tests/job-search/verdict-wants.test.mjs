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
  const job = { ...reviewed(), wantsFor: wants.wantsVersion(profile()) };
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
  const job = { ...reviewed(), wantsFor: wants.wantsVersion(profile()) };
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only. Skipped a Stripe job: pay was low.'), '--wants', 'same').json.wantsChanged, false);
  assert.notEqual(failure(job), 'review_due');
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile())), false);
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only. Skipped a Stripe job: pay was low. Remote only.'), '--wants', 'maybe').code, 2, 'only changed or same');
});

test('a change of places makes the verdict stale; the same wants do not', () => {
  reset();
  const job = { ...reviewed(), wantsFor: wants.wantsVersion(profile()) };
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile())), false);
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile({ places: ['Vancouver'] }))), true, 'a move from Berlin to Vancouver');
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile({ places: ['Berlin'] }))), false);
  assert.equal(wants.wantsStale({ key: 'x' }, wants.wantsVersion(profile({ places: ['Vancouver'] }))), false, 'a job with no verdict is not stale, it is not reviewed yet');
});

test('a rank names the wants that J review show read, and one of wants that changed since is not saved', () => {
  const j = mkJob({ status: 'new', hash: 'h1' });
  reset(j);
  J('prefs', 'set', '--file', noteFile('Backend.'), '--wants', 'changed');
  const before = wantsNow();
  const { rev } = J('review', 'show', j.key).json.jobs[0];
  J('prefs', 'set', '--file', noteFile('Backend. No junior roles.'));
  const hand = (rv) => J('ops', JSON.stringify([{ op: 'rank', key: j.key, rev: rv, fit: 100, placeFit: 'yes', action: 'send', line: 'ok' }]));
  const wantsFor = () => store.loadState().jobs[j.key].wantsFor;
  assert.deepEqual(hand(rev).json.superseded, [j.key]);
  assert.equal(wantsFor(), undefined);
  assert.notEqual(wantsNow(), before);
  assert.equal(hand(J('review', 'show', j.key).json.jobs[0].rev).json.applied, 1);
  assert.equal(wantsFor(), wantsNow());
});

test('a low score that was left comes back when a want changes, and stays left when only the note was reworded', () => {
  const j = reviewed({ status: 'reviewed', fit: 40, mark: 'possible' });
  reset(j);
  J('prefs', 'set', '--file', noteFile('Backend roles.'), '--wants', 'changed');
  const leave = () => store.updateState((s) => { s.jobs[j.key].left = work.leaveRecord(s, s.jobs[j.key], empty, 'low_score', profile()); });
  leave();
  assert.equal(work.stillLeft(store.loadState(), store.loadState().jobs[j.key], empty, profile()), true);
  J('prefs', 'set', '--file', noteFile('Reworded.'), '--wants', 'same');
  assert.equal(work.stillLeft(store.loadState(), store.loadState().jobs[j.key], empty, profile()), true, 'a rewrite with no want changed');
  J('prefs', 'set', '--file', noteFile('Reworded. No junior roles.'), '--wants', 'changed');
  assert.equal(work.stillLeft(store.loadState(), store.loadState().jobs[j.key], empty, profile()), false, 'a changed want brings it back');
});

test('upkeep marks a verdict from before this change with the current wants, so the upgrade alone reviews nothing again', () => {
  const j = { ...reviewed(), wantsFor: undefined };
  reset(j);
  assert.equal(failure(store.loadState().jobs[j.key]), 'review_due');
  J('start', 'status');
  assert.equal(store.loadState().jobs[j.key].wantsFor, wantsNow());
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8')); // upkeep changed the mode of this fixture, which has no consent
  assert.notEqual(ap.jobFailure({ job: store.loadState().jobs[j.key], state: store.loadState(), profile: saved, overlay: empty, mode: 'unattended', now: NOW }), 'review_due');
});

test('upkeep saves again the hash of a job left as a low score, so the upgrade alone brings it back to no work', () => {
  const j = { ...reviewed({ status: 'reviewed', fit: 40, mark: 'possible' }), wantsFor: undefined };
  reset(j);
  store.updateState((s) => { s.jobs[j.key].left = { reason: 'low_score', at: new Date(NOW).toISOString(), inputs: 'hash-of-the-earlier-build' }; });
  assert.equal(work.stillLeft(store.loadState(), store.loadState().jobs[j.key], empty, profile()), false, 'control: the saved hash no longer matches');
  J('start', 'status');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8')); // upkeep may have changed other settings of this fixture
  assert.equal(work.stillLeft(store.loadState(), store.loadState().jobs[j.key], empty, saved), true);
});

test('the version is the hash of the person block the review is shown: freelance, role words and the resume start are in it', () => {
  reset();
  const job = { ...reviewed(), wantsFor: wants.wantsVersion(profile()) };
  const stale = (p) => wants.wantsStale(job, wants.wantsVersion(profile(p)));
  assert.equal(stale({ freelance: 'only' }), true, 'J freelance set only');
  assert.equal(stale({ search: { role: 'engineer', roleWords: ['golang'] } }), true, 'role words');
  assert.equal(stale({ resumeText: 'A different resume.' }), true);
  assert.equal(stale({ freelance: 'off' }), false, 'off is the default');
  assert.equal(stale({ applyMode: 'attended' }), true, 'sending on their own turned off or on: a doubt is prepared in one and only shown in the other');
  // `J review show` hands out the very block the version hashes
  J('start', 'status'); // upkeep first: it changes the mode of this fixture, which has no consent
  const j = mkJob({ status: 'new', hash: 'h9' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const shown = J('review', 'show', j.key);
  const file = JSON.parse(fs.readFileSync(shown.json.file, 'utf8'));
  assert.deepEqual(file.person, wants.reviewPerson(JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'))));
});

test('upkeep stamps an old verdict only when it judged the places saved now; any other is reviewed again', () => {
  const same = { ...reviewed({ placeFitFor: ['Berlin'] }), wantsFor: undefined };
  const moved = { ...reviewed({ placeFitFor: ['Toronto'] }), wantsFor: undefined };
  reset(same, moved);
  J('start', 'status');
  const jobs = store.loadState().jobs;
  assert.equal(jobs[same.key].wantsFor, wantsNow(), 'judged Berlin, places are Berlin');
  assert.equal(jobs[moved.key].wantsFor, undefined, 'judged Toronto: left for a new review');
  assert.equal(failure(jobs[moved.key]), 'review_due');
});

test('an automatic email waits for a review when the verdict is stale', async () => {
  const em = await import('../../skills/everjobs-start/scripts/lib/email.mjs');
  const fresh = reviewed();
  const stale = { ...reviewed(), wantsFor: 'old' };
  reset(fresh, stale);
  store.updateState((s) => { s.jobs[fresh.key].wantsFor = wantsNow(); });
  const st = store.loadState();
  const c = (j) => ({ to: 'a@b.test', job: j.key });
  const p = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'));
  assert.equal(em.recipientProblem(st, c(fresh), empty, p, { unattended: true, now: NOW }), null);
  assert.equal(em.recipientProblem(st, c(stale), empty, p, { unattended: true, now: NOW }), 'review_due');
});
