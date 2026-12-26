import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, searched } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const sched = await import('../../skills/everjobs-start/scripts/lib/schedule.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const money = await import('../../skills/everjobs-start/scripts/lib/money.mjs');
const q = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
const modes = await import('../../skills/everjobs-start/scripts/lib/modes.mjs');

const NOW = Date.parse('2026-11-23T12:00:00');
const empty = { rules: [], lessons: [] };
const rule = (value) => ({ rules: [{ id: 'r', effect: 'period_max', value, words: 'x', date: '2026-11-23' }], lessons: [] });
const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, places: ['Berlin'], unattended: { minScore: 70 }, search: { role: 'engineer' } };

// ---- the start questions: four in one call after the resume ------------------
test('the start: the resume is a plain question, then one call with four questions and a /rc reminder', () => {
  assert.equal(q.START_RESUME_QUESTION, undefined, 'the leftover path question is gone');
  const p = q.startQuestions();
  assert.equal(p.questions.length, 4);
  assert.deepEqual(p.questions.map((x) => x.header), ['Apply mode', 'Search', 'Positions', 'Where']);
  assert.match(p.reminder, /\/rc/);
  assert.doesNotMatch(JSON.stringify(p), /remote-control|Remote Control/);
  assert.deepEqual(q.validateAsk(p), []);
  for (const x of p.questions) assert.match(x.options[0].label, x.header === 'Positions' ? /^5 each round$/ : /\(Recommended\)$/);
  assert.doesNotMatch(JSON.stringify(p), /\bOther\b/, 'no question text names the free-text option');
  assert.deepEqual(p.questions[1].options.map((o) => o.label), ['Every day (Recommended)', 'Every few hours', 'Twice a day', 'Once a week']);
  assert.deepEqual(p.questions[2].options.map((o) => o.label), ['5 each round', '40 now, 10 each round', '80 now, 20 each round', 'As many as possible']);
  const ways = p.questions[0].options.map((o) => o.label.replace(/ \(Recommended\)$/, ''));
  assert.deepEqual([...ways].sort(), Object.values(modes.MODES).map((m) => m.name).sort(), 'one option for each way to apply');
  assert.equal(ways[0], modes.MODES.attended.name, 'the default way is the recommended one');
  assert.match(p.questions[1].options[0].description, /your session plans it and short helper runs do it, which uses some Claude usage, plus the router's price for each paid search/);
});

test('the other questions go through the same tool: resume choice, the paid extras card, EEO, facts, the yes', () => {
  const all = [q.resumeChoiceQuestion({ header: 'Role', question: 'Which role?', guess: 'Backend engineer', next: 'Data engineer' }), money.moneyQuestion({ status: 'missing' }), q.factQuestion({ label: 'Work authorization', options: ['Yes', 'No'] }), q.sheetYesQuestion({ company: 'Acme', title: 'Engineer' })];
  for (const p of all) assert.deepEqual(q.validateAsk(p), [], JSON.stringify(p).slice(0, 80));
  assert.match(all[0].questions[0].options[0].label, /\(from your resume\)$/);
  assert.equal(all[2].questions[0].options.at(-1).label, 'Skip this job');
  assert.deepEqual(q.validateAsk({ questions: [] }), ['1 to 4 questions per call']);
  assert.ok(q.validateAsk({ questions: [{ header: 'A', question: 'q', options: [{ label: 'only', description: 'one' }] }] }).length);
});

test('the CLI prints the payload for the question tool, and none in an unattended turn', () => {
  const r = runJobs(home, ['ask', 'start']);
  assert.equal(r.json.questions.length, 4);
  assert.equal(runJobs(home, ['ask', 'nonsense']).code, 2);
  const b = runJobs(home, ['batch', 'open', '--unattended']);
  assert.equal(b.code, 0);
  assert.equal(runJobs(home, ['ask', 'start']).code, 4, 'nobody can answer in an unattended turn');
  runJobs(home, ['batch', 'close']);
});

test('start record: the mode, the frequency and the count are kept; no answer to the count means no limit', () => {
  const r = runJobs(home, ['start', 'record', '--mode', 'attended', '--frequency', 'twice_daily', '--positions', '5', '--words', 'up to 5 per period']);
  assert.equal(r.code, 0, r.stdout);
  const prof = runJobs(home, ['profile', 'get']).json;
  assert.deepEqual([prof.applyMode, prof.frequency, prof.frequencySource], ['attended', 'twice_daily', 'person']);
  const rules = runJobs(home, ['rules']).json;
  assert.deepEqual(rules.map((x) => [x.effect, x.value, x.words]), [['period_max', 5, 'up to 5 per period']]);
  assert.match(r.json.say, /\/rc/, 'the /rc tip is a line of the message after setup, not a question; nothing recorded');
  assert.equal(store.loadState().start.rcOfferedAt, undefined);
  // no answer to the count: nothing is recorded, so there is no limit
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  const none = runJobs(home, ['start', 'record', '--mode', 'attended', '--frequency', 'daily']);
  assert.equal(none.json.recorded.positions, 'skip');
  assert.equal(ap.periodLimit(ov.loadOverlay()), 5, 'the earlier rule file is untouched here');
  assert.equal(runJobs(home, ['start', 'record', '--mode', 'sideways']).code, 2);
  assert.equal(runJobs(home, ['start', 'status']).json.missing.includes('resume'), true);
});

// ---- frequency sets when the search is due ---------------------------------------
// A search round that ran at `at`, recorded as `J search round --done` records it.
const ran = (s, at, frequency = 'daily') => { ((s.search ||= {}).rounds ||= []).push({ at: new Date(at).toISOString(), period: new Date(sched.periodStart(at, frequency)).toISOString() }); return s; };

test('the frequency sets when search_due comes up: once in each period', () => {
  const H = 3600000;
  const due = (freq, hoursAgo) => {
    const s = store.emptyState();
    s.held.push({ reason: 'tenjin_missing', detail: 'missing' }); // the free search is the one that follows the frequency
    ran(s, NOW - hoursAgo * H, freq || 'daily');
    return work.buildWorkList(s, empty, NOW, { ...profile, frequency: freq, sweepHour: 0 }).items.some((i) => i.reason === 'search_due');
  };
  assert.equal(due('daily', 10), false, 'earlier today');
  assert.equal(due('daily', 13), true, 'yesterday, 23:00');
  assert.equal(due('twice_daily', 0), false);
  assert.equal(due('twice_daily', 1), true, 'before noon is the period before');
  assert.equal(due('weekly', 6), false, 'this week');
  assert.equal(due('weekly', 30), true, 'last week');
  assert.equal(due(undefined, 13), true, 'daily by default');
  assert.deepEqual(sched.INTERVAL_MS, { daily: 24 * H, twice_daily: 12 * H, weekly: 168 * H });
  assert.equal(runJobs(home, ['frequency', 'set', 'banana']).code, 2);
  assert.equal(runJobs(home, ['frequency', 'set', 'every 40 days']).code, 2, 'longer than 30 days');
  assert.equal(runJobs(home, ['frequency', 'set', 'every 30 minutes']).code, 2, 'shorter than an hour');
  assert.equal(runJobs(home, ['frequency', 'set', 'weekly']).code, 0);
  assert.equal(runJobs(home, ['profile', 'get']).json.frequency, 'weekly');
});

test('the period starts at midnight, noon or Monday', () => {
  const d = (s) => new Date(s).getTime();
  assert.equal(sched.periodStart(d('2026-11-23T15:30:00'), 'daily'), d('2026-11-23T00:00:00'));
  assert.equal(sched.periodStart(d('2026-11-23T15:30:00'), 'twice_daily'), d('2026-11-23T12:00:00'));
  assert.equal(sched.periodStart(d('2026-11-23T09:30:00'), 'twice_daily'), d('2026-11-23T00:00:00'));
  assert.equal(sched.periodStart(d('2026-11-25T09:30:00'), 'weekly'), d('2026-11-23T00:00:00')); // 2026-11-23 is a Monday
});

// ---- the count holds the extra jobs for the next period and drops none --------------
const readyJobs = (n) => Array.from({ length: n }, (_, i) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${200 + i}`, status: 'apply_ready', fit: 90 - i, placeFit: 'yes', placeFitFor: ['Berlin'], sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] } }));
const stateOf = (jobs) => { const s = store.emptyState(); for (const j of jobs) s.jobs[j.key] = j; return ran(s, NOW); };

test('attended: only the count of sheets is brought for the yes, best fit first; the rest wait for the next period, none dropped', () => {
  const s = stateOf(readyJobs(7));
  const first = work.buildWorkList(s, rule(3), NOW, profile);
  assert.deepEqual(first.items.filter((i) => i.reason === 'apply_ready').map((i) => i.key.slice(-3)), ['200', '201', '202']);
  assert.equal(first.heldForPeriod, 4);
  for (const k of first.bring) s.jobs[k].broughtAt = new Date(NOW).toISOString();
  // later in the same period the same three remain, and nothing new comes
  const again = work.buildWorkList(s, rule(3), NOW + 3600000, profile);
  assert.deepEqual(again.items.filter((i) => i.reason === 'apply_ready').length, 3);
  assert.equal(again.heldForPeriod, 4);
  // the next day the person said yes to two; three more are brought, none of the seven is gone
  for (const k of ['200', '201']) s.jobs[`https://boards.greenhouse.io/acme/jobs/${k}`].status = 'submitted';
  ran(s, NOW + 24 * 3600000);
  const next = work.buildWorkList(s, rule(3), NOW + 24 * 3600000, profile);
  // the one that waits still has the best score, so it keeps one of the three places
  assert.deepEqual(next.items.filter((i) => i.reason === 'apply_ready').map((i) => i.key.slice(-3)), ['202', '203', '204']);
  assert.equal(next.heldForPeriod, 2);
  assert.equal(Object.keys(s.jobs).length, 7);
  assert.ok(Object.values(s.jobs).every((j) => j.status !== 'skipped'));
});

