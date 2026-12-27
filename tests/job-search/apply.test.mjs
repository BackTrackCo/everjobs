import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, tmpHome, handOut } from './helpers/env.mjs';
tmpHome();
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const wants = await import('../../skills/everjobs-start/scripts/lib/wants.mjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');
const empty = () => ({ rules: [], lessons: [] });

// What the person said for sending automatically; the places are the search's.
const U = { excludeLevels: ['intern', 'junior'], minScore: 70, hosts: ['greenhouse', 'lever'] };
const guarded = () => ({ rules: [{ id: 'g', effect: 'exclude_company', value: 'Evilcorp' }], lessons: [] });

// Sending automatically is the only mode with unattended submits; the attended checks never read it.
const profile = () => ({ eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'auto_no_new', places: ['Berlin'], unattended: { ...U }, referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } });
const ready = (over = {}) => mkJob({ status: 'apply_ready', fit: 92, mark: 'fit', salary: '110000-130000 EUR', placeFit: 'yes', wantsFor: wants.wantsVersion(profile()), sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields: [] }, verifiedAt: new Date(NOW - 3600000).toISOString(), ...over });
const stateWith = (...jobs) => { const s = store.emptyState(); for (const j of jobs) s.jobs[j.key] = j; return s; };
const run = (state, o = {}) => ap.applyNext({ state, profile: profile(), overlay: empty(), mode: 'attended', now: NOW, batchOpen: true, ...o });

test('attended: no recorded yes means no hand-out', () => {
  const j = ready();
  const r = run(stateWith(j));
  assert.equal(r.handout, null);
  assert.deepEqual(r.queue, [{ key: j.key, reason: 'no_recorded_yes' }]);
});

test('attended: a yes names this job and this sheet; a changed sheet needs a new yes', () => {
  const j = ready();
  const s = stateWith(j);
  s.approvals[j.key] = { sheetHash: 'sh1' };
  const r = run(s);
  assert.equal(r.handout.key, j.key);
  assert.equal(r.handout.submit, true);
  j.sheet.hash = 'sh2';
  assert.equal(run(s).queue[0].reason, 'sheet_changed_needs_new_yes');
});

