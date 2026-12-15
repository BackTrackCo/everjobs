import test from 'node:test';
import assert from 'node:assert/strict';
import { runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ss = await import('../../skills/everjobs-start/scripts/lib/searchstate.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const q = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
const prices = await import('../../skills/everjobs-start/scripts/lib/prices.mjs');
const sched = await import('../../skills/everjobs-start/scripts/lib/schedule.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const gmod = await import('../../skills/everjobs-start/scripts/lib/graph.mjs');
const modes = await import('../../skills/everjobs-start/scripts/lib/modes.mjs');

const NOW = Date.parse('2026-12-02T10:30:00');
const H = 3600000;
const rule = (v) => ({ rules: [{ id: 'r', effect: 'period_max', value: v, words: 'w', date: '2026-12-01' }], lessons: [] });
const empty = { rules: [], lessons: [] };
const profile = { search: { role: 'backend engineer', place: 'Berlin' }, places: ['Berlin'] };
const J = (...a) => runJobs(home, a);
const readProfileNow = () => J('profile', 'get').json;

// ---- "As many as possible" ---------------------------------------------------------
test('--no-limit records period_max none, a skipped question records nothing, a number still wins', () => {
  assert.deepEqual(J('start', 'record', '--mode', 'attended', '--frequency', 'daily', '--no-limit').json.recorded.positions, 'no limit');
  assert.deepEqual(J('rules').json.map((r) => [r.effect, r.value]), [['period_max', 'none']]);
  assert.equal(J('rules').json[0].words, 'As many as possible: no number of positions');
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  const skip = J('start', 'record', '--mode', 'attended', '--frequency', 'daily', '--positions', 'skip').json.recorded.positions;
  assert.equal(skip, 'skip');
});

test('needOf: an explicit none gives sizeFrom all and no number; a skip keeps 20 and 5; a number wins', () => {
  const st = store.emptyState();
  const all = ss.needOf(st, profile, rule('none'), NOW);
  assert.equal(all.sizeFrom, 'all');
  assert.equal(all.number, null);
  assert.equal(all.need, Number.POSITIVE_INFINITY);
  assert.equal(ss.needOf(st, profile, empty, NOW).sizeFrom, 'recommended');
  assert.equal(ss.needOf(st, profile, empty, NOW).number, 20);
  assert.deepEqual(ss.needOf(st, profile, rule(20), NOW).sizeFrom, 'number');
  assert.equal(ap.periodLimit(rule('none')), null, 'applying has no cap');
  assert.equal(ss.needOf(st, profile, rule({ catchUp: null, perRound: 'none', at: new Date(NOW).toISOString() }), NOW).sizeFrom, 'all');
  assert.equal(ss.needOf(st, profile, rule({ catchUp: 50, perRound: 'none', at: new Date(NOW).toISOString() }), NOW).number, 50, 'the catch-up round keeps its number');
});

test('J search facts prints need null and the stop rule for all', () => {
  J('profile', 'set', JSON.stringify(profile));
  J('start', 'record', '--mode', 'attended', '--frequency', 'daily', '--no-limit');
  const n = J('search', 'facts').json.need;
  assert.equal(n.sizeFrom, 'all');
  assert.equal(n.need, null);
  assert.match(n.until, /nothing new/);
});

// ---- the cadence is an interval; the number counts for each round -----------------------------
test('intervals: names, words, limits and the stored form', () => {
  const p = sched.parseInterval;
  assert.equal(p('every 3 hours'), 'every_180m');
  assert.equal(p('3h'), 'every_180m');
  assert.equal(p('hourly'), 'every_60m');
  assert.equal(p('every 2 days'), 'every_2880m');
  assert.equal(p('twice a day'), 'twice_daily');
  assert.equal(p('every 24 hours'), 'daily');
  assert.equal(p('every week'), 'weekly');
  assert.equal(p('every 30 minutes'), null, 'under an hour');
  assert.equal(p('every 40 days'), null, 'over 30 days');
  assert.equal(p('sometimes'), null);
  assert.equal(sched.intervalWords('every_180m'), 'every 3 hours');
  assert.equal(sched.intervalWords('every_2880m'), 'every 2 days');
  assert.equal(sched.intervalMsOf('every_60m'), H);
  assert.equal(sched.intervalMsOf('every_59m'), null);
  assert.equal(sched.frequencyOf({ frequency: 'every_59m' }), 'daily', 'a bad stored value reads as daily');
  assert.deepEqual(sched.INTERVAL_MS, { daily: 24 * H, twice_daily: 12 * H, weekly: 168 * H }, 'the three old names keep their intervals');
});

test('a profile that holds an interval validates, and J frequency set and start record store it', () => {
  assert.equal(J('profile', 'set', JSON.stringify({ frequency: 'every_180m' })).code, 0);
  assert.equal(J('profile', 'set', JSON.stringify({ frequency: 'every_5m' })).code, 2);
  assert.equal(J('frequency', 'set', 'every', '2', 'days').json.frequency, 'every_2880m');
  assert.equal(J('frequency', 'set', 'daily').json.frequency, 'daily');
  const r = J('start', 'record', '--mode', 'attended', '--every', '3 hours', '--where', 'employer');
  assert.equal(r.json.recorded.frequency, 'every_180m');
  assert.equal(J('profile', 'get').json.frequency, 'every_180m');
  assert.equal(J('start', 'record', '--mode', 'attended', '--every', 'never').code, 2);
});

test('periods and due times follow the interval', () => {
  const at = (s) => new Date(s).getTime();
  assert.equal(sched.periodStart(at('2026-12-02T10:30:00'), 'every_180m'), at('2026-12-02T09:00:00'));
  assert.equal(sched.periodStart(at('2026-12-02T10:30:00'), 'every_60m'), at('2026-12-02T10:00:00'));
  assert.equal(sched.periodStart(at('2026-12-02T10:30:00'), 'every_2880m') % (24 * H) >= 0, true);
  const s2 = sched.periodStart(at('2026-12-02T10:30:00'), 'every_2880m');
  assert.equal(new Date(s2).getHours(), 0, 'a window of whole days starts at local midnight');
  assert.equal(sched.periodStart(at('2026-12-02T10:30:00'), 'daily'), at('2026-12-02T00:00:00'));
  const due = (frequency, hoursAgo) => sched.searchIsDue({ lastAt: NOW - hoursAgo * H, now: NOW, frequency, hour: 0 });
  assert.equal(due('every_60m', 0.5), false);
  assert.equal(due('every_60m', 0.9), true, 'a sixth of the hour before it ends');
  assert.equal(due('every_180m', 2), false);
  assert.equal(due('every_180m', 2.6), true);
  assert.equal(due('daily', 10), false);
  assert.equal(due('weekly', 24 * 6.9), true);
});

test('the number counts for each round, with an hourly, a daily and a weekly interval', () => {
  const at = new Date(NOW - 3 * 24 * H).toISOString();
  const lim = (v, frequency, when = NOW) => ap.periodLimit(rule(v), { profile: { frequency }, now: when });
  for (const f of ['every_60m', 'daily', 'weekly']) {
    assert.equal(lim({ catchUp: 50, perRound: 10, at }, f), 10, `${f}: 10 each round`);
    assert.equal(lim(10, f), 10);
    assert.equal(ss.needOf(store.emptyState(), { ...profile, frequency: f }, rule(10), NOW).number, 10);
  }
  // the first round takes the catch-up: the person's rule was recorded in this period
  assert.equal(lim({ catchUp: 50, perRound: 10, at: new Date(NOW).toISOString() }, 'every_60m'), 50);
  // an older rule saved with perDay reads as the number for each round
  assert.equal(lim({ catchUp: null, perDay: 7, at }, 'weekly'), 7);
  assert.throws(() => ov.addRule({ effect: 'period_max', value: { catchUp: null, perRound: 'many' }, words: 'x' }));
});

test('the positions question and the saved plan say "each round", never "a day"', () => {
  const pq = q.startQuestions().questions[2];
  assert.match(pq.question, /each round/);
  assert.doesNotMatch(JSON.stringify(pq), /\d+ daily|a day|per day/);
  const plan = q.savedPlanFacts(profile, empty);
  assert.match(JSON.stringify(plan), /up to 5 in each round/);
  assert.doesNotMatch(JSON.stringify(plan), /a day\b/);
});

// ---- the month estimate -------------------------------------------------------------------
test('monthlyEstimate follows the prices in graph.json, the interval and the number for each round', () => {
  const g = prices.monthlyEstimate({ frequency: 'daily' }, empty, NOW);
  assert.equal(g.estimate, true);
  assert.equal(g.rounds, 30);
  assert.equal(g.checkedAt, '2026-12-02');
  const cents = g.parts.searches + g.parts.applicationPages + g.parts.contacts + g.parts.events;
  assert.ok(Math.abs(cents - g.cents) < 0.2, 'the parts add up');
  // a dearer price raises the month by the same factor on that part
  const graph = gmod.graph(); // the same cached object that the library reads
  const before = prices.monthlyEstimate({ frequency: 'daily' }, empty, NOW).parts.applicationPages;
  graph.prices.needs.careers_page.estimateCents *= 2;
  const after = prices.monthlyEstimate({ frequency: 'daily' }, empty, NOW).parts.applicationPages;
  graph.prices.needs.careers_page.estimateCents /= 2;
  assert.ok(Math.abs(after - 2 * before) < 0.2);
  // more rounds cost more; a bigger number for each round costs more; as many as possible is the most
  const hourly = prices.monthlyEstimate({ frequency: 'every_60m' }, empty, NOW);
  const weekly = prices.monthlyEstimate({ frequency: 'weekly' }, empty, NOW);
  assert.equal(hourly.rounds, 720);
  assert.equal(weekly.rounds, 4);
  assert.ok(hourly.cents > g.cents && g.cents > weekly.cents, 'more rounds in the month cost more');
  assert.ok(prices.monthlyEstimate({ frequency: 'daily' }, rule(30), NOW).cents > prices.monthlyEstimate({ frequency: 'daily' }, rule(5), NOW).cents);
  assert.ok(prices.monthlyEstimate({ frequency: 'daily' }, prices.planOverlay('all'), NOW).cents > g.cents);
  // contacts for every fit job and events add to the month
  const withContacts = prices.monthlyEstimate({ frequency: 'daily', events: true }, { rules: [{ effect: 'contact_count', value: 'all' }] }, NOW);
  assert.ok(withContacts.parts.contacts > g.parts.contacts && withContacts.parts.events > 0);
  assert.match(prices.monthText(g), /^about \$\d+\.\d\d a month with Tenjin$/);
});

// ---- J ask plan -----------------------------------------------------------------------------
test('J ask plan prints the two setup messages, a map of the ways to apply and the record; --part still asks one part', () => {
  for (const x of ov.loadOverlay().rules) J('rules', 'remove', x.id); // a rule kept from an earlier test would be the person's own
  J('profile', 'set', JSON.stringify(profile));
  const r = J('ask', 'plan');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.questions, undefined, 'plain messages, not a question-tool payload');
  assert.equal((r.json.first.match(/^\d\. .*\?$/gm) || []).length, 3, 'the first message asks three typed questions');
  assert.match(r.json.first, /<[^>]+>/, 'the agent writes what it read from the resume in place of the placeholder');
  assert.deepEqual(Object.keys(r.json.modes), ['open_only', 'fill_only', 'attended', 'auto_no_new'], 'what each --mode means; no lookup from a phrase to a mode');
  assert.deepEqual(Object.values(r.json.modes).map((m) => m.slice(0, 3)), ['1. ', '2. ', '3. ', '4. '], 'numbered, so a number names one way');
  for (const say of Object.values(r.json.modes)) assert.ok(r.json.second.split('\n').some((l) => l.startsWith(say)), 'the second message lists every way with its number');
  assert.doesNotMatch(r.json.record, /--catch-up \d|--per-round \d/, 'the record template holds no numbers: the defaults are saved by code as defaults');
  assert.doesNotMatch(r.json.record, /--words "<their words>"(?!\])/, 'no words are asked for a setting the person did not name');
  for (const part of ['mode', 'frequency', 'positions', 'where']) {
    const p = J('ask', 'plan', '--part', part);
    assert.equal(p.json.questions.length, 1);
    assert.deepEqual(q.validateAsk(p.json), []);
  }
  assert.equal(J('ask', 'plan', '--part', 'nonsense').code, 2);
});

test('the job count in the setup message comes from graph.json, not from typed numbers, and the record holds none', () => {
  const rec = gmod.graph().search.recommended; // the same cached object that the library reads
  const was = { ...rec };
  Object.assign(rec, { first: 30, perRound: 7 });
  try {
    const p = q.planQuestion({ overlay: empty });
    assert.match(p.second, /up to 30 jobs now, then up to 7 new ones a day/);
    assert.doesNotMatch(p.record, /--catch-up \d/);
  } finally { Object.assign(rec, was); }
});

test('busiestDay and the daily budget: a small daily plan, "As many as possible" and an hourly interval, in whole dollars of at least 1', () => {
  const daily = prices.busiestDay({ frequency: 'daily' }, empty, NOW);
  const month = prices.monthlyEstimate({ frequency: 'daily' }, empty, NOW);
  assert.equal(daily.rounds, 1);
  assert.ok(daily.cents > 0 && daily.cents <= month.cents, 'one day is part of the month');
  const budget = prices.dailyBudgetUsd({ frequency: 'daily' }, empty, NOW);
  assert.ok(Number.isInteger(budget) && budget >= 1);
  assert.equal(budget, Math.max(1, Math.ceil((2 * daily.cents) / 100)));
  const all = prices.busiestDay({ frequency: 'daily' }, prices.planOverlay('all'), NOW);
  assert.ok(all.cents >= daily.cents, 'as many as possible is never a smaller day');
  assert.ok(prices.dailyBudgetUsd({ frequency: 'daily' }, prices.planOverlay('all'), NOW) >= budget);
  const hourly = prices.busiestDay({ frequency: 'every_60m' }, empty, NOW);
  assert.equal(hourly.rounds, 24);
  assert.ok(hourly.cents > daily.cents);
  const hb = prices.dailyBudgetUsd({ frequency: 'every_60m' }, empty, NOW);
  assert.ok(Number.isInteger(hb) && hb >= budget);
  assert.equal(prices.dailyBudgetUsd({ frequency: 'weekly' }, { rules: [{ id: 'r', effect: 'period_max', value: 1, words: 'w', date: '2026-12-01' }] }, NOW), 1, 'at least one dollar');
});

// ---- review round: each blocking finding ------------------------------------------------------------------------------------------
const mj = (await import('./helpers/env.mjs')).mkJob;
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const hnlib = await import('../../skills/everjobs-start/scripts/lib/hn.mjs');
const yclib = await import('../../skills/everjobs-start/scripts/lib/yc.mjs');
const upl = await import('../../skills/everjobs-start/scripts/lib/uploads.mjs');
const imp = await import('../../skills/everjobs-start/scripts/lib/import.mjs');
const fsx = await import('node:fs');
const osx = await import('node:os');
const pathx = await import('node:path');

test('an imported application skips the same posting on every path: no open page and no preparation for it, in any apply mode', () => {
  const s = store.emptyState();
  const j = mj({ key: 'https://boards.greenhouse.io/acme/jobs/77', status: 'reviewed', mark: 'fit', company: 'Acme', title: 'Software Engineer', sheet: { hash: 'h', passed: true, fields: [] } });
  const other = mj({ key: 'https://boards.greenhouse.io/other/jobs/78', status: 'reviewed', mark: 'fit', company: 'Other', title: 'Software Engineer' });
  s.jobs[j.key] = j; s.jobs[other.key] = other;
  assert.equal(work.buildWorkList(s, empty, NOW, { applyMode: 'open_only', search: { role: 'engineer' } }).items.some((i) => i.key === j.key), true, 'control: before the import the job has its page to open');
  imp.importApplied(s, [{ company: 'Acme', title: 'Software Engineer', url: 'https://boards.greenhouse.io/acme/jobs/77' }], { now: Date.now() });
  assert.equal(imp.appliedBefore(s, j), true);
  for (const applyMode of ['attended', 'open_only', 'fill_only']) {
    const list = work.buildWorkList(s, empty, NOW, { applyMode, search: { role: 'engineer' } }).items;
    assert.equal(list.some((i) => i.key === j.key), false, `${applyMode}: the imported job has no work item`);
  }
});

test('a company and title that match an import under another link are not skipped: the job waits for the person\'s yes', async () => {
  const dedupe = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
  const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const s = store.emptyState();
  const j = mj({ key: 'https://boards.greenhouse.io/acme/jobs/77', status: 'reviewed', mark: 'fit', fit: 95, company: 'Acme', title: 'Software Engineer' });
  const second = mj({ key: 'https://boards.greenhouse.io/acme/jobs/99', status: 'reviewed', mark: 'fit', fit: 95, company: 'Acme', title: 'Software Engineer' });
  s.jobs[j.key] = j; s.jobs[second.key] = second;
  imp.importApplied(s, [{ company: 'Acme', title: 'Software Engineer', url: 'https://other-board.test/acme/77' }], { now: Date.now() });
  assert.equal(imp.appliedBefore(s, j), false, 'not the same posting');
  assert.equal(j.status, 'reviewed', 'nothing is skipped on the strength of a name');
  assert.ok(j.importLookalike && second.importLookalike, 'both are flagged');
  assert.equal(ap.unattendedNeedsYes(j), true, 'automatic sending waits for the yes');
  assert.equal(work.buildWorkList(s, empty, NOW, { applyMode: 'attended', search: { role: 'engineer' } }).items.some((i) => i.key === j.key), true, 'it stays on the list for the person to decide');
  // the same link is still the same posting, at any age
  imp.importApplied(s, [{ company: 'Other', title: 'Designer', url: j.key }], { now: Date.now() });
  assert.equal(dedupe.importedMatch(s, j) !== null, true);
  assert.equal(imp.appliedBefore(s, j), true);
  assert.equal(j.status, 'skipped');
  assert.equal(j.importLookalike, undefined);
});

test('Hacker News and YC are due once a round, not on every tick, at an interval of 3 hours', () => {
  const prof = { search: { role: 'software engineer', ycRole: 'software-engineer' }, frequency: 'every_180m' };
  const last = new Date(NOW - 60000).toISOString();
  assert.equal(hnlib.hnDue({ hn: { lastAt: last } }, prof, NOW), false, 'a minute after a read');
  assert.equal(yclib.ycDue({ yc: { lastAt: last } }, prof, NOW), false);
  assert.equal(sched.sourceDue(NOW - 60000, NOW, 'every_180m'), false);
  assert.equal(sched.sourceDue(NOW - 2.6 * H, NOW, 'every_180m'), true, 'a sixth of the interval before it ends (30 minutes)');
  assert.equal(sched.sourceDue(NOW - 20 * H, NOW, 'daily'), true, 'daily: 4 hours before the end');
  assert.equal(sched.sourceDue(NOW - 19 * H, NOW, 'daily'), false);
});

test('two jobs with the same resume name stage in their own folders and never share a path', () => {
  const dir = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'stage-'));
  const a = pathx.join(dir, 'a'); const b = pathx.join(dir, 'b');
  fsx.mkdirSync(a); fsx.mkdirSync(b);
  fsx.writeFileSync(pathx.join(a, 'Ada Lovelace Resume.pdf'), 'for job one');
  fsx.writeFileSync(pathx.join(b, 'Ada Lovelace Resume.pdf'), 'for job two');
  const one = upl.stageUpload(pathx.join(a, 'Ada Lovelace Resume.pdf'), { folder: dir, jobKey: 'https://x.test/1' });
  const two = upl.stageUpload(pathx.join(b, 'Ada Lovelace Resume.pdf'), { folder: dir, jobKey: 'https://x.test/2' });
  assert.notEqual(one.path, two.path);
  assert.equal(pathx.basename(one.path), 'Ada Lovelace Resume.pdf', 'the employer sees the same file name');
  assert.equal(fsx.readFileSync(one.path, 'utf8'), 'for job one');
  assert.equal(fsx.readFileSync(two.path, 'utf8'), 'for job two');
  upl.removeJobStage('https://x.test/1', { folder: dir });
  assert.equal(fsx.existsSync(one.path), false);
  assert.equal(fsx.readFileSync(two.path, 'utf8'), 'for job two', 'the other job keeps its copy');
});

