import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome, handOut } from './helpers/env.mjs';

const home = tmpHome();
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const wants = await import('../../skills/everjobs-start/scripts/lib/wants.mjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');
const empty = () => ({ rules: [], lessons: [] });
const guarded = () => ({ rules: [{ id: 'g', effect: 'exclude_company', value: 'Evilcorp' }], lessons: [] });
// Sending automatically: a job the reader answered `send` for goes with no yes.
const profile = () => ({ eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'auto_no_new', places: ['Berlin'], referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } });
const ready = (over = {}) => mkJob({ status: 'apply_ready', fit: 92, mark: 'fit', salary: '110000-130000 EUR', action: 'send', wantsFor: wants.wantsVersion(profile()), sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields: [] }, verifiedAt: new Date(NOW - 3600000).toISOString(), ...over });
const stateWith = (...jobs) => { const s = store.emptyState(); for (const j of jobs) s.jobs[j.key] = j; return s; };
const run = (state, o = {}) => ap.applyNext({ state, profile: profile(), overlay: empty(), now: NOW, batchOpen: true, ...o });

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
  assert.equal(run(s).queue[0].reason, 'no_recorded_yes');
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
  assert.equal(ap.jobFailure({ job: { ...j, sheet: { ...j.sheet, eeoMissing: true } }, state: s, profile: profile(), overlay: empty(), now: NOW }), 'eeo_missing');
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