test('both modes: each common check holds the job', () => {
  const cases = [
    ['platform_url', { employerPosting: { url: 'https://www.linkedin.com/jobs/view/1', system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed' } }],
    ['host_not_allowed', { employerPosting: { url: 'http://jobs.acme.test/1', system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed' } }],
    ['no_apply_link', { employerPosting: null }],
    ['sheet_not_checked', { sheet: { hash: 'sh1', passed: false } }],
    ['sheet_not_checked', { sheet: null }],
    ['eeo_missing', { sheet: { hash: 'sh1', passed: true, eeoMissing: true } }],
    ['parked', { parked: { key: 'k', reasons: ['captcha'] } }],
  ];
  for (const [reason, over] of cases) {
    const j = ready(over);
    const s = stateWith(j);
    s.approvals[j.key] = { sheetHash: 'sh1' };
    assert.equal(run(s).queue[0].reason, reason, reason);
  }
  const j = ready();
  const s = stateWith(j);
  s.approvals[j.key] = { sheetHash: 'sh1' };
  assert.equal(ap.jobFailure({ job: { ...j, sheet: { ...j.sheet, eeoMissing: true } }, state: s, profile: profile(), overlay: empty(), mode: 'attended', now: NOW }), 'eeo_missing');
});

test('both modes: no second application to the same company and title within 90 days', () => {
  const prior = ready({ status: 'submitted' });
  const j = ready({ key: 'https://boards.greenhouse.io/acme/jobs/2' });
  const s = stateWith(j);
  s.approvals[j.key] = { sheetHash: 'sh1' };
  s.applications.push({ key: prior.key, companyKey: store.companyTitleKey(prior), at: new Date(NOW - 89 * 864e5).toISOString() });
  assert.equal(run(s).queue[0].reason, 'applied_to_company_title_within_90_days');
  s.applications[0].at = new Date(NOW - 91 * 864e5).toISOString();
  assert.ok(run(s).handout);
});

test('both modes: a job is handed out only in an open batch', () => {
  const j = ready();
  const s = stateWith(j);
  s.approvals[j.key] = { sheetHash: 'sh1' };
  assert.equal(run(s, { batchOpen: false }).refused, 'no_batch');
  assert.equal(run(s, { batchOpen: undefined }).refused, 'no_batch');
  assert.ok(run(s).handout);
});

test('a browser result with no Chrome tools holds the job: not handed out again, not applied', () => {
  const j = ready({ noChromeTools: true });
  const s = stateWith(j);
  s.approvals[j.key] = { sheetHash: 'sh1' };
  assert.deepEqual(run(s).queue, [{ key: j.key, reason: 'no_chrome_tools' }]);
  assert.equal(s.applications.length, 0);
});

// ---- unattended -------------------------------------------------------
const consented = (extra = {}) => {
  const p = profile();
  const s = stateWith();
  ap.recordConsent(s, p, NOW);
  s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date(NOW).toISOString() };
  Object.assign(s, extra);
  return s;
};

test('unattended: a table of rule cases, each to apply or to the attended queue', () => {
  const cases = [
    ['applies', {}, null],
    ['host not in the person\'s list', { ats: 'ashby' }, 'host_not_in_rules'],
    ['a title with no role word: the review judged it, code never reads the title', { title: 'Member of Technical Staff' }, null],
    ['placeFit no', { city: 'Paris, TX', placeFit: 'no' }, 'place_not_in_rules'],
    ['placeFit unsure (fail closed)', { city: 'Cambridge, MA', placeFit: 'unsure' }, 'place_not_in_rules'],
    ['placeFit missing (fail closed)', { city: 'Berlin', placeFit: undefined }, 'place_not_in_rules'],
    ['remote job, remote not said', { city: '', remote: true, placeFit: undefined }, 'place_not_in_rules'],
    ['remote job with a no, remote allowed', { city: '', remote: true, placeFit: 'no' }, 'place_not_in_rules'],
    ['level', { title: 'Junior Engineer' }, 'level_excluded'],
    ['pay is the review\'s call: code never compares it', { salary: '60000-80000 EUR' }, null],
    ['a company that only resembles an excluded one waits for the person', { company: 'Evilcorp Holdings Group' }, 'guard_near_match'],
    ['score below the person\'s own floor', { fit: 69 }, 'score_below_rule'],
    ['no score', { fit: undefined }, 'score_below_rule'],
    ['a fit job above the floor goes at any score', { fit: 76 }, null],
    ['a possible job never goes, whatever its score', { mark: 'possible', fit: 99 }, 'possible_job'],
    ['no mark fails closed', { mark: undefined }, 'no_fit_mark'],
    ['a job the person kept is theirs: place, mark and score do not hold it', { kept: true, placeFit: 'no', mark: 'possible', fit: 10 }, null],
    ['a kept job with a warning review held', { kept: true, holdWarnings: ['stealth company'] }, 'warning_blocks_unattended'],
    ['a kept job on a host not in the person\'s list', { kept: true, ats: 'ashby' }, 'host_not_in_rules'],
    ['a warning review held', { warnings: ['layoffs announced'], holdWarnings: ['layoffs announced'] }, 'warning_blocks_unattended'],
    ['a warning review did not hold', { warnings: ['layoffs announced'] }, null],
    ['a suspected injection', { warnings: ['injection_suspected'] }, 'warning_blocks_unattended'],
  ];
  for (const [name, over, expected] of cases) {
    const j = ready(over);
    assert.equal(ap.unattendedRuleFailure(j, profile(), guarded()), expected, name);
  }
  // the person's own settings check nothing when they are not set: any hiring system, any level
  const unset = { ...profile(), unattended: { minScore: 70 } };
  for (const over of [{ ats: 'ashby' }, { title: 'Junior Engineer' }]) assert.equal(ap.unattendedRuleFailure(ready(over), unset, empty()), null, JSON.stringify(over));
  assert.equal(ap.unattendedRuleFailure(ready({ ats: 'ashby' }), { ...unset, unattended: { hosts: ['*'] } }, empty()), null, '"*" is any hiring system');
});

test('unattended place verdicts: a remote job needs a yes, and a verdict judged against other places is stale', () => {
  // (a) a "Remote - US only" job the review judged no for a person in Canada: allowing remote work never skips the verdict
  const usOnly = ready({ city: '', region: '', remote: true, placeFit: 'no' });
  assert.equal(ap.unattendedRuleFailure(usOnly, { places: ['Toronto'], search: { remote: true }, unattended: U }, empty()), 'place_not_in_rules');
  // (b) a yes judged for Berlin, then the person moves to New York: the verdict names the wants it judged, so it waits for a new review
  const sf = ready({ city: 'San Francisco' });
  const moved = { ...profile(), places: ['New York'] };
  assert.notEqual(wants.wantsVersion(moved), sf.wantsFor);
  const s = consented();
  s.jobs[sf.key] = sf;
  assert.equal(run(s, { mode: 'unattended' }).handout.key, sf.key, 'the same wants: handed out');
  assert.equal(ap.jobFailure({ job: sf, state: s, profile: moved, overlay: empty(), mode: 'unattended', now: NOW }), 'review_due');
  // the review is handed the person's places to judge against
  const st = stateWith(mkJob({ status: 'new' }));
  const item = work.buildWorkList(st, empty(), NOW, { places: ['New York'], unattended: { ...U } }, { groups: true }).items.find((i) => i.reason === 'new_job');
  assert.deepEqual(item.places, ['New York']);
});

test('an excluded company is refused before the unattended rules, in both modes and also for a job the person kept', () => {
  const o = { rules: [{ id: 'r1', effect: 'exclude_company', value: 'Globex' }], lessons: [] };
  for (const [name, p, over, overlay] of [['rule', profile(), { company: 'Globex' }, o], ['kept job', profile(), { company: 'Globex', kept: true }, o]]) {
    for (const mode of ['attended', 'unattended']) assert.equal(ap.jobFailure({ job: ready(over), state: stateWith(), profile: p, overlay, mode, now: NOW }), 'company_excluded', `${name}, ${mode}`);
  }
});

test('unattended: rules and lessons from the person and the skill', () => {
  const o = { rules: [{ id: 'r1', effect: 'exclude_company', value: 'Globex' }], lessons: [{ effect: 'company_attended', subject: 'Hooli', expires: new Date(NOW + 864e5).toISOString() }] };
  assert.equal(ap.unattendedRuleFailure(ready({ company: 'Hooli' }), profile(), o, NOW), 'lesson_company_attended');
});

test('unattended: no submit without a recorded consent', () => {
  const j = ready();
  const s = stateWith(j);
  assert.equal(run(s, { mode: 'unattended' }).refused, 'no_consent');
});

test('unattended: the dry run never hands out a submit, and submit needs the confirmed dry run', () => {
  const j = ready();
  const s = consented();
  s.jobs[j.key] = j;
  s.consent.dryRun = { records: [], confirmedAt: null };
  const dry = run(s, { mode: 'unattended' });
  assert.equal(dry.handout.dryRun, true);
  assert.equal(dry.handout.submit, false);
  assert.throws(() => ap.confirmDryRun(s), /no records/);
  ap.recordDryRun(s, { key: j.key, fields: {} });
  ap.confirmDryRun(s, NOW);
  const live = run(s, { mode: 'unattended' });
  assert.equal(live.handout.dryRun, false);
  assert.equal(live.handout.submit, true);
});

test('only an explicit hiring system limit restricts the form site, including at the last submit check', async () => {
  const { maySubmit } = await import('../../skills/everjobs-start/scripts/lib/approval.mjs');
  const job = ready({ ats: null, employerPosting: { url: 'https://jobs.eu.lever.co/acme/7', source: 'browser' } });
  const s = consented();
  s.jobs[job.key] = job;
  const h = run(s, { mode: 'unattended' }).handout;
  assert.equal(h?.submit, true);
  handOut(s, job.key, { mode: 'unattended' });
  const may = (hosts) => maySubmit(s, { ...profile(), unattended: { hosts } }, empty(), job.key, h.sheetHash, true, { now: NOW, mode: 'unattended', filled: { step: job.inFlight.step } }).why;
  assert.equal(may(['lever']), 'no_read_back', 'only the filled form is still to check');
  assert.equal(may(['greenhouse']), 'host_not_in_rules');
  const other = ready({ employerPosting: { url: 'https://jobs.lever.co.example.test/acme/7', source: 'lookup' } });
  assert.equal(ap.unattendedRuleFailure(other, profile(), empty()), 'host_not_in_rules');
  for (const hosts of [undefined, [], ['*']]) {
    assert.equal(ap.unattendedRuleFailure(other, { unattended: { hosts } }, empty()), null);
  }
});

test('unattended: the last submit check says no when a board refresh after the handout cleared the place verdict', async () => {
  const approval = await import('../../skills/everjobs-start/scripts/lib/approval.mjs');
  const j = ready();
  const s = consented();
  s.jobs[j.key] = j;
  const h = run(s, { mode: 'unattended' }).handout;
  assert.equal(h.submit, true);
  handOut(s, j.key, { mode: 'unattended' });
  const may = () => approval.maySubmit(s, profile(), empty(), j.key, h.sheetHash, true, { now: NOW, mode: 'unattended', filled: { step: j.inFlight.step } }).why;
  assert.equal(may(), 'no_read_back', 'only the filled form is still to check');
  // the refresh found a changed posting (dedupe.mjs deletes the verdict), so the job waits for a new review or the person's yes
  delete j.placeFit;
  assert.equal(may(), 'place_not_in_rules');
});

test('consent needs a place in the search, and no EEO text or rules of its own; no rule or lesson can record it', () => {
  const s = stateWith();
  assert.throws(() => ap.recordConsent(s, { eeoText: 'Decline every voluntary demographic question (test placeholder).', unattended: U }), /no place/);
  assert.equal(s.consent.unattended, null);
  assert.deepEqual(ap.unattendedProblems({ places: ['Berlin'] }), [], 'the unattended consent needs no EEO text and no unattended rules');
  for (const effect of ['unattended_consent', 'consent']) assert.throws(() => ov.addRule({ effect, value: true, words: 'yes do it' }), /vocabulary/);
  assert.throws(() => ov.addLesson({ effect: 'unattended_consent', subject: 'x' }), /tighten-only/);
});

test('a changed posting clears its placeFit verdict so unattended apply fails closed', async () => {
  const { mergeJobs } = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
  const { webPlan } = await import('../../skills/everjobs-start/scripts/lib/websearch.mjs');
  const j = ready({ city: 'Berlin' });
  const s = stateWith(j);
  mergeJobs(s, [{ ...j, city: 'Paris, TX' }], new Date(NOW).toISOString());
  assert.equal(s.jobs[j.key].placeFit, undefined);
  assert.equal(ap.unattendedRuleFailure(s.jobs[j.key], profile(), empty(), NOW), 'place_not_in_rules');
  assert.match(webPlan({ search: { role: 'Software Engineer', place: 'Berlin', remote: false } }, 0, null, NOW).returns, /"status":"fulfilled"/);
});