test('J ask plan keeps a positions rule from the setup: its message says that rule, its record sets no number, and running it leaves the rule as it was', () => {
  for (const x of ov.loadOverlay().rules) J('rules', 'remove', x.id);
  ov.addRule({ effect: 'period_max', value: { catchUp: 20, perRound: 4 }, words: 'from my old loop' }); // as the import writes it
  assert.equal(ov.loadOverlay().rules.find((x) => x.effect === 'period_max').value.perRound, 4, 'control: the imported rule is there');
  const { record, second } = J('ask', 'plan').json;
  assert.match(second, /up to 20 jobs now, then up to 4 new ones a day/);
  assert.doesNotMatch(record, /--catch-up \d|--per-round \d/);
  const r = J('start', 'record', '--mode', 'attended');
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(ov.loadOverlay().rules.filter((x) => x.effect === 'period_max').map((x) => x.value.perRound), [4], 'the imported rule is still the only one');
});

test('round windows are as long as the stated interval: three times a week is 56 hours, every 10 hours is 10', () => {
  const ms56 = 56 * H;
  const a = sched.periodStart(NOW, 'every_3360m');
  const b = sched.periodStart(a + ms56 + 1000, 'every_3360m');
  assert.equal(b - a, ms56);
  const t = sched.periodStart(NOW, 'every_600m');
  assert.equal(sched.periodStart(t + 10 * H + 1000, 'every_600m') - t, 10 * H);
  assert.ok(NOW - t < 10 * H && NOW >= t);
  assert.equal(sched.periodStart(NOW, 'every_180m') % (3 * H) === sched.periodStart(NOW, 'every_180m') % (3 * H), true);
});

