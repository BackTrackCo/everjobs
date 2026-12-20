import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const { graph } = await import('../../skills/everjobs-start/scripts/lib/graph.mjs');
const wants = await import('../../skills/everjobs-start/scripts/lib/wants.mjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');
const GUARD = { ok: true };
const DS_OFF = { enabled: false };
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

test('a pay line keeps its currency code next to the amount, so the review reads it', async () => {
  const { payOf } = await import('../../skills/everjobs-start/scripts/lib/boards.mjs');
  // Affirm's Canadian posting (audited 2026-12-05): the code comes before the sign
  assert.equal(payOf('In addition, the employees may be eligible for equity rewards. CAN base pay range per year: CAD $181,000 - $241,000 Location - Remote Canada'), 'CAD $181,000 - $241,000');
  assert.deepEqual(['The base salary range is MXN $500,000 - $600,000.', 'The base salary range is HK$500,000 - HK$600,000.'].map(payOf), ['MXN $500,000 - $600,000', 'HK$500,000 - HK$600,000']);
  // Greenhouse takes any ISO code in its pay box, and the stored pay keeps it
  const { normalizeGreenhouse } = await import('../../skills/everjobs-start/scripts/lib/boards.mjs');
  const box = normalizeGreenhouse({ jobs: [{ id: 1, title: 'Engineer', content: '<p>Build things.</p>', location: { name: 'Berlin' }, pay_input_ranges: [{ title: 'Annual Salary:', min_cents: 30000000, max_cents: 40000000, currency_type: 'AED' }] }] }, { token: 'acme', name: 'Acme' })[0].salary;
  assert.match(box, /AED/);
});

test('a posting keeps all of its pay ranges, each with its own currency, for the review', async () => {
  const { payOf, normalizeAshby } = await import('../../skills/everjobs-start/scripts/lib/boards.mjs');
  // Ashby's Senior Product Manager (saved 2026-12-05): the US tier's bare "$" is not Canadian because the other tier says "CA$"
  const tier = (title, tierSummary) => ({ title, tierSummary });
  const compensation = { scrapeableCompensationSalarySummary: '$190K - $230K', compensationTierSummary: '$190K – $230K • Offers Equity • Multiple Ranges', compensationTiers: [tier('US Remote', '$190K – $230K • Offers Equity'), tier('Canada Remote', 'CA$160K – CA$200K • Offers Equity')] };
  const [ashby] = normalizeAshby({ jobs: [{ id: '9599c771-a837-462f-8e03-39d18be54a51', title: 'Senior Product Manager', location: 'Remote - US', isListed: true, descriptionPlain: 'x', compensation }] }, { token: 'Ashby', name: 'Ashby' });
  assert.match(ashby.salary, /US Remote: \$190K.*Canada Remote: CA\$160K/);
  // Granum's Sales Development Representative (Greenhouse, saved 2026-12-05): a pay for Canada, then one for the US
  const granum = payOf('Compensation: Canada-based candidates: Base $55,000 CAD + $20,000 CAD on target commission (commissions are uncapped) US-based candidates: Base $50,000 USD + $30,000 USD on target commission (commissions are uncapped) #LI-Remote');
  assert.match(granum, /\$55,000 CAD.*\$50,000 USD/);
  // Brex's GTM Systems Lead (Greenhouse, saved 2026-12-05): the "CA" of "CA$" stays with the amount
  const brex = payOf('Compensation The expected salary range for this role is CA$136,800 - CA$171,000. However, the starting base pay will depend on a number of factors including the candidate’s location, skills, experience, market demands, and internal pay parity.');
  assert.equal(brex, 'CA$136,800 - CA$171,000');
  // the other ranges are kept only from the pay line: a life insurance sum far below in the benefits is not pay
  assert.equal(payOf(`The estimated total compensation for this role is $115,500. ${'Benefits text. '.repeat(30)}Life insurance of 2x your salary (up to $525k).`), '$115,500');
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
  const o = { rules: [{ id: 'r1', effect: 'exclude_company', value: 'Globex' }], lessons: [{ effect: 'host_attended', subject: 'lever', expires: new Date(NOW + 864e5).toISOString() }, { effect: 'company_attended', subject: 'Hooli', expires: new Date(NOW + 864e5).toISOString() }] };
  assert.equal(ap.unattendedRuleFailure(ready({ ats: 'lever' }), profile(), o, NOW), 'lesson_host_attended');
  assert.equal(ap.unattendedRuleFailure(ready({ company: 'Hooli' }), profile(), o, NOW), 'lesson_company_attended');
});