test('a named no limit lifts the limit; no rule is the default of 5 in each round, the first one too', () => {
  const s = stateOf(readyJobs(25));
  s.start = { firstAt: new Date(NOW).toISOString() };
  assert.equal(work.buildWorkList(s, empty, NOW, profile).items.filter((i) => i.reason === 'apply_ready').length, 5);
  for (const o of [rule('none')]) {
    const wl = work.buildWorkList(s, o, NOW, { ...profile, unattended: {} });
    assert.equal(wl.items.filter((i) => i.reason === 'apply_ready').length, 25);
    assert.equal(wl.heldForPeriod, 0);
  }
  assert.equal(ap.periodLimit(empty, { now: NOW, startAt: NOW }), 5);
  assert.equal(ap.periodLimit(rule('none')), null);
  assert.equal(ap.periodLimit(rule(10)), 10);
});

test('the work-list commit marks the sheets as brought, once', () => {
  store.updateState((st) => { Object.assign(st, store.emptyState()); for (const j of readyJobs(4)) st.jobs[j.key] = j; searched(st); });
  runJobs(home, ['profile', 'set', JSON.stringify({ ...profile, frequency: 'daily' })]); // an earlier test left it weekly
  runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', '2', '--words', 'two per period']);
  const w = runJobs(home, ['work', '--commit']).json;
  assert.equal(w.items.filter((i) => i.reason === 'apply_ready').length, 2);
  assert.equal(Object.values(store.loadState().jobs).filter((j) => j.broughtAt).length, 2);
  assert.equal(runJobs(home, ['work']).json.items.filter((i) => i.reason === 'apply_ready').length, 2, 'the same two, no new ones this period');
});