test('the month model counts the measured 9 paid searches for a round of 10', () => {
  const g = gmod.graph();
  assert.equal(g.prices.month.paidSearches.minPerRound, 9);
  assert.match(g.prices.month.paidSearches.basis, /9 for a need of 10/);
});

test('with Chrome off, the second setup message says that filling and sending need it; with Chrome on it says nothing of Chrome', () => {
  assert.match(q.planQuestion({ overlay: empty, chromeOff: true }).second, /Claude in Chrome is off/);
  assert.doesNotMatch(q.planQuestion({ overlay: empty }).second, /Chrome/);
});

test('busiestDay and monthlyEstimate share one model of the first round: the same first-round size, a day is never more than the month', () => {
  for (const [o, f] of [[empty, 'daily'], [prices.planOverlay('all'), 'daily'], [rule(5), 'every_60m'], [prices.planOverlay('all'), 'every_60m']]) {
    const day = prices.busiestDay({ frequency: f }, o, NOW);
    const m = prices.monthlyEstimate({ frequency: f }, o, NOW);
    assert.ok(day.jobs <= m.jobs && day.cents <= m.cents, `${f}: a day is part of the month`);
  }
  // one round per day and one per month: both cost exactly the first round, whatever the plan
  for (const o of [empty, prices.planOverlay('all')]) {
    const day = prices.busiestDay({ frequency: 'daily' }, o, NOW);
    const oneRound = prices.monthlyEstimate({ frequency: 'every_43200m' }, o, NOW);
    assert.equal(oneRound.rounds, 1);
    assert.equal(day.cents, oneRound.cents, 'the first "As many as possible" round is modelled once');
    assert.equal(day.jobs, oneRound.jobs);
  }
});

