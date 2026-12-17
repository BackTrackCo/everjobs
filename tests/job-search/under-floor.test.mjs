import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { mkJob, tmpHome } from './helpers/env.mjs';

// In sending automatically with no score floor said, a job that is not `fit` is under the floor: it is not planned, prepared or asked about, takes
// no room, and one report line says how many. There is no score bar: a fit job goes at any score.
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ap = await import(`${S}apply.mjs`);
const ss = await import(`${S}searchstate.mjs`);
const report = await import(`${S}report.mjs`);
const profileLib = await import(`${S}profile.mjs`);
const up = await import(`${S}upkeep.mjs`);
const ov = await import(`${S}overlay.mjs`);
const { graph } = await import(`${S}graph.mjs`);
const { workList } = await import(`${S}work.mjs`);

const NOW = Date.parse('2026-12-14T10:00:00Z');
const five = { rules: [{ id: 'p', effect: 'period_max', value: 5, words: 'five a round', date: '2026-12-01' }], lessons: [] };
const auto = (extra = {}) => ({ applyMode: 'auto_no_new', places: ['Berlin'], unattended: { hosts: ['*'], ...extra } });
const job = (n, fit, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'reviewed', mark: 'fit', fit, company: `Co${n}`, ...over });
const stateOf = (jobs) => { const s = store.emptyState(); for (const j of jobs) s.jobs[j.key] = j; return s; };

test('the default floor is the fit mark in sending automatically with none said, and never for a kept job or an attended mode', () => {
  const j = job(1, 95, { mark: 'possible' });
  assert.equal(ap.underFloor(j, auto()), true);
  assert.equal(ap.underFloor(job(2, 60), auto()), false, 'a fit job at 60 is not under it');
  assert.equal(ap.underFloor({ ...j, kept: true }, auto()), false, 'a kept job is their own choice');
  assert.equal(ap.underFloor({ ...j, kept: true }, auto({ minScore: 95 })), false, 'also under a floor they set');
  assert.equal(ap.underFloor(j, { applyMode: 'attended', places: ['Berlin'] }), false, 'an attended mode is unchanged');
  assert.equal(ap.underFloor(j, auto({ minScore: 0 })), false, 'their own 0 asks about every job');
  assert.equal(ap.underFloor(job(3, 70, { mark: 'possible' }), auto({ minScore: 70 })), false, 'a floor they say is a number for both marks');
  assert.equal(ap.underFloor(job(4, 60), auto({ minScore: 70 })), true);
});