test('auto: the count limits the applications of one period; the rest wait and none is dropped', () => {
  const jobs = readyJobs(4);
  const s = stateOf(jobs);
  const auto = { ...profile, applyMode: 'auto_no_new', frequency: 'daily' };
  ap.recordConsent(s, auto, NOW);
  s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date(NOW).toISOString() };
  const next = (o, now = NOW) => ap.applyNext({ state: s, profile: auto, overlay: o, mode: 'unattended', now, batchOpen: true, round: work.roundList(s, auto, o, now) });
  for (const j of jobs) j.fit = 90;
  const o = rule(2);
  for (let i = 0; i < 2; i++) {
    const r = next(o);
    assert.ok(r.handout, `handout ${i} ${JSON.stringify(r)}`);
    s.handouts.push({ key: r.handout.key, at: new Date(NOW).toISOString(), counted: r.handout.submit });
    s.jobs[r.handout.key].status = 'submitted';
  }
  const third = next(o);
  assert.equal(third.refused, 'period_max');
  assert.equal(Object.values(s.jobs).filter((j) => j.status === 'apply_ready').length, 2, 'the rest are waiting, not dropped');
  const day2 = NOW + 24 * 3600000;
  const early = next(o, day2);
  assert.equal(early.handout, null, 'the next period sends after its search');
  assert.deepEqual([...new Set(early.queue.map((x) => x.reason))], ['search_first']);
  ran(s, day2);
  assert.ok(next(o, day2).handout, 'the next period');
  assert.ok(next(rule('none')).handout, 'a named no limit, no limit');
});