test('a legacy positions rule with perDay shows its number in the plan, not "undefined"', () => {
  const overlay = { rules: [{ id: 'p', effect: 'period_max', value: { catchUp: 50, perDay: 7 }, words: 'old', date: '2026-11-01' }], lessons: [] };
  const lines = q.savedPlanFacts({ search: { role: 'engineer', place: 'Berlin' } }, overlay).join('\n');
  assert.match(lines, /50 jobs now, then up to 7 in each round/);
  assert.doesNotMatch(lines, /undefined/);
});

test('the saved plan shows the name that setup saved from the resume, and no name line before it', () => {
  const withName = { ...profile, facts: { first_name: 'Ada', last_name: 'Lovelace' } };
  assert.equal(q.savedPlanFacts(withName)[0], 'Name: Ada Lovelace');
  assert.doesNotMatch(q.savedPlanFacts(profile).join('\n'), /Name:/);
});

// ---- the saved plan is shown at the start, as information ------------------------------------------------------------
test('start status with a saved plan prints the plan lines from what was saved, and a next that asks no question', () => {
  J('profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Berlin' }, places: ['Berlin'], resumeText: 'x' }));
  assert.equal(J('start', 'record', '--mode', 'fill_only', '--frequency', 'weekly', '--catch-up', '40', '--per-round', '10', '--where', 'site').code, 0);
  const r = J('start', 'status').json;
  assert.deepEqual(r.missing, []);
  assert.equal(r.steps, undefined, 'no setup task list once setup is done');
  assert.ok(r.plan.includes(`Applying: I ${modes.MODES.fill_only.say()}`), 'the saved mode, not the default');
  assert.ok(r.plan.some((l) => /^Searching: .*week/.test(l)), 'the saved frequency, not the default');
  assert.ok(r.plan.some((l) => /^New jobs: 40 jobs now, then up to 10 in each round/.test(l)), 'the saved number');
  assert.ok(r.plan.some((l) => /^Where: on the job site/.test(l)));
  assert.match(r.next, /state those lines to the person as information/);
  assert.match(r.next, /Ask no question about it, wait for no answer/);
  assert.ok(!/J ask plan\b(?! --part)/.test(r.next), 'no plan question is started');
  const woken = J('start', 'status', '--unattended').json;
  assert.match(woken.next, /put those lines in the report you write, not in a message/);
});