test('5 not kept possible jobs: the need is 5, none is planned, and the report has the one count line that counts only what is hidden', () => {
  const jobs = [91, 85, 70, 65, 60].map((f, i) => job(i + 1, f, { mark: 'possible' }));
  const s = stateOf(jobs);
  assert.equal(ss.fitWaiting(s, auto(), NOW), 0, 'they do not count');
  assert.equal(ss.needOf(s, auto(), five, NOW).need, 5);
  assert.equal(workList({ now: NOW, state: s, profile: auto(), overlay: five }).items.filter((i) => i.reason === 'prepare').length, 0);
  const text = report.renderReport(s, five, { now: NOW, profile: auto(), short: true });
  assert.match(text, /5 more jobs might fit but have a doubt, so they don't go out by themselves\. Say 'show them' to see them\./);
  assert.doesNotMatch(text, /score/i, 'no number and no score in the line');
  assert.equal(Object.values(s.jobs).every((j) => j.status === 'reviewed' && j.mark === 'possible'), true, 'no state change');
  assert.doesNotMatch(report.renderReport(stateOf([job(9, 95), job(10, 60)]), five, { now: NOW, profile: auto(), short: true }), /might fit/, 'fit jobs are not hidden, so no line');
  assert.doesNotMatch(report.renderReport(s, five, { now: NOW, profile: auto({ minScore: 50 }), short: true }), /might fit/, 'no line when they set a floor');
});

test('a floor of the person: a job at or above it counts and is asked about, a job under it does not', () => {
  const p = auto({ minScore: 70 });
  const s = stateOf([job(1, 75), job(2, 65)]);
  assert.equal(ss.fitWaiting(s, p, NOW), 1);
  assert.equal(ss.needOf(s, p, five, NOW).fitWaiting, 1);
  const waiting = (fit) => { const j = job(3, fit, { mark: 'possible', status: 'apply_ready', employerPosting: { url: 'https://x.test/j', confidence: 'exact', source: 'careers_page' }, sheet: { hash: 'h', passed: true, fields: [] }, verifiedAt: new Date(NOW).toISOString() }); return report.renderReport(stateOf([j]), five, { now: NOW, profile: p, short: true }); };
  assert.match(waiting(75), /Need your yes \(1\)/);
  assert.doesNotMatch(waiting(65), /Need your yes/, 'a job under the floor leaves the ask list with no state change');
});

test('replay: with no floor said, exactly the fit jobs and the kept jobs go out by themselves, at any score', () => {
  const jobs = [];
  let n = 0;
  for (const fit of [40, 60, 76, 79, 80, 89, 90, 99]) for (const mark of ['fit', 'possible']) for (const kept of [false, true]) {
    jobs.push(mkJob({ key: `https://jobs.site${++n}.test/acme/jobs/${n}`, ats: 'employer_site', status: 'apply_ready', company: `Co${n}`, fit, mark, kept, placeFit: 'yes', openConfirmed: true, verifiedAt: new Date(NOW - 3600000).toISOString(), employerPosting: { url: `https://jobs.site${n}.test/acme/jobs/${n}`, system: 'employer_site', confidence: 'confirmed', source: 'careers_page' }, sheet: { hash: `h${n}`, passed: true, eeoMissing: false, fields: [] } }));
  }
  const goes = (profile) => jobs.filter((j) => ap.unattendedRuleFailure(j, profile, five, NOW) === null);
  const now = goes(auto({ minScore: 0 }));
  assert.ok(now.length > 0, 'something goes out, so the comparison means something');
  assert.equal(now.every((j) => j.mark === 'fit' || j.kept), true);
  assert.equal(jobs.filter((j) => (j.mark === 'fit' || j.kept) && !now.includes(j)).length, 0, 'every fit job and every kept job goes, whatever its score');
  const byDefault = goes(auto());
  assert.deepEqual(byDefault.map((j) => j.key), now.map((j) => j.key), 'the same set as with a floor of 0');
});

test('the range check: a floor outside 0 to 100 is refused, and a floor changes the rules hash so the consent is asked again', () => {
  for (const [v, ok] of [[0, true], [80, true], [100, true], [-1, false], [101, false]]) {
    const bad = profileLib.validateProfile({ unattended: { hosts: ['*'], minScore: v } });
    assert.equal(bad.some((m) => /minScore/.test(m)), !ok, String(v));
  }
  const base = { applyMode: 'auto_no_new', places: ['Berlin'], unattended: { hosts: ['*'] } };
  const st = store.emptyState();
  ap.recordConsent(st, base, NOW);
  assert.equal(ap.consentStatus(st, base, ov.loadOverlay()).ok, true);
  const asked = { ...base, unattended: { ...base.unattended, minScore: 80 } };
  assert.equal(ap.consentStatus(st, asked, ov.loadOverlay()).ok, true, 'a floor the person names keeps the yes');
});

test('upkeep removes a saved minScore of 0, says so once', async () => {
  const profile = { eeoText: 'x', applyMode: 'auto_no_new', places: ['Berlin'], unattended: { hosts: ['*'], minScore: 0 } };
  const { writeJsonAtomic } = await import(`${S}paths.mjs`);
  const file = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
  writeJsonAtomic(file, profile);
  store.updateState((s) => { Object.assign(s, store.emptyState()); ap.recordConsent(s, profile, NOW); });
  assert.equal(ap.consentStatus(store.loadState(), profile, ov.loadOverlay()).ok, true);
  up.upkeep({ save: false });
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.unattended.minScore, undefined);
  assert.equal(store.loadState().upkeepSaid.filter((l) => /no longer wait for your yes/.test(l)).length, 1);
  up.upkeep({ save: false });
  assert.equal(store.loadState().upkeepSaid.filter((l) => /no longer wait for your yes/.test(l)).length, 1, 'said one time');
  assert.match(store.loadState().upkeepSaid.join(' '), /Jobs with a doubt are now set aside and counted in your report, and no longer wait for your yes\. Say 'ask me about them too'/);
  // a person in an attended mode has the 0 removed and hears nothing
  writeJsonAtomic(file, { ...profile, applyMode: 'attended' });
  store.updateState((s) => { s.upkeepSaid = []; });
  up.upkeep({ save: false });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).unattended.minScore, undefined);
  assert.deepEqual(store.loadState().upkeepSaid, [], 'attended: no line');
});