const autoState = (jobs) => {
  const s = stateOf(jobs);
  const auto = { ...profile, applyMode: 'auto_no_new', frequency: 'daily' };
  ap.recordConsent(s, auto, NOW);
  s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date(NOW).toISOString() };
  return { s, auto };
};
const at = (ms) => new Date(ms).toISOString();
const DAY = 24 * 3600000;
const waiting = (n) => Array.from({ length: n }, (_, i) => mkJob({ key: `https://boards.greenhouse.io/beta/jobs/${300 + i}`, status: 'reviewed', fit: 80 - i }));

test('auto: forms an earlier round left with the person do not stop the next round from preparing', () => {
  const stuck = readyJobs(4);
  stuck[0].parked = { reasons: ['captcha'] };
  stuck[1].parked = { reasons: ['needs_facts'] };
  stuck[2].fillReady = { captcha: true };
  stuck[3].holdWarnings = ['stealth company']; // waits for their yes
  const { s, auto } = autoState([...stuck, ...waiting(6)]);
  const begun = (now) => work.plannedJobs(s, auto, rule(4), now).filter((j) => j.status === 'reviewed').length;
  for (const j of stuck) j.statusAt = at(NOW);
  assert.equal(begun(NOW), 0, 'the round that prepared them has used its places');
  ran(s, NOW + DAY); // the search of the next period comes first
  assert.equal(begun(NOW + DAY), 4, 'the next round has all of its own');
  s.jobs[stuck[0].key].parked = null;
  assert.equal(begun(NOW + DAY), 3, 'a form the person freed is work again');
});

test('attended: a stopped form gives its place to the next round; one that waits for the yes keeps it', () => {
  const jobs = readyJobs(3);
  for (const j of jobs) j.statusAt = at(NOW);
  jobs[0].parked = { reasons: ['login'] };
  const s = ran(stateOf([...jobs, ...waiting(6)]), NOW + DAY);
  assert.equal(work.plannedJobs(s, profile, rule(3), NOW + DAY).filter((j) => j.status === 'reviewed').length, 1);
});

test('a filled form stops counting in the next round, with or without a bot check: the skill is done with it', () => {
  for (const applyMode of ['fill_only', 'attended', 'auto_no_new']) for (const captcha of [true, false]) {
    const filled = readyJobs(5);
    for (const j of filled) Object.assign(j, { mark: 'fit', statusAt: at(NOW), fillReady: { at: at(NOW), captcha } });
    const s = stateOf([...filled, ...waiting(6)]);
    ran(s, NOW + DAY);
    const begun = (now) => work.plannedJobs(s, { ...profile, applyMode }, rule(5), now).filter((j) => j.status === 'reviewed').length;
    assert.deepEqual([begun(NOW), begun(NOW + DAY)], [0, 5], `${applyMode}, bot check: ${captcha}`);
    assert.equal(work.searchPending(stateOf(filled), profile, NOW + DAY), true, 'the next period searches again');
  }
});

test('auto: the forms that go out on their own are limited by what was sent, not by what was brought', () => {
  const { s, auto } = autoState(readyJobs(6));
  const due = (now = NOW) => work.buildWorkList(s, rule(3), now, auto).items.filter((i) => i.reason === 'apply_ready').map((i) => i.key.slice(-3));
  const first = work.buildWorkList(s, rule(3), NOW, auto);
  assert.deepEqual([due(), first.heldForPeriod], [['200', '201', '202'], 3]);
  // two of the three stop on something only the person can do: their places go to the next best ones
  const job = (n) => s.jobs[`https://boards.greenhouse.io/acme/jobs/${n}`];
  for (const n of [200, 201]) job(n).parked = { reasons: ['captcha'] };
  assert.deepEqual(due(), ['202', '203', '204']);
  // the round sent its three: nothing is due until the next period
  for (const n of [202, 203, 204]) { job(n).status = 'submitted'; s.handouts.push({ key: job(n).key, at: at(NOW), counted: true }); }
  assert.deepEqual(due(), []);
  ran(s, NOW + DAY);
  assert.deepEqual(due(NOW + DAY), ['205']);
});

