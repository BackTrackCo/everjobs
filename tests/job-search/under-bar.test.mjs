import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { mkJob, tmpHome } from './helpers/env.mjs';

// In sending automatically the bar is also the floor: a fit job under it is not planned, prepared or asked about, takes no room, and one report
// line says how many. The bar itself does not move.
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ap = await import(`${S}apply.mjs`);
const ss = await import(`${S}searchstate.mjs`);
const report = await import(`${S}report.mjs`);
const profileLib = await import(`${S}profile.mjs`);
const up = await import(`${S}upkeep.mjs`);
const ov = await import(`${S}overlay.mjs`);
const { workList } = await import(`${S}work.mjs`);

const NOW = Date.parse('2026-12-14T10:00:00Z');
const BAR = ap.UNATTENDED_FIT_BAR;
const five = { rules: [{ id: 'p', effect: 'period_max', value: 5, words: 'five a round', date: '2026-12-01' }], lessons: [] };
const auto = (extra = {}) => ({ applyMode: 'auto_no_new', places: ['Berlin'], unattended: { hosts: ['*'], ...extra } });
const job = (n, fit, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'reviewed', mark: 'fit', fit, company: `Co${n}`, ...over });
const stateOf = (jobs) => { const s = store.emptyState(); for (const j of jobs) s.jobs[j.key] = j; return s; };

test('the floor is the bar in sending automatically with none said, and never for a kept job or an attended mode', () => {
  const j = job(1, BAR - 1);
  assert.equal(ap.underFloor(j, auto()), true);
  assert.equal(ap.underFloor(job(2, BAR), auto()), false);
  assert.equal(ap.underFloor({ ...j, kept: true }, auto()), false, 'a kept job is their own choice');
  assert.equal(ap.underFloor({ ...j, kept: true }, auto({ minScore: 95 })), false, 'also under a floor they set');
  assert.equal(ap.underFloor(j, { applyMode: 'attended', places: ['Berlin'] }), false, 'an attended mode is unchanged');
  assert.equal(ap.underFloor(j, auto({ minScore: 0 })), false, 'their own 0 asks about every fit job');
  assert.equal(ap.underFloor(job(3, 80), auto({ minScore: 80 })), false);
  assert.equal(ap.underFloor(job(4, 75), auto({ minScore: 80 })), true);
});

test('5 not kept fit jobs at 80 to 89: the need is 5, none is planned, and the report has the one count line', () => {
  const jobs = [80, 82, 84, 86, 89].map((f, i) => job(i + 1, f));
  const s = stateOf(jobs);
  assert.equal(ss.fitWaiting(s, auto(), NOW), 0, 'they do not count');
  assert.equal(ss.needOf(s, auto(), five, NOW).need, 5);
  assert.equal(workList({ now: NOW, state: s, profile: auto(), overlay: five }).items.filter((i) => i.reason === 'prepare').length, 0);
  const text = report.renderReport(s, five, { now: NOW, profile: auto(), short: true });
  assert.match(text, new RegExp(`5 more jobs fit but score under ${BAR}, so they don't go out by themselves\\. Say 'show them' to see them\\.`));
  assert.equal(Object.values(s.jobs).every((j) => j.status === 'reviewed' && j.mark === 'fit' && typeof j.fit === 'number'), true, 'no state change');
  assert.doesNotMatch(report.renderReport(stateOf([job(9, 95)]), five, { now: NOW, profile: auto(), short: true }), /more jobs? fit but score under/, 'no line at 0');
  assert.doesNotMatch(report.renderReport(s, five, { now: NOW, profile: auto({ minScore: 80 }), short: true }), /fit but score under/, 'no line when they set a floor');
});

test('minScore 80: jobs at 80 to 89 count and are asked about, a job at 75 does not', () => {
  const p = auto({ minScore: 80 });
  const s = stateOf([job(1, 85), job(2, 75)]);
  assert.equal(ss.fitWaiting(s, p, NOW), 1);
  assert.equal(ss.needOf(s, p, five, NOW).fitWaiting, 1);
  const waiting = (fit) => { const j = job(3, fit, { status: 'apply_ready', employerPosting: { url: 'https://x.test/j', confidence: 'exact', source: 'careers_page' }, sheet: { hash: 'h', passed: true, fields: [] }, verifiedAt: new Date(NOW).toISOString() }); return report.renderReport(stateOf([j]), five, { now: NOW, profile: p, short: true }); };
  assert.match(waiting(85), /Need your yes \(1\)/);
  assert.doesNotMatch(waiting(75), /Need your yes/, 'a job under the floor leaves the ask list with no state change');
});