test('start status with no saved plan prints no plan lines', () => {
  store.updateState((s) => { s.start = {}; });
  J('profile', 'set', JSON.stringify({ applyMode: null, frequency: null }));
  const r = J('start', 'status').json;
  assert.ok(r.missing.includes('start_questions'));
  assert.equal(r.plan, undefined);
  assert.equal(r.steps.length, 4, 'the setup task list while setup is not finished');
});

// ---- the message after setup: J start record says back what it understood -------------------------------------
const fresh = (p = profile) => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  for (const x of ov.loadOverlay().rules) J('rules', 'remove', x.id);
  J('profile', 'set', JSON.stringify(p));
};
const record = (...extra) => J('start', 'record', '--frequency', 'daily', '--catch-up', '20', '--per-round', '5', '--where', 'employer', ...extra);

test('J start record says back the way it recorded, once; a later change says only what changed', () => {
  for (const [key, mode] of Object.entries(modes.RECORD_MODE)) {
    fresh();
    const r = record('--mode', mode);
    assert.equal(r.code, 0, r.stdout);
    assert.ok(r.json.say.includes(modes.MODES[key].back({ ownSite: true, pick: true, testForm: key === 'auto' })), `${mode}: the say-back is the recorded way`);
    for (const [other, m] of Object.entries(modes.MODES)) if (other !== key) assert.ok(!r.json.say.includes(m.back({ ownSite: true, pick: true, testForm: true })), `${mode}: not ${other}`);
    assert.ok(r.json.say.includes(q.SEARCHING_LINE), 'the first record says the search starts now');
    assert.equal(r.json.reminder, undefined, 'the phone tip is part of `say`, not a line of its own');
  }
  const later = record('--mode', 'fill_only').json;
  assert.ok(!later.say.includes(q.SEARCHING_LINE), 'a later change says no "looking now"');
  assert.ok(later.say.includes(modes.MODES.fill_only.back({ ownSite: true })));
});

