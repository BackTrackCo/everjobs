import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

// The first round: it goes on with no stop at a pick, and one card after the first forms asks for the referrals and the missing form
// answers of those jobs.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const { loadOverlay } = await import(`${S}overlay.mjs`);
const { wantsVersion } = await import(`${S}wants.mjs`);
const { readProfile: profileNow } = await import(`${S}profile.mjs`);

const J = (...a) => runJobs(home, a, { offline: true });
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const empty = { rules: [], lessons: [] };
const PROFILE = { applyMode: 'attended', places: ['Berlin'], search: { role: 'software engineer', place: 'Berlin' }, facts: { first_name: 'Ada', last_name: 'Example', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', resumeText: 'Ada builds compilers.', updates: false };
const plain = [{ label: 'First name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }, { label: 'Resume', required: true, type: 'input_file' }];
const key = (n) => `https://boards.greenhouse.io/acme/jobs/${n}`;

// A job the first search found and the check kept: reviewed, with an exact employer posting, ready to be prepared in code.
const checked = (n, over = {}) => mkJob({ key: key(n), status: 'reviewed', mark: 'fit', fit: 90 - n, company: `Co${n}`, title: `Engineer ${n}`, questions: plain, layoffCheckedAt: '2026-12-01T00:00:00Z', checkedAt: '2026-12-01T00:00:00Z', ...over });

// A new person after `J start record`.
function fresh(jobs = [], { profile = PROFILE, record = [] } = {}) {
  for (const f of ['rules.json', 'profile.json', 'answers.json']) fs.rmSync(path.join(dir(), f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify(profile));
  const mode = profile.applyMode === 'fill_only' ? 'fill_only' : String(profile.applyMode).startsWith('auto') ? 'auto_no_new' : 'attended';
  assert.equal(J('start', 'record', '--mode', mode, '--frequency', 'daily', '--where', 'employer', ...record).code, 0);
  store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.action) j.wantsFor = wantsVersion(profileNow()); });
  return profile;
}

test('a new person with no number: no stop at a pick, five jobs prepared and listed with link and reason, the rest counted, nothing sent with no yes', () => {
  const profile = fresh(Array.from({ length: 16 }, (_, i) => checked(i + 1, i === 0 ? { salary: '$150,000 - $180,000', fitLine: 'Go, 5 years' } : {})));
  const s = store.loadState();
  assert.equal(s.start.pick, undefined);
  assert.equal(work.plannedJobs(s, profile, empty).length, 5);
  const out = J('report').stdout;
  assert.ok(out.includes(`[Engineer 1, Co1](${key(1)})`) && out.includes('Go, 5 years'), out);
  assert.match(out, /^11 more strong fits are saved\./m);
  assert.equal(Object.keys(store.loadState().approvals).length, 0);
});

test('a number they gave stays theirs, a larger first round too', () => {
  const profile = fresh(Array.from({ length: 30 }, (_, i) => checked(i + 1)), { record: ['--catch-up', '20', '--per-round', '5'] });
  assert.equal(work.plannedJobs(store.loadState(), profile, loadOverlay()).length, 20);
});

test('a job an older version held at its first list is not sent on its own before the update note was shown', async () => {
  const ap = await import(`${S}apply.mjs`);
  const profile = { ...PROFILE, applyMode: 'auto_no_new' };
  const job = checked(1, { status: 'apply_ready', action: 'send', wantsFor: wantsVersion(profile), sheet: { hash: 'h', fields: [] } });
  const state = { ...store.emptyState(), jobs: { [job.key]: job }, start: { pick: { status: 'done', shownAt: '2026-12-02T00:00:00Z', how: 'none' } }, notesSeen: 13 };
  ap.recordConsent(state, profile, Date.now());
  assert.equal(ap.yesNeeded(state, profile, job, empty), true);
  state.notesSeen = 14;
  assert.equal(ap.yesNeeded(state, profile, job, empty), false);
});

test('when every job the person named has closed, nothing is kept and the reply asks for the others', () => {
  fresh([checked(1), checked(2)]);
  store.updateState((s) => { s.jobs[key(2)].status = 'closed'; });
  const r = J('keep', key(2));
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.kept, []);
  assert.equal(r.json.gone[0].why, 'closed');
  assert.equal(J('keep', '9').code, 4, 'a number is not a key: it lands nothing');
});

test('a job they name later is worked on, also one the check dropped, one left alone, and more than the number for a round', () => {
  const later = Array.from({ length: 14 }, (_, i) => key(i + 2));
  fresh(Array.from({ length: 16 }, (_, i) => checked(i + 1, i === 15 ? { status: 'skipped', mark: null, fit: 20, skipReason: 'too senior' } : {})));
  J('keep', key(1));
  store.updateState((s) => { s.jobs[key(2)].left = work.leaveRecord(s.jobs[key(2)], 'no_match', profileNow()); s.start.firstAt = '2026-12-02T00:00:00Z'; });
  const planned = () => work.plannedJobs(store.loadState(), profileNow(), empty).map((j) => j.key).sort();
  const kept = J('keep', ...later, key(16)).json;
  assert.deepEqual([kept.kept.length, kept.gone], [15, undefined]);
  assert.deepEqual(planned(), [key(1), ...later, key(16)].sort());
  store.updateState((s) => { for (const j of Object.values(s.jobs)) Object.assign(j, { status: 'apply_ready', sheet: { hash: 'h', fields: [] } }); });
  assert.equal(work.buildWorkList(store.loadState(), empty, Date.now(), profileNow()).heldForPeriod, 0, 'each comes for their yes in this round');
});

// Jobs whose forms were read: prepared, with these questions on their forms.
function keptAndRead(questions) {
  for (const [n, extra] of Object.entries(questions)) {
    store.updateState((s) => { s.jobs[key(n)].status = 'prepared'; });
    const file = path.join(home, `q${n}.json`);
    fs.writeFileSync(file, JSON.stringify([...plain.slice(0, 2), ...extra]));
    assert.equal(J('sheet', 'build', key(n), '--questions', file).code, 0);
    J('sheet', 'check', key(n));
  }
}

test('the card after the first forms: the referral card for those companies, and what their forms still have open', () => {
  fresh([checked(1), checked(2), checked(3)]);
  const start = { label: 'When can you start?', required: true, type: 'input_text' };
  keptAndRead({ 1: [], 2: [start, { label: 'School', required: true, type: 'input_text' }], 3: [start, { label: 'Notice period', required: true, type: 'input_text' }, { label: 'Current company', required: true, type: 'input_text' }] });
  const r = J('ask', 'after-pick');
  assert.equal(r.code, 0, r.stdout);
  const pages = r.json.cards.flatMap((c) => c.questions);
  assert.deepEqual(pages.map((p) => [p.multiSelect, p.options.map((o) => o.label)]), [[true, ['Co1', 'Co2', 'Co3', 'None of them']]], 'the companies of the jobs being got ready');
  assert.deepEqual(r.json.forms.map((f) => [f.key, f.open.length]), [[key(2), 2], [key(3), 3]]);
  assert.equal(J('ask', 'after-pick', '--unattended').json.asked, false, 'a woken turn asks nothing');
});