test('replay: the jobs that go out by themselves are the same with the bar as the floor as with no floor, and none under the bar goes out unless kept', () => {
  const jobs = [];
  let n = 0;
  for (const fit of [60, 79, 80, 85, 89, 90, 91, 99]) for (const mark of ['fit', 'possible']) for (const kept of [false, true]) {
    jobs.push(mkJob({ key: `https://jobs.site${++n}.test/acme/jobs/${n}`, ats: 'employer_site', status: 'apply_ready', company: `Co${n}`, fit, mark, kept, placeFit: 'yes', levelHold: false, openConfirmed: true, verifiedAt: new Date(NOW - 3600000).toISOString(), employerPosting: { url: `https://jobs.site${n}.test/acme/jobs/${n}`, system: 'employer_site', confidence: 'confirmed', source: 'careers_page' }, sheet: { hash: `h${n}`, passed: true, eeoMissing: false, fields: [] } }));
  }
  const s = stateOf(jobs);
  s.consent.dryRun = { records: [], confirmedAt: null, rulesHash: null };
  const goes = (profile) => jobs.filter((j) => ap.jobFailure({ job: { ...j, wantsFor: undefined }, state: s, profile, overlay: five, mode: 'unattended', now: NOW }) === null || ap.unattendedRuleFailure(j, profile, five, NOW) === null).map((j) => j.key);
  const now = goes(auto());
  const before = goes(auto({ minScore: 0 })); // no floor: what the code did before this change
  assert.deepEqual(now, before);
  assert.ok(now.length > 0, 'something goes out, so the comparison means something');
  assert.equal(jobs.filter((j) => now.includes(j.key)).every((j) => j.fit >= BAR || j.kept), true);
  assert.equal(jobs.filter((j) => j.fit < BAR && !j.kept && now.includes(j.key)).length, 0);
});

test('the range check: a floor outside 0 to 100 is refused, and a floor changes the rules hash so the consent is asked again', () => {
  for (const [v, ok] of [[0, true], [80, true], [100, true], [-1, false], [101, false]]) {
    const bad = profileLib.validateProfile({ unattended: { hosts: ['*'], minScore: v } });
    assert.equal(bad.some((m) => /minScore/.test(m)), !ok, String(v));
  }
  const base = { applyMode: 'auto_no_new', places: ['Berlin'], unattended: { hosts: ['*'] } };
  const st = store.emptyState();
  ap.recordConsent(st, base, ov.loadOverlay(), NOW);
  assert.equal(ap.consentStatus(st, base, ov.loadOverlay()).ok, true);
  const asked = { ...base, unattended: { ...base.unattended, minScore: 80 } };
  assert.equal(ap.consentStatus(st, asked, ov.loadOverlay()).reason, 'rules_changed', 'a floor the person names is a new yes, asked once');
});

test('upkeep removes a saved minScore of 0, says so once, and keeps the consent valid', async () => {
  const profile = { eeoText: 'x', applyMode: 'auto_no_new', places: ['Berlin'], unattended: { hosts: ['*'], minScore: 0 } };
  const { writeJsonAtomic } = await import(`${S}paths.mjs`);
  const file = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
  writeJsonAtomic(file, profile);
  store.updateState((s) => { Object.assign(s, store.emptyState()); ap.recordConsent(s, profile, ov.loadOverlay(), NOW); });
  assert.equal(ap.consentStatus(store.loadState(), profile, ov.loadOverlay()).ok, true);
  up.upkeep({ save: false });
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.unattended.minScore, undefined);
  assert.equal(ap.consentStatus(store.loadState(), after, ov.loadOverlay()).ok, true, 'the consent stays valid: what goes out by itself is the same');
  assert.equal(store.loadState().upkeepSaid.filter((l) => /no longer wait for your yes/.test(l)).length, 1);
  up.upkeep({ save: false });
  assert.equal(store.loadState().upkeepSaid.filter((l) => /no longer wait for your yes/.test(l)).length, 1, 'said one time');
  assert.match(store.loadState().upkeepSaid.join(' '), new RegExp(`Jobs under ${BAR} no longer wait`));
});

test('a kept job at 80 takes a place in the period, a possible job under the floor does not, and the gate still sends the kept one only by its own rules', async () => {
  const { periodSetOf } = await import(`${S}work.mjs`);
  const kept = job(1, 80, { kept: true, employerPosting: null });
  const plain = job(2, 80, { employerPosting: null });
  const possible = job(3, 85, { mark: 'possible', employerPosting: null });
  const s = stateOf([kept, plain, possible]);
  const inPeriod = periodSetOf(s, auto(), five, NOW);
  assert.deepEqual([kept, plain, possible].map((j) => inPeriod(j)), [true, false, false]);
  assert.equal(ap.underFloor(possible, auto()), true, 'a possible job has the same floor');
  assert.equal(ap.unattendedRuleFailure({ ...kept, placeFit: 'yes', levelHold: false, ats: 'greenhouse' }, auto(), five, NOW), null, 'a kept job is their own choice: no bar');
});