test('--no-pick changes only the say-back and the task list; --later keeps their words for later; an empty --later is refused', () => {
  fresh();
  const r = record('--mode', 'auto_no_new', '--no-pick', '--later', 'maybe more after a week').json;
  assert.ok(r.say.includes(modes.MODES.auto.back({ ownSite: true, pick: false, testForm: true })));
  assert.match(r.next, /You pick the jobs/, 'there is no pick, so its task is marked done');
  assert.equal(store.loadState().start.later.words, 'maybe more after a week');
  fresh();
  const plain = record('--mode', 'attended').json;
  assert.doesNotMatch(plain.next, /You pick the jobs/);
  assert.equal(store.loadState().start.later, undefined, 'no words, nothing kept');
  for (const bad of [['--later'], ['--later', '  ']]) assert.equal(record('--mode', 'attended', ...bad).code, 2, bad.join(' '));
});

test('a person who works only remote finishes setup with no city, and the say-back names no empty place', () => {
  fresh({ search: { role: 'backend engineer', remote: true }, places: [] });
  const r = record('--mode', 'attended');
  assert.equal(r.code, 0, r.stdout);
  assert.ok(!J('start', 'status').json.missing.includes('start_questions'), 'the setup step is done');
  assert.match(r.json.say, /remote backend engineer jobs/);
  assert.doesNotMatch(r.json.say, /jobs in |undefined/);
});

test('the cities a new setup saves in places reach the free search: the web queries, the daily search item and the YC place', async () => {
  const ws = await import('../../skills/everjobs-start/scripts/lib/websearch.mjs');
  const stepFour = { search: { role: 'backend engineer', remote: false }, places: ['Berlin', 'Munich'] }; // as setup step 4 saves it: no search.place
  const plan = ws.webPlan(stepFour, null, NOW);
  for (const query of plan.queries) for (const city of stepFour.places) assert.ok(query.includes(`"${city}"`), `${city} in: ${query}`);
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  const daily = work.buildWorkList(store.loadState(), empty, NOW, stepFour).items.find((i) => i.reason === 'search_due');
  assert.deepEqual(daily.query.places, stepFour.places, 'the board sweep gets every city');
  assert.equal(yclib.placeSlug([{ name: 'Munich', slug: 'munich' }, { name: 'Remote', slug: 'remote' }], stepFour), 'munich', "the first of the person's cities that YC lists");
  // an older profile kept one city in search.place: it still searches there
  assert.ok(ws.webPlan({ search: { role: 'backend engineer', place: 'Berlin' } }, null, NOW).queries[0].includes('"Berlin"'));
  // a person who works only remote: no city in any query
  assert.doesNotMatch(ws.webPlan({ search: { role: 'backend engineer', remote: true }, places: [] }, null, NOW).queries.join(' '), /"Berlin"|\(\)/);
});

