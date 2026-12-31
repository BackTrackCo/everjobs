import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const { canonical } = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const { sha } = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const wants = await import('../../skills/everjobs-start/scripts/lib/wants.mjs');
const J = (...a) => runJobs(home, a);
const dir = path.join(home, '.tenjin-skills', 'job-search');
const NOW = Date.parse('2026-12-14T10:00:00Z');
const empty = { rules: [], lessons: [] };
const profile = (extra = {}) => ({ eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'auto_no_new', places: ['Berlin'], referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, ...extra });
const setProfile = (p) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(p)); };
const noteFile = (text) => { const f = path.join(home, 'note.txt'); fs.writeFileSync(f, text); return f; };
const reviewed = (over = {}) => mkJob({ status: 'apply_ready', fit: 95, mark: 'fit', action: 'send', sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields: [] }, ...over });
const reset = (...jobs) => { fs.rmSync(dir, { recursive: true, force: true }); setProfile(profile()); store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; }); };
// Why sending automatically does not take this job now, or null when it goes.
const failure = (j, p = profile()) => { const state = store.loadState(); state.jobs = { [j.key]: j }; state.consent = { unattended: { at: 'x' }, dryRun: { records: [], confirmedAt: 'x' } }; const r = ap.applyNext({ state, profile: p, overlay: empty, now: NOW, batchOpen: true }); return r.handout ? null : r.queue[0].reason; };

test('a verdict names the wants it judged: a new note with no word about it sends the job back to review', () => {
  const j = reviewed();
  reset(j);
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only.'), '--wants', 'changed').code, 0);
  const job = { ...reviewed(), wantsFor: wants.wantsVersion(profile()) };
  assert.equal(failure(job), null, 'a verdict at the current wants goes');
  // the person adds "no junior roles": the model rewrites the note and says nothing about wants
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only. No junior roles.')).code, 0);
  assert.equal(failure(job), 'review_due', 'no word means a want changed');
  const items = work.buildWorkList({ ...store.loadState(), jobs: { [job.key]: { ...job, status: 'apply_ready' } } }, empty, NOW, profile(), { groups: true }).items;
  assert.ok(items.some((i) => i.key === job.key && i.reason === 'review_due'), 'the job is reviewed again before it is sent');
});

test('a change of what they want, where they live or the resume sends the jobs back to be read; an answer on a form does not', () => {
  reset();
  const job = { ...reviewed(), wantsFor: wants.wantsVersion(profile()) };
  const stale = (p) => wants.wantsStale(job, wants.wantsVersion(profile(p)));
  assert.equal(stale({ freelance: 'only' }), true, 'J freelance set only');
  assert.equal(stale({ resumeText: 'A different resume.' }), true);
  assert.equal(stale({ facts: { ...(profile().facts || {}), location: 'Halifax, Canada' } }), true, 'where they live');
  assert.equal(stale({ facts: { ...(profile().facts || {}), work_status: 'I need sponsorship.' } }), true, 'their right to work');
  assert.equal(stale({ facts: { ...(profile().facts || {}), phone: '+1 416 555 0100' } }), false, 'a phone number');
  assert.equal(stale({ applyMode: 'attended' }), true, 'sending on their own turned off or on: a doubt is prepared in one and only shown in the other');
  // `J review show` hands out that block, the facts as they are saved
  J('start', 'status'); // upkeep first: it changes the mode of this fixture, which has no consent
  const j = mkJob({ status: 'new', hash: 'h9' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const shown = J('review', 'show', j.key);
  const file = JSON.parse(fs.readFileSync(shown.json.file, 'utf8'));
  assert.deepEqual(file.person, wants.reviewPerson(JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'))));
  assert.doesNotMatch(JSON.stringify(file), /demographic/, 'their voluntary demographic answers stay out');
});

test('a note rewrite that the model says changed no want keeps the verdicts', () => {
  reset();
  J('prefs', 'set', '--file', noteFile('Senior backend roles only.'), '--wants', 'changed');
  const job = { ...reviewed(), wantsFor: wants.wantsVersion(profile()) };
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only. Skipped a Stripe job: pay was low.'), '--wants', 'same').json.wantsChanged, false);
  assert.equal(failure(job), null);
  assert.equal(wants.wantsStale(job, wants.wantsVersion(profile())), false);
  assert.equal(J('prefs', 'set', '--file', noteFile('Senior backend roles only. Skipped a Stripe job: pay was low. Remote only.'), '--wants', 'maybe').code, 2, 'only changed or same');
});

test('an answer saved before the reader read the person\'s words for sending is read again before anything goes out or is asked: an update never carries it over', () => {
  // the released version hashed the person block without `applying`, and had no action
  const person = { role: null, roleWords: [], remote: false, freelance: 'off', places: ['Berlin'], resumeStart: null };
  const released = sha(canonical({ note: 0, person })).slice(0, 12);
  const jobs = [released, undefined].map((wantsFor) => ({ ...reviewed({ action: undefined }), wantsFor }));
  reset(...jobs);
  store.updateState((s) => { ap.recordConsent(s, profile(), NOW); });
  J('start', 'status');
  for (const j of jobs) {
    assert.equal(failure(store.loadState().jobs[j.key]), 'review_due');
    assert.ok(work.buildWorkList(store.loadState(), empty, NOW, profile(), { groups: true }).items.some((i) => i.key === j.key && i.reason === 'review_due'));
  }
  const report = J('report').json;
  assert.equal(report.needYes, undefined);
  assert.ok(report.planned.length && report.planned.every((x) => x.now === 'is read again first'), JSON.stringify(report.planned));
});