test('the reader\'s answer decides what goes out with no yes: no score, mark, place, level or pay stops a send, and nothing but a send goes', () => {
  const now = wants.wantsVersion(profile());
  const cases = [
    ['a strong job', {}, null],
    ['a stretch the person asked for', { fit: 52, mark: 'possible' }, null],
    ['any title, place, pay and site', { title: 'Junior Engineer', city: 'Paris, TX', salary: '60000-80000 EUR', ats: 'ashby' }, null],
    ['a strong job they want to see first', { action: 'prepare', fit: 99 }, 'not_a_send'],
    ['a strong job they only want in the list', { action: 'show', fit: 99 }, 'not_a_send'],
    ['a strong job they refused', { action: 'skip', fit: 99 }, 'not_a_send'],
    ['no answer yet', { action: undefined, fit: 99 }, 'not_a_send'],
    ['a pick of a job in the list', { action: 'show', kept: true, saidFor: now }, null],
    ['a pick from before their words changed', { action: 'show', kept: true, saidFor: 'before' }, 'not_a_send'],
    ['a pick of a kind of job they look at first', { action: 'prepare', kept: true }, 'not_a_send'],
    ['"apply to this one"', { action: 'prepare', kept: true, keptFor: 'send', saidFor: now }, null],
    ['"prepare this one"', { action: 'send', kept: true, keptFor: 'prepare' }, 'not_a_send'],
    ['a company that only resembles an excluded one', { company: 'Evilcorp Holdings Group' }, 'guard_near_match'],
    ['a company with a lesson', { company: 'Hooli' }, 'lesson_company_attended'],
    ['a warning the reader held', { warnings: ['stealth'], holdWarnings: ['stealth'] }, 'warning_needs_yes'],
    ['a pick is no yes to that warning', { holdWarnings: ['stealth'], kept: true, keptFor: 'send' }, 'warning_needs_yes'],
    ['a warning the reader did not hold', { warnings: ['layoffs announced'] }, null],
    ['a suspected injection', { warnings: ['injection_suspected'] }, 'warning_needs_yes'],
  ];
  const overlay = { ...guarded(), lessons: [{ effect: 'company_attended', subject: 'Hooli', expires: '2099-01-01T00:00:00.000Z' }] };
  for (const [name, over, expected] of cases) {
    const j = ready(over);
    assert.equal(ap.needsYes(j, profile(), overlay, NOW), expected, name);
    const s = consented();
    s.jobs[j.key] = j;
    const r = run(s, { overlay });
    assert.deepEqual([Boolean(r.handout), r.queue.map((q) => q.reason)], expected ? [false, [expected]] : [true, []], name);
    assert.equal(ap.yesNeeded(s, profile(), j, overlay), expected !== null, `${name}: the person is asked exactly when it waits`);
    s.approvals[j.key] = { sheetHash: 'sh1' };
    j.saidFor = now;
    assert.ok(run(s, { overlay }).handout, `${name}: their yes sends it`);
  }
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

test('an answer given for other wants sends nothing: the job is read again first, and the reader gets the places as they are now', () => {
  const j = ready();
  const s = consented();
  s.jobs[j.key] = j;
  const moved = { ...profile(), places: ['New York'] };
  assert.equal(run(s).handout.key, j.key, 'the same wants: handed out');
  assert.deepEqual(run(s, { profile: moved }).queue, [{ key: j.key, reason: 'review_due' }]);
  assert.equal(ap.yesNeeded(s, moved, j, empty()), false, 'nothing is asked about an old answer');
  const item = work.buildWorkList(stateWith(mkJob({ status: 'new' })), empty(), NOW, { places: ['New York'] }, { groups: true }).items.find((i) => i.reason === 'new_job');
  assert.deepEqual(item.places, ['New York']);
});

test('an excluded company is refused, with a yes and for a job the person kept too', () => {
  const o = { rules: [{ id: 'r1', effect: 'exclude_company', value: 'Globex' }], lessons: [] };
  for (const over of [{}, { kept: true, keptFor: 'send' }]) {
    const j = ready({ company: 'Globex', ...over });
    const s = consented();
    s.jobs[j.key] = j;
    s.approvals[j.key] = { sheetHash: 'sh1' };
    assert.deepEqual(run(s, { overlay: o }).queue, [{ key: j.key, reason: 'company_excluded' }]);
  }
});

test('with no recorded consent, Send automatically sends only what the person said yes to', () => {
  const [a, b] = [ready(), ready({ key: 'https://boards.greenhouse.io/other/jobs/2', company: 'Other' })];
  const s = stateWith(a, b);
  s.approvals[b.key] = { sheetHash: 'sh1' };
  const r = run(s, { all: true });
  assert.deepEqual([r.handouts.map((h) => h.key), r.queue], [[b.key], [{ key: a.key, reason: 'no_recorded_yes' }]]);
  assert.equal(ap.yesNeeded(s, profile(), a, empty()), true);
});

test('whatever the person changes in their own settings or rules, sending goes on and the test form yes and the email yes stay', async () => {
  const em = await import('../../skills/everjobs-start/scripts/lib/email.mjs');
  const change = {
    'a lowest score for emails': { profile: { ...profile(), emailMinScore: 85 } },
    'a daily limit': { overlay: { rules: [{ id: 'p', effect: 'period_max', value: { catchUp: 20, perDay: 20 } }], lessons: [] } },
    'a company no longer skipped': { overlay: empty() },
    'a new rule': { overlay: { rules: [{ id: 'r', effect: 'exclude_company', value: 'x' }], lessons: [] } },
  };
  for (const [what, o] of Object.entries(change)) {
    const j = ready();
    const s = consented({ consent: { ...consented().consent, email: { at: new Date(NOW).toISOString() } } });
    s.jobs[j.key] = j;
    const r = run(s, { ...o });
    assert.equal(r.refused, null, `${what}: sending goes on`);
    assert.equal(ap.consentStatus(s).ok && ap.dryRunDone(s) && em.emailConsentCurrent(s), true, `${what}: the three yes stay`);
  }
  // the person changing their own search needs no new yes: the verdict names the wants it judged, so the Berlin verdict is reviewed again
  const j = ready();
  const s = consented();
  s.jobs[j.key] = j;
  const moved = run(s, { profile: { ...profile(), places: ['Munich'] } });
  assert.deepEqual([moved.refused, moved.queue], [null, [{ key: j.key, reason: 'review_due' }]]);
});

test('the test form is never handed out for a submit, one at a time, and what the person said yes to goes meanwhile', () => {
  const j = ready();
  const s = consented();
  s.jobs[j.key] = j;
  s.consent.dryRun = { records: [], confirmedAt: null };
  const dry = run(s);
  assert.equal(dry.handout.dryRun, true);
  assert.equal(dry.handout.submit, false);
  const more = ['b', 'c'].map((c, i) => ready({ key: `https://boards.greenhouse.io/${c}/jobs/${i}`, company: c }));
  const three = consented({ jobs: Object.fromEntries([j, ...more].map((x) => [x.key, x])), approvals: { [more[1].key]: { sheetHash: 'sh1' } } });
  three.consent.dryRun = { records: [], confirmedAt: null };
  const all = run(three, { all: true });
  assert.deepEqual([all.handouts.map((h) => [h.key, h.submit]), all.queue], [[[j.key, false], [more[1].key, true]], [{ key: more[0].key, reason: 'test_form_waits' }]]);
  assert.throws(() => ap.confirmDryRun(s), /no records/);
  ap.recordDryRun(s, { key: j.key, fields: {} });
  ap.confirmDryRun(s, NOW);
  const live = run(s);
  assert.equal(live.handout.dryRun, false);
  assert.equal(live.handout.submit, true);
});

test('the last submit check asks again: a posting that changed or a warning that came after the handout stops the send, the person in the chat or not', async () => {
  const { maySubmit } = await import('../../skills/everjobs-start/scripts/lib/approval.mjs');
  const j = ready();
  const s = consented();
  s.jobs[j.key] = j;
  const h = run(s).handout;
  assert.equal(h.submit, true);
  handOut(s, j.key);
  const may = () => maySubmit(s, profile(), empty(), j.key, h.sheetHash, true, { now: NOW, filled: { step: j.inFlight.step } }).why;
  assert.equal(may(), 'no_read_back', 'only the filled form is still to check');
  j.holdWarnings = ['asks for a fee'];
  assert.equal(may(), 'warning_needs_yes');
  j.holdWarnings = [];
  Object.assign(j, { reviewedHash: j.hash, reviewAgain: true });
  assert.equal(may(), 'review_due');
});

test('unattended refuses to start without an open batch', () => {
  const s = consented();
  s.jobs.x = ready();
  assert.equal(run(s, { batchOpen: false }).refused, 'no_batch');
});

test('consent needs a place in the search, and no EEO text or rules of its own; no rule or lesson can record it', () => {
  const s = stateWith();
  assert.throws(() => ap.recordConsent(s, { eeoText: 'Decline every voluntary demographic question (test placeholder).' }), /no place/);
  assert.equal(s.consent.unattended, null);
  assert.deepEqual(ap.unattendedProblems({ places: ['Berlin'] }), [], 'the unattended consent needs no EEO text and no unattended rules');
  for (const effect of ['unattended_consent', 'consent']) assert.throws(() => ov.addRule({ effect, value: true, words: 'yes do it' }), /vocabulary/);
  assert.throws(() => ov.addLesson({ effect: 'unattended_consent', subject: 'x' }), /tighten-only/);
});

test('a person who works only remote records consent with no city; an empty place list without remote is still refused', () => {
  const remoteOnly = { ...profile(), places: [], search: { remote: true } };
  assert.deepEqual(ap.unattendedProblems(remoteOnly), []);
  const s = stateWith();
  assert.ok(ap.recordConsent(s, remoteOnly, NOW).at, 'consent recorded');
  for (const p of [{ places: [] }, { places: [], search: { remote: false } }]) {
    assert.throws(() => ap.recordConsent(stateWith(), p, NOW), /no place/);
  }
  assert.deepEqual(run({ ...stateWith(ready()), consent: consented().consent }, { profile: remoteOnly }).queue.map((q) => q.reason), ['review_due'], 'an answer given for other places does not count');
});

test('a changed posting sends nothing until it is read again', async () => {
  const { mergeJobs } = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
  const j = ready({ city: 'Berlin' });
  j.reviewedHash = j.hash;
  const s = consented();
  s.jobs[j.key] = j;
  mergeJobs(s, [{ ...j, city: 'Paris, TX' }], new Date(NOW).toISOString());
  assert.deepEqual(run(s).queue, [{ key: j.key, reason: 'review_due' }]);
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
    { id: 'email', label: 'Email', value: 'pat@example.test' },
    { id: 'start date', label: 'Start date', value: 'March 2027', parts: [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }] },
    { id: 'resume', label: 'Resume', value: '<resume>' },
  ]);
  assert.deepEqual(byKey[own.key].fields, []);
});

test('the consent is the one yes of the switch: no later change of the person turns it off', () => {
  const s = store.emptyState();
  ap.recordConsent(s, profile(), NOW);
  assert.equal(ap.consentStatus(s).ok, true);
  assert.deepEqual(ap.consentStatus({ consent: { unattended: null } }), { ok: false, reason: 'no_consent' });
});