test('the say-back names the saved places, the job count and in person, hybrid or remote', () => {
  const role = 'backend engineer';
  for (const [p, work] of [[{ search: { role, remote: false }, places: ['Berlin', 'Munich'] }, 'in person or hybrid'], [{ search: { role, remote: true }, places: ['Lisbon'] }, 'in person, hybrid or remote']]) {
    fresh(p);
    const r = J('start', 'record', '--mode', 'attended', '--frequency', 'daily', '--catch-up', '30', '--per-round', '7', '--where', 'employer');
    assert.equal(r.code, 0, r.stdout);
    const line = r.json.say.split('\n')[0];
    for (const city of p.places) assert.ok(line.includes(city), `${city}: ${line}`);
    assert.match(line, /\b30\b.*\b7\b/, 'the count that was recorded');
    assert.ok(line.includes(`, ${work}:`), `${work}: ${line}`);
  }
});

test('the remote choice, saved where setup saves it, reaches the YC search and the web search; an older top-level remote still counts', async () => {
  const ws = await import('../../skills/everjobs-start/scripts/lib/websearch.mjs');
  const yc = [{ name: 'Munich', slug: 'munich' }, { name: 'Remote', slug: 'remote' }];
  const remoteOnly = { search: { role: 'backend engineer', remote: true }, places: [] }; // as setup step 4 saves it
  assert.equal(yclib.placeSlug(yc, remoteOnly), 'remote');
  assert.equal(yclib.placeSlug(yc, { ...remoteOnly, search: { role: 'backend engineer', remote: false } }), null, 'in person or hybrid: no remote page');
  assert.equal(yclib.placeSlug(yc, { search: { role: 'backend engineer' }, remote: true, places: [] }), 'remote');
  const plan = ws.webPlan(remoteOnly, null, NOW);
  assert.ok(plan.queries[0].includes(' remote'));
  assert.equal(plan.query.remote, true);
});

test('the report says where it searched from the places and the remote choice as setup saves them', async () => {
  const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
  const stepFour = { search: { role: 'backend engineer', remote: true }, places: ['Berlin', 'Munich'] }; // as setup step 4 saves it: no search.place
  for (const short of [true, false]) assert.match(report.renderReport(store.emptyState(), empty, { now: NOW, profile: stepFour, short }), /Searched for backend engineer in Berlin, Munich and remote\b/, `short: ${short}`);
  assert.match(report.renderReport(store.emptyState(), empty, { now: NOW, profile: { ...stepFour, places: [] }, short: true }), /Searched for backend engineer, remote\./);
});

test('Send automatically: J ask auto is one short card whose answer is the saved permissions; the say-back and the saved plan name each one only when it is on', () => {
  const card = J('ask', 'auto');
  assert.equal(card.code, 0, card.stdout);
  assert.deepEqual(q.validateAsk(card.json), []);
  assert.deepEqual([card.json.questions.length, card.json.questions[0].multiSelect], [1, true]);
  const says = (on, text, why) => {
    assert.equal(text.includes('tick the legal checkboxes'), on.includes('terms'), `${why}: ${text}`);
    assert.equal(text.includes('answers I write'), on.includes('answers'), `${why}: ${text}`);
  };
  fresh({ ...profile, resumeText: 'x' });
  const none = record('--mode', 'auto_no_new');
  assert.deepEqual([J('profile', 'get').json.autoAllow, none.json.recorded.also], [undefined, []], 'no answer saved: neither, as sending automatically was on main');
  says([], none.json.say, 'no autoAllow');
  for (const [picks, on] of [['Keep that', ['terms']], ['Also send my answers', ['terms', 'answers']], ['Ask me about terms too', []], ['Also send my answers + Ask me about terms too', ['answers']]]) {
    fresh({ ...profile, resumeText: 'x' });
    const r = record('--mode', 'auto_no_new', '--also', card.json.also[picks]);
    assert.equal(r.code, 0, r.stdout);
    assert.deepEqual(J('profile', 'get').json.autoAllow, on, picks);
    for (const text of [r.json.say, J('start', 'status').json.plan.find((l) => l.startsWith('Applying:'))]) says(on, text, picks);
  }
  assert.deepEqual(record('--mode', 'auto_no_new').json.recorded.also, ['answers'], 'a record that does not name them keeps them');
  for (const bad of [['--mode', 'attended', '--also', 'terms'], ['--mode', 'auto_no_new', '--also', 'everything']]) assert.equal(record(...bad).code, 2, bad.join(' '));
});

test('J start record with no option or --help prints usage and saves nothing; --words with no number option is never the number\'s words', () => {
  const before = JSON.stringify([ov.loadOverlay().rules, readProfileNow()]);
  for (const args of [[], ['--help']]) {
    const r = J('start', 'record', ...args);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.json.saved, false);
    assert.match(r.json.usage, /^start record --mode/);
  }
  assert.equal(JSON.stringify([ov.loadOverlay().rules, readProfileNow()]), before, 'nothing was saved');
  // --words with no number option is not saved as the words of a positions rule
  const words = J('start', 'record', '--mode', 'attended', '--words', 'send anything that scores 80 or higher');
  assert.equal(words.code, 0, words.stdout);
  assert.equal(ov.loadOverlay().rules.some((x) => /send anything that scores/.test(x.words || '')), false, 'no rule carries a sentence about something else');
});