test('a kept possible job takes a place in the period, a possible job under the floor does not, and the gate still sends the kept one only by its own rules', async () => {
  const { periodSetOf } = await import(`${S}work.mjs`);
  const kept = job(1, 75, { kept: true, mark: 'possible', employerPosting: null });
  const plain = job(2, 75, { mark: 'possible', employerPosting: null });
  const possible = job(3, 79, { mark: 'possible', employerPosting: null });
  const s = stateOf([kept, plain, possible]);
  const inPeriod = periodSetOf(s, auto(), five, NOW);
  assert.deepEqual([kept, plain, possible].map((j) => inPeriod(j)), [true, false, false]);
  assert.equal(ap.underFloor(possible, auto()), true, 'a possible job has the same floor');
  assert.equal(ap.unattendedRuleFailure({ ...kept, placeFit: 'yes', ats: 'greenhouse' }, auto(), five, NOW), null, 'a kept job is their own choice');
});

test('the sending rule is the fit mark: a fit job goes at 76 and at 60, a possible job at 85 does not, and the other conditions of the guard hold', () => {
  const p = auto();
  const base = { placeFit: 'yes', ats: 'greenhouse' };
  const gate = (j) => ap.unattendedRuleFailure({ ...base, ...j }, p, five, NOW);
  assert.equal(gate(job(1, 76)), null);
  assert.equal(gate(job(2, 60)), null);
  assert.equal(gate(job(3, 85, { mark: 'possible' })), 'score_below_rule');
  assert.equal(ap.unattendedRuleFailure({ ...base, ...job(3, 85, { mark: 'possible' }) }, auto({ minScore: 0 }), five, NOW), 'possible_job');
  assert.equal(gate(job(4, 85, { holdWarnings: ['layoff'] })), 'warning_blocks_unattended');
  assert.equal(gate(job(5, 85, { placeFit: 'unsure' })), 'place_not_in_rules');
});

test('minScore 85 holds a fit job at 80 and sends one at 86', () => {
  const p = auto({ minScore: 85 });
  const base = { placeFit: 'yes', ats: 'greenhouse' };
  assert.equal(ap.unattendedRuleFailure({ ...base, ...job(1, 80) }, p, five, NOW), 'score_below_rule');
  assert.equal(ap.unattendedRuleFailure({ ...base, ...job(2, 86) }, p, five, NOW), null);
});

test('the yes of a released state stays valid, and one note says the score bar is gone: once, for an auto mode only, and never on a fresh install', async () => {
  const { writeJsonAtomic } = await import(`${S}paths.mjs`);
  const notes = await import(`${S}notes.mjs`);
  const sf = store.stateFile();
  const pf = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
  const saveReleased = (profile) => {
    writeJsonAtomic(pf, profile);
    const st = store.emptyState();
    ap.recordConsent(st, profile, NOW);
    Object.assign(st.consent.unattended, { rulesHash: 'saved by an older version', limits: { periodMax: 5, catchUp: 20, fillOnly: ['*'] } }); // a record of an older version carries a hash and limits
    st.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date(NOW).toISOString() };
    delete st.fitMarkNoted; // saved before the note existed
    writeJsonAtomic(sf, st);
  };
  const autoProfile = { eeoText: 'x', applyMode: 'auto_no_new', places: ['Berlin'], unattended: { hosts: ['*'] } };
  saveReleased(autoProfile);
  up.upkeep({ save: false });
  const st = store.loadState();
  assert.equal(ap.consentStatus(st, autoProfile, ov.loadOverlay()).ok, true, 'no consent question is due');
  assert.ok(st.consent.dryRun.confirmedAt, 'the test form is kept too');
  assert.match(notes.notesText(st), new RegExp(`no longer needs a score of 90 or more\\. Every job marked fit \\(a score of ${graph().judge.fit} or more\\) now goes out by itself\\. To get fewer, tell me a score of your own`));
  // after `notes seen` and another upkeep it does not come back
  store.updateState((x) => { x.notesSeen = notes.LATEST_NOTE; delete x.upkeepSaid; });
  up.upkeep({ save: false });
  assert.equal(notes.notesText(store.loadState()), null, 'said once');
  // an attended mode hears nothing, and a fresh install hears nothing
  saveReleased({ ...autoProfile, applyMode: 'attended' });
  up.upkeep({ save: false });
  assert.equal(notes.notesText(store.loadState()), null, 'attended: no note');
  assert.equal(store.loadState().fitMarkNoted, true);
  fs.rmSync(sf, { force: true });
  writeJsonAtomic(pf, autoProfile);
  up.upkeep({ save: false });
  assert.equal(notes.notesText(store.loadState()), null, 'fresh install: no note');
});
