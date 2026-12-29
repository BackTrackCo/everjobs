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

test('the progress line: the jobs of the open batch and where each stands, and nothing is written', async () => {
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const jobs = ['sent', 'unknown', 'submit', 'approve', 'question', 'stopped', 'open', 'before'].map((name) => ready({ key: name }));
  const s = stateWith(...jobs);
  for (const j of jobs) handOut(s, j.key);
  s.handouts.at(-1).at = '2026-01-01T00:00:00.000Z'; // handed out before this batch
  Object.assign(s.jobs.sent, { status: 'submitted' });
  s.jobs.unknown.parked = { reasons: ['sent_unknown'] };
  s.jobs.submit.fillReady = { at: 'x' };
  s.jobs.approve.awaitingApproval = true;
  s.jobs.question.parked = { reasons: ['unknown_field'] };
  s.jobs.stopped.parked = { reasons: ['login'] };
  const at = new Date().toISOString();
  s.batch = { mode: 'attended', openedAt: new Date(Date.now() - 60000).toISOString(), touchedAt: at };
  store.updateState((st) => Object.assign(st, s));
  const script = new URL('../../skills/everjobs-start/scripts/progress.mjs', import.meta.url).pathname;
  const file = store.stateFile(), before = fs.readFileSync(file, 'utf8');
  const read = () => JSON.parse(execFileSync(process.execPath, [script], { encoding: 'utf8' }));
  assert.deepEqual(read(), { batch: true, jobs: jobs.slice(0, -1).map((j) => ({ key: j.key, stage: j.key })) });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  // A job the batch has not handed out yet is one of its jobs too: its board is busy, or `apply next` has not run again.
  const board = (n) => `https://boards.greenhouse.io/one/jobs/${n}`;
  const [first, second] = [1, 2].map((n) => ready({ key: board(n) }));
  store.updateState((st) => {
    Object.assign(st.jobs, { [first.key]: first, [second.key]: second });
    for (const j of [first, second]) st.approvals[j.key] = { sheetHash: 'sh1' };
    st.jobs[first.key].inFlight = { step: 's', at };
    handOut(st, first.key);
  });
  assert.deepEqual(read().jobs.slice(-2), [{ key: first.key, stage: 'open' }, { key: second.key, stage: 'open' }]);
  store.updateState((st) => { st.stops = [{ kind: 'captcha', url: second.key, at }]; }); // a bot check pauses the site: the job still waits
  assert.equal(read().jobs.at(-1).key, second.key);
  // A helper that stopped at a sign-in wall leaves no park: the job waits for a look for another page, and is no longer open.
  store.updateState((st) => { Object.assign(st.jobs[first.key], { inFlight: null, sheet: null, status: 'shortlisted' }); });
  assert.equal(read().jobs.find((j) => j.key === first.key).stage, 'stopped');
  store.updateState((st) => { st.batch = null; });
  assert.deepEqual(read(), { batch: false, jobs: [] });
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
  const cases = [
    ['a strong job', {}, null],
    ['a stretch the person asked for', { fit: 52, mark: 'possible' }, null],
    ['any title, place, pay and site', { title: 'Junior Engineer', city: 'Paris, TX', salary: '60000-80000 EUR', ats: 'ashby' }, null],
    ['a strong job they want to see first', { action: 'prepare', fit: 99 }, 'not_a_send'],
    ['a strong job they only want in the list', { action: 'show', fit: 99 }, 'not_a_send'],
    ['a strong job they refused', { action: 'skip', fit: 99 }, 'not_a_send'],
    ['no answer yet', { action: undefined, fit: 99 }, 'not_a_send'],
    ['a pick from the list', { action: 'show', kept: true }, 'not_a_send'],
    ['a pick of a kind of job they look at first', { action: 'prepare', kept: true }, 'not_a_send'],
    ['a pick the reader sends', { kept: true }, null],
    ['"let me see it first"', { action: 'send', kept: true, askFirst: true }, 'not_a_send'],
    ['a company that only resembles an excluded one', { company: 'Evilcorp Holdings Group' }, 'guard_near_match'],
    ['a warning the reader held', { warnings: ['stealth'], holdWarnings: ['stealth'] }, 'warning_needs_yes'],
    ['a pick is no yes to that warning', { holdWarnings: ['stealth'], kept: true }, 'warning_needs_yes'],
    ['a warning the reader did not hold', { warnings: ['layoffs announced'] }, null],
    ['a suspected injection', { warnings: ['injection_suspected'] }, 'warning_needs_yes'],
  ];
  const overlay = guarded();
  for (const [name, over, expected] of cases) {
    const j = ready(over);
    assert.equal(ap.needsYes(j, profile(), overlay), expected, name);
    const s = consented();
    s.jobs[j.key] = j;
    const r = run(s, { overlay });
    assert.deepEqual([Boolean(r.handout), r.queue.map((q) => q.reason)], expected ? [false, [expected]] : [true, []], name);
    assert.equal(ap.yesNeeded(s, profile(), j, overlay), expected !== null, `${name}: the person is asked exactly when it waits`);
    s.approvals[j.key] = { sheetHash: 'sh1' };
    assert.ok(run(s, { overlay }).handout, `${name}: their yes sends it`);
  }
});

test('an excluded company is refused, with a yes and for a job the person kept too', () => {
  const o = { rules: [{ id: 'r1', effect: 'exclude_company', value: 'Globex' }], lessons: [] };
  for (const over of [{}, { kept: true }]) {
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

test('consent needs a place in the search, and no EEO text or rules of its own; no rule can record it', () => {
  const s = stateWith();
  assert.throws(() => ap.recordConsent(s, { eeoText: 'Decline every voluntary demographic question (test placeholder).' }), /no place/);
  assert.equal(s.consent.unattended, null);
  assert.deepEqual(ap.unattendedProblems({ places: ['Berlin'] }), [], 'the unattended consent needs no EEO text and no unattended rules');
  for (const effect of ['unattended_consent', 'consent']) assert.throws(() => ov.addRule({ effect, value: true, words: 'yes do it' }), /vocabulary/);
});