test('auto: a form that goes out on its own is not brought, so one that then stops gives its place to the next best', () => {
  const { s, auto } = autoState(readyJobs(6));
  const list = () => work.buildWorkList(s, rule(3), NOW, auto);
  const due = () => list().items.filter((i) => i.reason === 'apply_ready').map((i) => i.key.slice(-3));
  // \`J work --commit\` marks what is brought
  for (const k of list().bring) s.jobs[k].broughtAt = at(NOW);
  assert.deepEqual(Object.values(s.jobs).filter((j) => j.broughtAt), []);
  for (const j of Object.values(s.jobs).slice(0, 2)) Object.assign(j, { parked: { reasons: ['captcha'] }, statusAt: at(NOW) });
  assert.deepEqual(due(), ['202', '203', '204']);
});

test('auto: a form that runs stays on the list while it holds the last place, and one the person said yes to is not held', () => {
  const { s, auto } = autoState(readyJobs(3));
  const [a, b, c] = Object.values(s.jobs);
  a.inFlight = { step: 'x', at: at(NOW), mode: 'unattended', submit: true };
  s.handouts.push({ key: a.key, step: 'x', at: at(NOW), counted: true });
  s.approvals[c.key] = { sheetHash: 'h', at: at(NOW) };
  assert.deepEqual(work.buildWorkList(s, rule(1), NOW, auto).items.filter((i) => i.reason === 'apply_ready').map((i) => i.key), [a.key, c.key]);
});

test('the positions rule keeps the words and date, and is a number or none', () => {
  assert.throws(() => ov.addRule({ effect: 'period_max', value: 'lots', words: 'x' }), /whole number/);
  assert.throws(() => ov.addRule({ effect: 'period_max', value: 0, words: 'x' }), /whole number/);
  assert.throws(() => ov.addRule({ effect: 'daily_max', value: 5, words: 'x' }), /vocabulary/, 'replaced by the per-period rule');
  const r = ov.addRule({ effect: 'period_max', value: 7, words: 'seven a period', date: '2026-11-23' });
  assert.deepEqual([r.words, r.date], ['seven a period', '2026-11-23']);
});

test('the positions question has four options, each with its numbers in words; As many as possible records period_max none', () => {
  const opts = q.startQuestions().questions[2].options;
  assert.equal(opts.length, 4);
  assert.deepEqual(q.validateAsk({ questions: [q.startQuestions().questions[2]] }), []);
  const now = opts.map((o) => /^(\d+) now/.exec(o.label)).filter(Boolean).map((m) => m[1]);
  assert.equal(new Set(now).size, now.length, 'no two options share a first-run number');
  assert.match(opts[0].description, /five jobs in each round, the first one too/);
  assert.match(opts[1].description, /forty jobs.*ten in each round after/);
  assert.match(opts[2].description, /eighty jobs.*twenty in each round after/);
  assert.equal(opts[3].label, 'As many as possible');
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  const r = runJobs(home, ['start', 'record', '--mode', 'attended', '--frequency', 'daily', '--no-limit']);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.recorded.positions, 'no limit');
  assert.deepEqual(runJobs(home, ['rules']).json.map((x) => [x.effect, x.value]), [['period_max', 'none']], 'As many as possible records an explicit rule with no number');
  assert.equal(ap.periodLimit(ov.loadOverlay()), null);
  const big = runJobs(home, ['start', 'record', '--mode', 'attended', '--frequency', 'daily', '--catch-up', '100', '--per-round', '20']);
  assert.equal(big.json.recorded.positions, '100 now, 20 each round');
  const older = runJobs(home, ['start', 'record', '--mode', 'attended', '--frequency', 'daily', '--catch-up', '100', '--per-day', '20']);
  assert.equal(older.json.recorded.positions, '100 now, 20 each round', '--per-day is the older name of the same number');
});