test('unattended: no submit without a recorded consent', () => {
  const j = ready();
  const s = stateWith(j);
  assert.equal(run(s, { mode: 'unattended' }).refused, 'no_consent');
});

test('unattended: whatever the person changes in their own settings or rules, sending goes on and the test form yes and the email yes stay', async () => {
  const em = await import('../../skills/everjobs-start/scripts/lib/email.mjs');
  const change = {
    'a higher floor': { profile: { ...profile(), unattended: { ...U, minScore: 85 } } },
    'a lower floor': { profile: { ...profile(), unattended: { ...U, minScore: 50 } } },
    'a host no longer skipped': { profile: { ...profile(), unattended: { ...U, hosts: ['greenhouse', 'lever', 'ashby'] } } },
    'a daily limit': { overlay: { rules: [{ id: 'p', effect: 'period_max', value: { catchUp: 20, perDay: 20 } }], lessons: [] } },
    'a company no longer skipped': { overlay: empty() },
    'a new rule': { overlay: { rules: [{ id: 'r', effect: 'exclude_company', value: 'x' }], lessons: [] } },
  };
  for (const [what, o] of Object.entries(change)) {
    const j = ready();
    const s = consented({ consent: { ...consented().consent, email: { at: new Date(NOW).toISOString() } } });
    s.jobs[j.key] = j;
    const r = run(s, { mode: 'unattended', ...o });
    assert.equal(r.refused, null, `${what}: sending goes on`);
    assert.equal(ap.consentStatus(s).ok && ap.dryRunDone(s) && em.emailConsentCurrent(s), true, `${what}: the three yes stay`);
  }
  // the person changing their own search needs no new yes: the verdict names the wants it judged, so the Berlin verdict is reviewed again
  const j = ready();
  const s = consented();
  s.jobs[j.key] = j;
  const moved = run(s, { mode: 'unattended', profile: { ...profile(), places: ['Munich'] } });
  assert.deepEqual([moved.refused, moved.queue], [null, [{ key: j.key, reason: 'review_due' }]]);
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
  job.inFlight = { at: new Date(NOW).toISOString(), host: h.host, mode: 'unattended', submit: true, sheetHash: h.sheetHash };
  const may = (hosts) => maySubmit(s, { ...profile(), unattended: { hosts } }, empty(), job.key, h.sheetHash, true, { now: NOW, mode: 'unattended' });
  assert.deepEqual(may(['lever']), { ok: true });
  assert.deepEqual(may(['greenhouse']), { ok: false, why: 'host_not_in_rules' });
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
  j.inFlight = { at: new Date(NOW).toISOString(), host: h.host, mode: 'unattended', submit: true, sheetHash: h.sheetHash };
  const may = () => approval.maySubmit(s, profile(), empty(), j.key, h.sheetHash, true, { now: NOW, mode: 'unattended' });
  assert.deepEqual(may(), { ok: true });
  // the refresh found a changed posting (dedupe.mjs deletes the verdict), so the job waits for a new review or the person's yes
  delete j.placeFit;
  assert.deepEqual(may(), { ok: false, why: 'place_not_in_rules' });
});

