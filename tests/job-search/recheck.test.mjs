import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const lease = await import(`${S}lease.mjs`);
const watcher = await import(`${S}watcher.mjs`);
const ap = await import(`${S}apply.mjs`);
const ov = await import(`${S}overlay.mjs`);
const batch = await import(`${S}batch.mjs`);
const rc = await import(`${S}recheck.mjs`);
const { park } = await import(`${S}work.mjs`);

const dir = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const profileFile = path.join(dir, 'profile.json');
const NOW = Date.parse('2026-12-11T10:00:00Z');
const job = (n, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'prepared', company: `Co${n}`, mark: 'fit', fit: 95, sheet: { hash: `s${n}`, fields: [], unanswered: [], passed: true }, ...over });
const parked = (n, reasons, over = {}) => { const j = job(n, over); park(j, reasons); return j; };
const setup = (jobs, profile = {}) => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(profileFile, JSON.stringify({ applyMode: 'auto_no_new', autoAllow: ['terms'], unattended: { roles: ['pm'], places: ['Berlin'], minScore: 90, hosts: ['greenhouse'] }, facts: { first_name: 'Ana' }, ...profile }));
  store.updateState((s) => {
    Object.assign(s, store.emptyState());
    for (const j of jobs) s.jobs[j.key] = j;
    ap.recordConsent(s, JSON.parse(fs.readFileSync(profileFile, 'utf8')), ov.loadOverlay(), Date.now(), 'skip');
  });
};
const tick = async () => { await lease.claimLease({ holder: 'w', now: NOW }); return watcher.tick({ holder: 'w', now: NOW + 1000, seen: { sig: null } }); };
const J = (n) => store.loadState().jobs[`https://boards.greenhouse.io/acme/jobs/${n}`];

const SEVEN = ['writing_needs_yes', 'new_answer_needs_yes', 'where_needs_answer', 'sheet_changed_needs_new_yes', 'company_excluded', 'already_applied', 'level_excluded'];
const NEWER = ['guard_near_match', 'import_lookalike'];

test('a reason that a release names as retired is released to prepare, never to sending, and the mechanism needs the name', () => {
  setup([parked(1, ['a_retired_reason'], { status: 'apply_ready' }), parked(2, ['a_retired_reason'], { status: 'shortlisted' }), parked(3, ['a_retired_reason', 'login'])]);
  const p = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
  assert.equal(rc.RETIRED_REASONS.length, 0, 'no reason is retired on main today');
  assert.equal(rc.recheckHolds({ profile: p }).released, 0, 'with the list empty nothing is released');
  const r = rc.recheckHolds({ profile: p, retired: ['a_retired_reason'] });
  assert.equal(r.released, 2);
  for (const n of [1, 2]) { assert.equal(J(n).parked, null); assert.equal(J(n).status, 'shortlisted', 'back at prepare'); }
  assert.equal(J(1).sheet, undefined, 'its sheet is built again by prepare');
  assert.deepEqual(J(3).parked.reasons, ['login'], 'the sign-in stays');
});

test('a hold whose reason this version does not know stays held and is listed, the seven that this version parks and a newer version\'s guards too', async () => {
  setup([...SEVEN, ...NEWER].map((r, i) => parked(i + 1, [r])));
  await tick();
  [...SEVEN, ...NEWER].forEach((r, i) => { assert.deepEqual(J(i + 1).parked.reasons, [r], r); assert.equal(J(i + 1).status, 'prepared'); });
  const held = store.loadState().release.recheck.stillHeld;
  assert.equal(held.length, 9, 'every one is listed for the report');
  assert.match(held[0].next.join(' '), /stays held/);
});

test('a hold whose reason still applies stays, and so does everything that waits for the person', async () => {
  setup([
    parked(1, ['login']), parked(2, ['captcha', 'an_unknown_reason']), parked(3, ['needs_facts'], { missingFacts: ['phone'] }),
    parked(4, ['eeo_missing']), parked(5, ['injection_suspected']), parked(6, ['needs_resume_file']),
  ], { resumeThin: true });
  await tick();
  assert.deepEqual(J(1).parked.reasons, ['login']);
  assert.deepEqual(J(2).parked.reasons, ['an_unknown_reason', 'captcha']);
  assert.deepEqual(J(3).parked.reasons, ['needs_facts'], 'the answer is the person\'s');
  assert.deepEqual(J(4).parked.reasons, ['eeo_missing']);
  assert.deepEqual(J(5).parked.reasons, ['injection_suspected']);
  assert.deepEqual(J(6).parked.reasons, ['needs_resume_file']);
  for (const n of [1, 2, 3, 4, 5, 6]) assert.equal(J(n).status, 'prepared');
  assert.equal(store.loadState().release.recheck.released, 0);
  assert.equal(store.loadState().release.recheck.stillHeld.length, 6);
});