test('a setting the person did not name is saved as a default: where, how often, the number of jobs; their own stay theirs', () => {
  for (const x of ov.loadOverlay().rules) J('rules', 'remove', x.id);
  { const f = pathx.join(home, '.tenjin-skills', 'job-search', 'profile.json'); const cur = JSON.parse(fsx.readFileSync(f, 'utf8')); delete cur.frequency; delete cur.frequencySource; delete cur.apply; fsx.writeFileSync(f, JSON.stringify(cur)); }
  const r = J('start', 'record', '--mode', 'attended');
  assert.equal(r.code, 0, r.stdout);
  const p = readProfileNow();
  assert.deepEqual([p.frequencySource, p.apply], ['default', { where: 'employer', source: 'default' }]);
  // no number named: nothing is saved, and the limit is read from graph.json (20 in the first round, 5 after)
  assert.equal(ov.loadOverlay().rules.find((x) => x.effect === 'period_max'), undefined, 'no copy of the default is saved');
  const st0 = store.loadState();
  const at0 = ap.startAtOf(st0);
  assert.equal(Number.isNaN(at0), false, 'the first round is the one in which the start was recorded');
  assert.equal(ap.periodLimit(ov.loadOverlay(), { profile: p, now: at0, startAt: at0 }), 20, 'the first round');
  assert.equal(ap.periodLimit(ov.loadOverlay(), { profile: p, now: at0 + 3 * 86400000, startAt: at0 }), 5, 'a later round');
  // what they name is theirs, and a later call that leaves it out does not turn it into a default
  assert.equal(J('start', 'record', '--mode', 'attended', '--every', '3 hours', '--where', 'site', '--catch-up', '10', '--per-round', '3', '--words', 'ten now, three a day').code, 0);
  assert.equal(J('start', 'record', '--mode', 'fill_only').code, 0);
  const q2 = readProfileNow();
  assert.deepEqual([q2.frequency, q2.frequencySource, q2.apply], ['every_180m', 'person', { where: 'site', source: 'person' }]);
  const mine = ov.loadOverlay().rules.find((x) => x.effect === 'period_max');
  assert.deepEqual([mine.source, mine.words, mine.value.perRound], [undefined, 'ten now, three a day', 3]);
  // a contact count nobody answered is a default too
  J('contacts', 'request', '--count', 'default');
  assert.equal(ov.loadOverlay().rules.find((x) => x.effect === 'contact_count').source, 'default');
});

test('the limit with a default, a named number and a named no-limit; the consent is bound to the default and a widening fails it', () => {
  const rec = gmod.graph().search.recommended;
  const NOW2 = Date.parse('2026-12-14T10:00:00Z');
  const none = { rules: [], lessons: [] };
  // nothing saved at all: the default of graph.json, 20 in the first round and 5 after
  const start = NOW2;
  assert.equal(ap.periodLimit(none, { profile: {}, now: NOW2, startAt: start }), rec.first);
  assert.equal(ap.periodLimit(none, { profile: {}, now: NOW2 + 3 * 86400000, startAt: start }), rec.perRound);
  // a named number wins, and a named no-limit stays no limit
  assert.equal(ap.periodLimit({ rules: [{ effect: 'period_max', value: 12 }] }, { profile: {}, now: NOW2 }), 12);
  assert.equal(ap.periodLimit({ rules: [{ effect: 'period_max', value: 'none' }] }, { profile: {}, now: NOW2 }), null);
  assert.equal(ap.periodLimit({ rules: [{ effect: 'period_max', value: { catchUp: 3, perRound: 'none', at: new Date(NOW2).toISOString() } }] }, { profile: {}, now: NOW2 + 3 * 86400000 }), null);
  // the consent of a person with nothing saved shows the default as the limit, and a widening fails it
  const lim = ap.limitsOf(none);
  assert.deepEqual([lim.periodMax, lim.catchUp], [rec.perRound, rec.first]);
  const prof = { eeoText: 'x', applyMode: 'auto_no_new', places: ['Berlin'], unattended: { minScore: 0, hosts: ['*'] } };
  const st = store.emptyState();
  ap.recordConsent(st, prof, none, NOW2, 'skip');
  assert.equal(ap.consentStatus(st, prof, none).ok, true);
  const wide = { rules: [{ effect: 'period_max', value: 'none', words: 'no limit', id: 'x' }], lessons: [] };
  assert.equal(ap.loosened(st.consent.unattended.limits, ap.limitsOf(wide)), true, 'no limit is wider than the default');
  assert.equal(ap.loosened(st.consent.unattended.limits, ap.limitsOf({ rules: [{ effect: 'period_max', value: 3 }] })), false, 'a lower number is tighter');
  // the words say the default number, never "no limit"
  assert.match(q.countWords(null, 'daily', { jobs: true }), new RegExp(`up to ${rec.first} jobs now, then up to ${rec.perRound} new ones a day`));
});