test('unattended: a job outside the rules goes to the attended queue with its reason', () => {
  const j = ready({ title: 'Junior Engineer' });
  const s = consented();
  s.jobs[j.key] = j;
  const r = run(s, { mode: 'unattended' });
  assert.equal(r.handout, null);
  assert.deepEqual(r.queue, [{ key: j.key, reason: 'level_excluded' }]);
});

test('unattended refuses to start without an open batch', () => {
  const s = consented();
  s.jobs.x = ready();
  assert.equal(run(s, { mode: 'unattended', batchOpen: false }).refused, 'no_batch');
});

test('consent needs a place in the search, and no EEO text or rules of its own; no rule or lesson can record it', () => {
  const s = stateWith();
  assert.throws(() => ap.recordConsent(s, { eeoText: 'Decline every voluntary demographic question (test placeholder).', unattended: U }), /no place/);
  assert.equal(s.consent.unattended, null);
  assert.deepEqual(ap.unattendedProblems({ places: ['Berlin'] }), [], 'the unattended consent needs no EEO text and no unattended rules');
  for (const effect of ['unattended_consent', 'consent']) assert.throws(() => ov.addRule({ effect, value: true, words: 'yes do it' }), /vocabulary/);
  assert.throws(() => ov.addLesson({ effect: 'unattended_consent', subject: 'x' }), /tighten-only/);
});

test('a person who works only remote records consent with no city; an empty place list without remote is still refused', () => {
  const remoteOnly = { places: [], search: { remote: true }, unattended: U };
  assert.deepEqual(ap.unattendedProblems(remoteOnly), []);
  const s = stateWith();
  assert.ok(ap.recordConsent(s, remoteOnly, NOW).at, 'consent recorded');
  for (const p of [{ places: [] }, { places: [], search: { remote: false } }]) {
    assert.throws(() => ap.recordConsent(stateWith(), { ...p, unattended: U }, NOW), /no place/);
  }
  // the review's verdict decides the place; one judged for other wants is stale and is reviewed again
  assert.notEqual(ap.unattendedRuleFailure(ready(), remoteOnly, empty(), NOW), 'place_not_in_rules');
  assert.notEqual(wants.wantsVersion(remoteOnly), ready().wantsFor, 'a verdict judged for another list does not count');
  assert.equal(ap.jobFailure({ job: ready(), state: stateWith(ready()), profile: remoteOnly, overlay: empty(), mode: 'unattended', now: NOW }), 'review_due');
});

