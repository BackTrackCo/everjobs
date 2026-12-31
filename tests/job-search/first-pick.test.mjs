import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

// The first-run pick and the card after it: the first search stops at a list, only the jobs the person keeps are worked on, and one
// card then asks for the referrals and the missing form answers of those jobs.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const work = await import(`${S}work.mjs`);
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

// A new person: the first `J start record` opens the pick (none with `--no-pick`).
function fresh(jobs = [], { profile = PROFILE, record = [] } = {}) {
  for (const f of ['rules.json', 'profile.json', 'answers.json']) fs.rmSync(path.join(dir(), f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify(profile));
  const mode = profile.applyMode === 'fill_only' ? 'fill_only' : String(profile.applyMode).startsWith('auto') ? 'auto_no_new' : 'attended';
  assert.equal(J('start', 'record', '--mode', mode, '--frequency', 'daily', '--where', 'employer', ...record).code, 0);
  store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.action) j.wantsFor = wantsVersion(profileNow()); });
  return profile;
}
const worked = () => Object.values(store.loadState().jobs).filter((j) => !['new', 'reviewed', 'closed', 'skipped'].includes(j.status)).map((j) => j.key).sort();

test('while the pick waits nothing is prepared', async () => {
  const profile = fresh([1, 2, 3].map((n) => checked(n)));
  assert.deepEqual(work.plannedJobs(store.loadState(), profile, empty), []);
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(J('work', '--commit').code, 0);
  assert.deepEqual(worked(), [], 'neither the watcher\'s prepare pass nor J work prepares a job');
  assert.throws(() => store.applyOps([{ op: 'transition', key: key(1), to: 'shortlisted' }]), /keep/);
  assert.deepEqual(J('report').json.waitForTheirPick.sort(), [key(1), key(2), key(3)], 'and a report says what waits for them');
});

test('each list they were shown is kept as it was numbered, and only the jobs they name are kept', () => {
  const profile = fresh([checked(1), checked(2), checked(3)]);
  J('shown', key(3), key(1));
  assert.deepEqual(J('shown', key(1), key(2)).json.pick.lists, [[key(3), key(1)], [key(1), key(2)]]);
  store.updateState((s) => { s.jobs[key(0)] = checked(0, { fit: 99, checkedAt: new Date(Date.now() + 1000).toISOString() }); });
  const r = J('keep', key(1), key(3));
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.kept.map((k) => k.key), [key(1), key(3)]);
  assert.deepEqual(r.json.pick, { status: 'done', how: 'picked' });
  assert.deepEqual(work.plannedJobs(store.loadState(), profile, empty).map((j) => j.key).sort(), [key(0), key(1), key(3)].sort(), 'the kept jobs, and the job checked after the pick, as for anyone');
  assert.equal(J('keep', '9').code, 4, 'a number is not a key: it lands nothing');
});

test('when every job the person named has closed, nothing is kept: the pick stays open and the reply asks for the others', () => {
  fresh([checked(1), checked(2), checked(3)]);
  J('shown', key(1), key(2), key(3));
  store.updateState((s) => { s.jobs[key(2)].status = 'closed'; });
  const r = J('keep', key(2));
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.pick, { status: 'pending', how: null });
  assert.doesNotMatch(r.json.next, /done/, 'the task stays open with the pick');
  assert.equal(J('keep', key(1)).json.pick.status, 'done', 'the next answer ends it');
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

// Kept jobs whose forms were read: prepared, with these questions on their forms.
function keptAndRead(questions) {
  for (const [n, extra] of Object.entries(questions)) {
    store.updateState((s) => { s.jobs[key(n)].status = 'prepared'; });
    const file = path.join(home, `q${n}.json`);
    fs.writeFileSync(file, JSON.stringify([...plain.slice(0, 2), ...extra]));
    assert.equal(J('sheet', 'build', key(n), '--questions', file).code, 0);
    J('sheet', 'check', key(n));
  }
}

test('after the pick: the referral card for the kept companies only, and what their forms still have open', () => {
  fresh([checked(1), checked(2), checked(3), checked(4)]);
  J('keep', key(1), key(2), key(3));
  const start = { label: 'When can you start?', required: true, type: 'input_text' };
  keptAndRead({ 1: [], 2: [start, { label: 'School', required: true, type: 'input_text' }], 3: [start, { label: 'Notice period', required: true, type: 'input_text' }, { label: 'Current company', required: true, type: 'input_text' }] });
  const r = J('ask', 'after-pick');
  assert.equal(r.code, 0, r.stdout);
  const pages = r.json.cards.flatMap((c) => c.questions);
  assert.deepEqual(pages.map((p) => [p.multiSelect, p.options.map((o) => o.label)]), [[true, ['Co1', 'Co2', 'Co3', 'None of them']]], 'only the kept companies');
  assert.deepEqual(r.json.forms.map((f) => [f.key, f.open.length]), [[key(2), 2], [key(3), 3]]);
  assert.equal(J('ask', 'after-pick', '--unattended').json.asked, false, 'a woken turn asks nothing');
});