test('a hold that code can now settle is released: the fact is there, the choice is made, the resume is whole', async () => {
  setup([parked(1, ['needs_facts'], { missingFacts: ['phone'] }), parked(2, ['eeo_missing']), parked(3, ['needs_resume_file'])], { facts: { phone: '123' }, eeoText: 'I prefer not to say.', resumeThin: false });
  await tick();
  for (const n of [1, 2, 3]) assert.equal(J(n).parked, null, `job ${n}`);
  assert.equal(J(3).status, 'shortlisted', 'the thin resume hold goes back to prepare');
});

test('a held line of a retired reason is dropped, every other line stays', () => {
  setup([]);
  store.updateState((s) => { s.held = [{ reason: 'a_retired_reason', detail: 'x' }, { reason: 'source_empty', detail: 'boards: no jobs' }, { reason: 'a_newer_reason', detail: 'y' }]; });
  rc.recheckHolds({ profile: {}, retired: ['a_retired_reason'] });
  assert.deepEqual(store.loadState().held.map((h) => h.reason), ['source_empty', 'a_newer_reason']);
});

test('the re-check changes no consent, no permission and no yes, and sends nothing', async () => {
  setup([parked(1, ['a_retired_reason'], { status: 'apply_ready' })]);
  store.updateState((s) => { s.approvals['x'] = { sheetHash: 's1' }; });
  const before = JSON.stringify({ c: store.loadState().consent, p: JSON.parse(fs.readFileSync(profileFile, 'utf8')), a: store.loadState().approvals });
  rc.recheckHolds({ profile: JSON.parse(fs.readFileSync(profileFile, 'utf8')), retired: ['a_retired_reason'] });
  assert.equal(J(1).parked, null, 'it released the job');
  const after = JSON.stringify({ c: store.loadState().consent, p: JSON.parse(fs.readFileSync(profileFile, 'utf8')), a: store.loadState().approvals });
  assert.equal(after, before);
  assert.equal(ap.consentStatus(store.loadState(), JSON.parse(fs.readFileSync(profileFile, 'utf8')), ov.loadOverlay()).ok, true);
  assert.ok(!['submitted', 'confirmed', 'apply_ready'].includes(J(1).status));
  assert.equal(store.loadState().applications.length, 0);
});

test('it runs once for a version change, not at the next wake, and not while a batch is open', async () => {
  setup([parked(1, ['needs_facts'], { missingFacts: [] })]);
  batch.openBatch({ mode: 'unattended' });
  await tick();
  assert.ok(J(1).parked, 'a batch is open: nothing changes');
  batch.closeBatch();
  await tick();
  assert.equal(J(1).parked, null);
  store.updateState((s) => { park(s.jobs[Object.keys(s.jobs)[0]], ['needs_facts']); });
  await tick();
  assert.ok(J(1).parked, 'the same version does not look again');
  store.updateState((s) => { s.release.recheck.mark = 'the-version-before'; });
  await tick();
  assert.equal(J(1).parked, null, 'a new version change looks again');
});

test('it is safe to run twice', () => {
  setup([parked(1, ['a_retired_reason']), parked(2, ['login'])]);
  const p = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
  const a = rc.recheckHolds({ profile: p, retired: ['a_retired_reason'] });
  const snap = JSON.stringify(store.loadState().jobs);
  const b = rc.recheckHolds({ profile: p, retired: ['a_retired_reason'] });
  assert.equal(a.released, 1);
  assert.equal(b.released, 0);
  assert.equal(JSON.stringify(store.loadState().jobs), snap);
});

test('the next report says once how many were released and what still waits, with the next step', async () => {
  setup([parked(1, ['needs_facts'], { missingFacts: [] }), parked(2, ['login'])]);
  await tick();
  const first = runJobs(home, ['report']).stdout;
  assert.match(first, /After the update I looked at every held job again\. Released: 1, and each goes through the normal checks again as a new job would\. Still held: 1\./);
  assert.match(first, /Still held: 1\.\n- Co2, Software Engineer: a sign-in\. Next: it needs you at the page, then J unpark/);
  assert.doesNotMatch(runJobs(home, ['report']).stdout, /After the update I looked at every held job again/);
});

test('the version mark covers every file of scripts/, not only the files that the watcher hashes', async () => {
  const paths = await import(`${S}paths.mjs`);
  assert.match(paths.scriptsHash(), /^[0-9a-f]{64}$/);
  assert.notEqual(paths.scriptsHash(), paths.codeHash());
  assert.equal(rc.recheckDue({ release: { recheck: { mark: paths.scriptsHash() } } }), null);
});