test('hand-out order: a host with a "go last" lesson comes after the others', () => {
  const a = ready({ ats: 'lever' });
  const b = ready();
  const s = stateWith(a, b);
  for (const j of [a, b]) s.approvals[j.key] = { sheetHash: 'sh1' };
  const o = { rules: [], lessons: [{ effect: 'host_last', subject: 'lever', expires: new Date(NOW + 864e5).toISOString() }] };
  assert.equal(run(s, { overlay: o }).handout.key, b.key);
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

test('there is no score bar: a fit job at 76 goes by itself and a possible job at 85 does not', () => {
  const q = run({ ...stateWith(ready({ fit: 76 })), consent: consented().consent }, { mode: 'unattended' });
  assert.ok(q.handout, 'a fit job goes at 76');
  const p = run({ ...stateWith(ready({ mark: 'possible', fit: 85 })), consent: consented().consent }, { mode: 'unattended' });
  assert.equal(p.handout, null, 'not handed out with no person');
  assert.deepEqual(p.queue.map((x) => x.reason), ['possible_job']);
  const att = stateWith(ready({ mark: 'possible', fit: 85 }));
  att.approvals[Object.keys(att.jobs)[0]] = { sheetHash: 'sh1', at: new Date(NOW).toISOString() };
  assert.ok(run(att).handout, 'attended: the yes decides, not the score');
});


test('the rest of the sending guard is unchanged by the one judging pass: each other condition still decides as before', () => {
  const p = profile();
  const f = (over, prof = p) => ap.unattendedRuleFailure(ready(over), prof, empty(), NOW);
  assert.equal(f({}), null);
  assert.equal(f({ placeFit: 'unsure' }), 'place_not_in_rules');
  assert.equal(f({ holdWarnings: ['stealth company'] }), 'warning_blocks_unattended');
  assert.equal(f({ mark: 'possible', fit: 95 }), 'possible_job');
  assert.equal(f({ fit: 60 }), 'score_below_rule', 'under the person\'s own line');
  assert.equal(f({ title: 'Junior Engineer' }), 'level_excluded');
  assert.equal(f({ kept: true, placeFit: 'no', mark: 'possible', fit: 10 }), null, 'a job the person kept is theirs');
});

test('a handout names every host of its hiring system and carries the current sheet: label, value and parts, no tags', () => {
  const fields = [
    { label: 'Email', value: 'pat@example.test', tag: 'fact', required: true },
    { label: 'Start date', value: 'March 2027', tag: 'answer', required: false, parts: [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }] },
    { label: 'Resume', value: '<resume>', tag: 'upload', required: true },
  ];
  // A job stored before the links moved to job-boards.greenhouse.io keeps its old link: the redirect lands on a host in the list.
  const old = ready({ key: 'https://boards.greenhouse.io/acme/jobs/5', sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields } });
  const own = ready({ ats: null, key: 'https://careers.acme.test/jobs/6', employerPosting: { url: 'https://careers.acme.test/jobs/6', system: 'employer_site', token: null, jobId: null } });
  const s = stateWith(old, own);
  for (const j of [old, own]) s.approvals[j.key] = { sheetHash: 'sh1' };
  const byKey = Object.fromEntries(run(s, { all: true }).handouts.map((h) => [h.key, h]));
  assert.deepEqual(byKey[old.key].hosts, ['boards.greenhouse.io', 'job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io']);
  assert.deepEqual(byKey[own.key].hosts, ['careers.acme.test'], 'a page on no known hiring system keeps its own host');
  assert.deepEqual(byKey[old.key].fields, [
    { label: 'Email', value: 'pat@example.test' },
    { label: 'Start date', value: 'March 2027', parts: [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }] },
    { label: 'Resume', value: '<resume>' },
  ]);
  assert.deepEqual(byKey[own.key].fields, []);
});

test('the consent is the one yes of the switch: no later change of the person turns it off', () => {
  const s = store.emptyState();
  ap.recordConsent(s, profile(), NOW);
  for (const minScore of [0, 60, 75, 85]) assert.equal(ap.consentStatus(s, { ...profile(), unattended: { ...U, minScore } }).ok, true, `floor ${minScore}`);
  assert.deepEqual(ap.consentStatus({ consent: { unattended: null } }), { ok: false, reason: 'no_consent' });
});

test('a floor of the person never makes a job go out by itself that the lines call possible or skipped, and the guard reads the same as before the one pass', () => {
  const { fit: FIT, possible: POSSIBLE } = graph().judge;
  const HIGH = Math.min(100, FIT + 15);
  for (const [floor, number, goes] of [[0, POSSIBLE - 1, false], [0, 100, true], [FIT - 10, FIT - 5, false], [FIT - 10, FIT + 5, true], [HIGH, HIGH - 5, false], [HIGH, HIGH, true], [POSSIBLE, POSSIBLE - 1, false], [POSSIBLE, POSSIBLE + 1, false]]) {
    const p = { ...profile(), unattended: { ...U, minScore: floor } };
    const mark = store.markOf(number) || 'possible';
    const j = ready({ fit: number, mark });
    const fail = ap.unattendedRuleFailure(j, p, empty(), NOW);
    assert.equal(fail === null, goes, `floor ${floor}, number ${number}: ${fail}`);
    assert.equal(ap.unattendedNeedsYes(j, empty(), NOW), mark !== 'fit', `needs a yes: floor ${floor}, number ${number}`);
    assert.equal(ap.underFloor(j, p), number < floor, `under the floor: floor ${floor}, number ${number}`);
  }
});
