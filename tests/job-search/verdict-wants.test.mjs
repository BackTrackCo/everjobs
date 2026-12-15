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
  const items = work.buildWorkList({ ...store.loadState(), jobs: { [job.key]: { ...job, status: 'apply_ready' } } }, empty, NOW, profile()).items;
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

test('a change of places or of the level words makes the verdict stale; the same wants do not', () => {
  reset();
  const job = { ...reviewed(), wantsFor: wantsNow() };
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile())), false);
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile({ places: ['Vancouver'] }))), true, 'a move from Berlin to Vancouver');
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile({ places: ['Berlin'] }))), false);
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile({ unattended: { ...U, excludeLevels: ['intern'] } }))), true);
  assert.equal(wants.wantsStale({ key: 'x' }, wants.wantsVersion(profile({ places: ['Vancouver'] }))), false, 'a job with no verdict is not stale, it is not reviewed yet');
});

test('a rank names the wants that J review show read, also when the wants changed before the rank', () => {
  const j = mkJob({ status: 'new', hash: 'h1' });
  reset(j);
  J('prefs', 'set', '--file', noteFile('Backend.'), '--wants', 'changed');
  const before = wantsNow();
  assert.equal(J('review', 'show', j.key).code, 0);
  J('prefs', 'set', '--file', noteFile('Backend. No junior roles.'));
  const r = J('ops', JSON.stringify([{ op: 'rank', key: j.key, rev: 'h1', fit: 91, mark: 'fit', placeFit: 'yes', line: 'ok' }]));
  assert.equal(r.code, 0, r.stdout);
  const saved = store.loadState().jobs[j.key];
  assert.equal(saved.wantsFor, before, 'the verdict judged the note the review read');
  assert.equal(wants.wantsStale(saved, wantsNow()), true);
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
  const r = J('start', 'status');
  assert.match(JSON.stringify(r.json.upkeep), /reviewed against/);
  assert.equal(store.loadState().jobs[j.key].wantsFor, wantsNow());
  assert.notEqual(failure(store.loadState().jobs[j.key]), 'review_due');
});

test('the review hands J review show the level words and answers with levelHold; a later rank replaces it', () => {
  const j = mkJob({ status: 'new', hash: 'h7', title: 'Internal Tools Engineer' });
  reset(j);
  setProfile(profile({ unattended: { ...U, excludeLevels: ['intern', 'junior'] } }));
  const show = J('review', 'show', j.key);
  assert.equal(show.code, 0);
  const file = JSON.parse(fs.readFileSync(show.json.file, 'utf8'));
  assert.deepEqual(file.person.neverAutoLevels, ['intern', 'junior']);
  const rank = (extra) => J('ops', JSON.stringify([{ op: 'rank', key: j.key, rev: 'h7', fit: 95, mark: 'fit', placeFit: 'yes', line: 'ok', ...extra }]));
  assert.equal(rank({ levelHold: 'yes' }).code, 2, 'levelHold is true or false');
  assert.equal(rank({ levelHold: true }).code, 0);
  assert.equal(store.loadState().jobs[j.key].levelHold, true);
  assert.equal(rank({}).code, 0);
  assert.equal(store.loadState().jobs[j.key].levelHold, null, 'a rank that says nothing is not a no');
  assert.equal(ap.unattendedRuleFailure({ ...store.loadState().jobs[j.key], ats: 'greenhouse' }, profile({ unattended: { ...U, excludeLevels: ['intern'] } }), empty), 'level_excluded', 'with level words set, no word holds the job');
  assert.equal(rank({ levelHold: false }).code, 0);
  assert.equal(ap.unattendedRuleFailure({ ...store.loadState().jobs[j.key], ats: 'greenhouse' }, profile({ unattended: { ...U, excludeLevels: ['intern'] } }), empty), null, '"Internal Tools" is not an intern: no title word holds it');
});

test('the version is the hash of the person block the review is shown: freelance, role words and the resume start are in it', () => {
  reset();
  const job = { ...reviewed(), wantsFor: wantsNow() };
  const stale = (p) => wants.wantsStale(job, wants.wantsVersion(profile(p)));
  assert.equal(stale({ freelance: 'only' }), true, 'J freelance set only');
  assert.equal(stale({ search: { role: 'engineer', roleWords: ['golang'] } }), true, 'role words');
  assert.equal(stale({ resumeText: 'A different resume.' }), true);
  assert.equal(stale({ freelance: 'off' }), false, 'off is the default');
  // `J review show` hands out the very block the version hashes
  const j = mkJob({ status: 'new', hash: 'h9' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const shown = J('review', 'show', j.key);
  const file = JSON.parse(fs.readFileSync(shown.json.file, 'utf8'));
  assert.deepEqual(file.person, wants.reviewPerson(JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'))));
});

test('upkeep stamps an old verdict only when it judged the places saved now and no level words are set; any other is reviewed again', () => {
  const same = { ...reviewed({ placeFitFor: ['Berlin'] }), wantsFor: undefined };
  const moved = { ...reviewed({ placeFitFor: ['Toronto'] }), wantsFor: undefined };
  reset(same, moved);
  J('start', 'status');
  const jobs = store.loadState().jobs;
  assert.equal(jobs[same.key].wantsFor, wantsNow(), 'judged Berlin, places are Berlin');
  assert.equal(jobs[moved.key].wantsFor, undefined, 'judged Toronto: left for a new review');
  assert.equal(failure(jobs[moved.key]), 'review_due');
  // with level words set, an old verdict made no level judgment: none is stamped
  const old = { ...reviewed({ title: 'Software Engineering Intern' }), wantsFor: undefined };
  reset(old);
  setProfile(profile({ unattended: { ...U, excludeLevels: ['intern'] } }));
  J('start', 'status');
  assert.equal(store.loadState().jobs[old.key].wantsFor, undefined);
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
