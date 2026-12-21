import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';

// The replay: states run through today's callers and through decide(), compared field by field. decide() gives today's answers, bugs included.
// CHANGES names the answers that the design changes on purpose, with its section: a later commit flips those rows, one change at a time.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/';
const D = await import(`${S}lib/decide.mjs`);
const { commands, readySheets } = await import(`${S}jobs.mjs`);
const apply = await import(`${S}lib/apply.mjs`);
const { maySubmit } = await import(`${S}lib/approval.mjs`);
const report = await import(`${S}lib/report.mjs`);
const sets = await import(`${S}lib/sets.mjs`);
const work = await import(`${S}lib/work.mjs`);
const { fitWaiting, needOf } = await import(`${S}lib/searchstate.mjs`);
const { companyTitleKey, emptyState } = await import(`${S}lib/store.mjs`);
const { fillRulesKey } = await import(`${S}lib/fillonly.mjs`);
const { collectFacts } = await import(`${S}lib/facts.mjs`);
const { prepareInCode } = await import(`${S}lib/prepare.mjs`);
const { intervalMsOf, periodStart } = await import(`${S}lib/schedule.mjs`);
const { graph } = await import(`${S}lib/graph.mjs`);
const { wantsVersion } = await import(`${S}lib/wants.mjs`);

const g = graph();
const { fit: FIT, possible: POSSIBLE } = g.judge;
const HOUR = 3600000;
const NOW = new Date(2026, 11, 16, 10).getTime(); // ten in the morning on every machine: periods are cut in local time
const ago = (ms) => new Date(NOW - ms).toISOString();
const MIN = 60000;
const FORM = ['prepared', 'apply_ready'];
const LIVE = ['reviewed', 'shortlisted', ...FORM];
const HASH = 'h-now';
const OLD = 'h-old';

// ---- today's side: what each caller answers -------------------------------------------------------------------------------------------
const dir = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
fs.mkdirSync(dir, { recursive: true });
const saved = {};
const save = (name, v) => { const t = JSON.stringify(v); if (saved[name] !== t) fs.writeFileSync(path.join(dir, name), t); saved[name] = t; };
const SAID = { waits_referral: 'waiting for your referral', approved: 'approved, applying next', waits_yes: 'waiting for your yes', to_fill: 'to be filled, not submitted', applying: 'applying next', prepared_asks: 'prepared, needs your answers', prepared: 'prepared', waits_turn: 'waiting its turn', being_written: 'being prepared: its answers are not written yet', being_prepared: 'being prepared' };
const REPORT_LISTS = { 'Planned to apply to': 'plan', 'Need your yes': 'yes', 'Ready for your yes': 'yes', 'Filled, waiting for your submit': 'filled', 'Waiting on you': 'stopped' };
// The report as the person reads it: which job is in which list, by the number in its title.
function readReport(text) {
  const lists = { plan: new Map(), yes: new Map(), filled: new Map(), stopped: new Map() };
  let list = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) list = lists[REPORT_LISTS[line.slice(3).replace(/ \(\d+\)$/, '')]] || null;
    const n = list && line.startsWith('- ') && /#(\d+)/.exec(line);
    if (n) list.set(Number(n[1]), line);
  }
  return lists;
}
const JOB_STEPS = ['new_job', 'review_due', 'open_ready', 'fill_ready', 'employer_page', 'site_ready', 'site_applied', 'prepare_due', 'apply_ready'];

function todayShared({ state, profile, overlay }) {
  save('profile.json', profile);
  save('rules.json', overlay);
  const now = NOW;
  const planned = work.plannedJobs(state, profile, overlay, now);
  const plannedKeys = new Set(planned.map((j) => j.key));
  const next = new Set(sets.nextSet(state, planned, profile, overlay).map((j) => j.key));
  const list = work.buildWorkList(state, overlay, now, profile, { groups: true, unattended: true });
  const steps = {};
  for (const i of list.items) if (JOB_STEPS.includes(i.reason) && state.jobs[i.key]) (steps[i.key] ||= []).push(i);
  const rests = Object.fromEntries(list.inventory.map((i) => [i.key, i.left ? 'left' : i.parked ? 'parked' : i.stopped ? 'stopped' : 'referral']));
  const push = work.waitingSetRaw(state);
  const shortText = report.renderReport(state, overlay, { now, profile, short: true });
  const short = readReport(shortText);
  const fullText = report.renderReport(state, overlay, { now, profile });
  const full = readReport(fullText);
  const card = new Set(readySheets(state, profile, overlay).map((r) => r.key));
  const jobs = {};
  for (const j of Object.values(state.jobs)) {
    const mine = steps[j.key] || [];
    const ready = mine.find((i) => i.reason === 'apply_ready');
    jobs[j.key] = {
      planned: plannedKeys.has(j.key),
      next: next.has(j.key),
      slot: sets.holdsSlot(state, j, profile, overlay),
      steps: mine.map((i) => i.reason),
      rests: rests[j.key] || null,
      wakes: ready ? !ready.waitsForPerson : null,
      asks: report.yesNeeded(state, profile, j, overlay),
      listed: short.yes.has(j.n),
      card: card.has(j.key),
      fullListed: full.yes.has(j.n),
      push: ['fill', 'park', 'yes'].find((k) => `${k}:${j.key}` in push) || null,
      said: short.plan.has(j.n) && j.status !== 'submitted' ? short.plan.get(j.n).split(' | ').pop() : null,
      waitsOnYou: short.stopped.has(j.n),
      filledListed: short.filled.has(j.n),
      under: apply.underFloor(j, profile),
      doubt: apply.unattendedNeedsYes(j, overlay, now),
      sendRule: apply.unattendedRuleFailure(j, profile, overlay, now),
      running: apply.inFlight(j, now),
    };
  }
  return {
    jobs,
    slots: sets.slotsTaken(state, profile, overlay), bring: list.bring, held: list.heldForPeriod,
    fitWaiting: fitWaiting(state, profile, now), need: needOf(state, profile, overlay, now),
    first: (((state.start || {}).pick || {}).shown ? work.pickShown(state) : work.pickList(state, Infinity)).map((j) => j.key),
    yoursInFull: Number(/## Apply yourself \((\d+)\)/.exec(fullText)[1]),
    yours: Number(/; (\d+) for you to apply to yourself/.exec(shortText)[1]), hidden: Number((/\n(\d+) more jobs? might fit but/.exec(shortText) || [0, 0])[1]),
  };
}

// What depends on who is there: the handout and the last check.
function todayAnswers({ state, profile, overlay }, shared, mode, filled) {
  const now = NOW;
  const jobs = {};
  for (const j of Object.values(state.jobs)) {
    const last = maySubmit(state, profile, overlay, j.key, filled, true, { now, mode });
    jobs[j.key] = { ...shared.jobs[j.key], handout: apply.jobFailure({ job: j, state, profile, overlay, mode, now }), lastCheck: last.ok ? null : last.why };
  }
  const run = (all) => { const r = apply.applyNext({ state, profile, overlay, mode, now, batchOpen: true, all, workingFolder: home }); return { refused: r.refused, handouts: r.handouts.map(({ key, dryRun, submit }) => ({ key, dryRun, submit })), queue: r.queue }; };
  return { ...shared, jobs, all: run(true), one: run(false) };
}

// ---- decide()'s side, in the same fields -----------------------------------------------------------------------------------------------
const freeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
// What a caller of decide() reads from the disk first.
function ctxOf({ state, profile, overlay }, mode, filled, open = true) {
  const jobs = Object.values(state.jobs);
  const keys = (f) => new Set(jobs.filter(f).map((j) => j.key));
  return {
    state, profile, overlay, now: NOW, limits: structuredClone(g), wants: wantsVersion(profile), turn: { mode, filled, open },
    left: keys((j) => work.stillLeft(state, j, overlay, profile)),
    noFile: keys((j) => { const f = j.resumeFile && fs.existsSync(j.resumeFile) ? j.resumeFile : profile.resumeUploadPath || profile.resumePath; return !(f && fs.existsSync(f)); }),
    factAsked: new Set(collectFacts(state).flatMap((q) => q.jobs.map((x) => x.key))),
    siteAsked: keys((j) => j.siteAskedV === work.itemVersion(j)),
  };
}
const BRINGS = ['apply_ready', 'site_ready', 'open_ready'];
function decideAnswers(world, mode, filled) {
  const ctx = freeze(ctxOf(world, mode, filled));
  const c = D.contextOf(ctx);
  const { profile } = world;
  const { bring, held } = D.brought(c);
  const main = {};
  const jobs = {};
  for (const j of Object.values(world.state.jobs)) {
    const { today: t, ...m } = D.decide(j, c);
    main[j.key] = m;
    const live = !g.terminal.includes(j.status);
    const steps = held.includes(j.key) ? t.steps.filter((s) => !BRINGS.includes(s)) : t.steps;
    jobs[j.key] = {
      planned: t.planned, next: t.next, slot: t.slot, steps, rests: t.rests, wakes: steps.includes('apply_ready') ? t.wakes : null,
      asks: t.asks, listed: t.listed, card: t.card, fullListed: t.listed && j.status === 'apply_ready',
      push: t.push,
      said: t.planned ? SAID[t.said] : null, waitsOnYou: t.waitsOnYou, filledListed: Boolean(j.fillReady) && live, 
      under: t.under, doubt: t.doubt, sendRule: t.sendRule, handout: t.handout, lastCheck: t.lastCheck, running: m.stage === 'applying' || Boolean(j.inFlight && NOW - Date.parse(j.inFlight.at) < 20 * MIN),
    };
  }
  const { need, number, sizeFrom, fitWaiting: waiting } = D.searchNeed(c);
  const vals = Object.values(world.state.jobs).map((j) => [j, D.decide(j, c).today]);
  return {
    main, heldKeys: new Set(held), jobs, all: D.handouts(c, { all: true }), one: D.handouts(c, { all: false }), slots: c.slots, bring, held: held.length,
    fitWaiting: waiting, need: { number, sizeFrom, fitWaiting: waiting, need }, first: D.pickable(c), yours: vals.filter(([, t]) => t.yours).length, yoursInFull: vals.filter(([, t]) => t.yoursInFull).length,
    hidden: profile.applyMode === 'auto_no_new' && (profile.unattended || {}).minScore === undefined ? vals.filter(([j, t]) => LIVE.includes(j.status) && j.mark === 'possible' && t.under).length : 0,
  };
}

// The main fields name the next thing that today's callers do with the job. `old` is today's side, never decide()'s own `today`.
function mainProblem(world, j, old, m, mode, heldBack) {
  const o = old.jobs[j.key];
  const form = FORM.includes(j.status);
  const at = (x) => old.all.queue.some((q) => q.key === j.key && q.reason === x);
  const out = old.all.handouts.find((h) => h.key === j.key);
  const is = (stage, reason) => m.stage === stage && m.reason === reason;
  if (!D.ACTIONS.includes(m.action) || !D.STAGES.includes(m.stage) || (m.reason !== null && !D.REASONS.includes(m.reason)) || (m.waitsFor !== null && !D.WAITS.includes(m.waitsFor))) return 'a value off the closed lists';
  // the browser
  if (Boolean(out) !== is('ready', null)) return out ? 'the browser gets it now' : 'it says ready, and the round does not hand it out';
  if (out && (m.due !== NOW || m.action !== (out.submit || (out.dryRun && !world.personSubmits(j)) ? 'send' : 'prepare'))) return 'what the browser does with it';
  for (const x of ['site_paused', 'host_busy']) if (at(x) !== is('ready', x)) return `${x} in the queue, or not`;
  if ((m.stage === 'applying') !== (form && o.running && !o.waitsOnYou && o.lastCheck !== 'already_applied' && !['applied_to_company_title_within_90_days', 'company_excluded'].includes(o.handout))) return 'it is with the browser, or not';
  // a form that is free: not running, not sent, not at rest and not the person's already. Its reason is the handout's.
  const free = form && !['left', 'sent_unknown', 'applying'].includes(m.stage) && !j.fillReady && !j.openedAt && !j.siteShownAt && !o.steps.some((x) => ['site_ready', 'open_ready'].includes(x));
  if (free && o.handout && !heldBack && !(o.waitsOnYou ? j.parked.reasons.includes(m.reason) || m.reason === 'stopped' : o.handout === 'sheet_not_checked' && j.awaitingApproval ? m.reason === 'needs_facts' : m.reason === o.handout)) return `the handout says ${o.handout}`;
  if (free && !o.handout && old.all.refused && m.reason !== old.all.refused) return `the round is refused: ${old.all.refused}`;
  // the person
  if (o.waitsOnYou && j.status !== 'submitted' && o.rests !== 'left' && m.waitsFor !== 'person') return 'the report says it waits on the person';
  if (o.filledListed && !j.submitNow && form && !['left', 'applying', 'sent_unknown'].includes(m.stage) && m.waitsFor !== 'person') return 'a filled form waits for the person';
  if (['left', 'applying', 'sent_unknown', 'sent', 'stopped'].includes(m.stage) || o.waitsOnYou || j.fillReady) return null;
  // the work list: its steps before a form
  const has = (x) => o.steps.includes(x);
  if ((has('site_ready') || has('open_ready')) && m.waitsFor !== 'person') return 'its page is the person\'s to open';
  if (form) return null;
  if (has('employer_page') && m.reason !== 'page_lookup' && m.waitsFor !== 'person') return 'its page is looked up';
  if (has('prepare_due') && !(m.due === NOW && ['needs_form', 'needs_writing'].includes(m.stage)) && !has('site_applied')) return 'its form is prepared now';
  if (j.status === 'reviewed' && has('review_due') && m.waitsFor !== 'person' && !['review_due', 'page_lookup'].includes(m.reason)) return 'its verdict is out of date';
  if (j.status === 'new' && (m.waitsFor === 'model') !== o.steps.length > 0) return 'it is read, or not';
  if (o.next && !['needs_form', 'review_due', 'page_lookup'].includes(m.reason) && m.waitsFor !== 'person') return 'it goes into the next set';
  if (m.reason === 'no_apply_link' && o.planned) return 'it has a way to apply';
  if (m.reason === 'period_max' && m.due !== null && !heldBack) return 'no period frees it';
  return null;
}

// ---- the answers the design changes on purpose ------------------------------------------------------------------------------------------
// `is` finds the rows of the generated table; every entry must find some.
const CHANGES = [
  { section: '4.2, 9.3', later: 'a job the person picked is prepared and waits for a yes', today: 'it goes out by itself, past the place, level and score rules', is: ({ j, o, w, mode }) => mode === 'unattended' && w.profile.applyMode === 'auto_no_new' && j.kept && o.handout === null && FORM.includes(j.status) && (j.placeFit !== 'yes' || j.mark !== 'fit') },
  { section: '5.3, 8.1', later: 'a job over the floor the person stated goes out after every check', today: 'a possible job never does, whatever their floor', is: ({ o }) => o.handout === 'possible_job' },
  { section: '5.4', later: 'a place or level that is not a yes is shown with the reason', today: 'it is prepared, then stopped with a code, and nobody asks', is: ({ o, m }) => ['place_not_in_rules', 'level_excluded'].includes(o.handout) && m.stage === 'waits_person' && !o.asks },
  { section: '5.4', later: 'a job a warning holds is shown with the reason', today: 'it is prepared and waits for a yes', is: ({ o, m }) => m.reason === 'warning_blocks_unattended' && o.handout === m.reason },
  { section: '5.5, 8.1', later: 'drafts that wait for a yes fill the review room, so no search runs for them', today: 'possible drafts do not count, so a search looks for more', is: ({ j, o, w }) => w.profile.applyMode !== 'open_only' && j.mark === 'possible' && o.listed && !j.kept },
  { section: '5.5, 8.1', later: 'a job a warning holds is no work on hand for a send', today: 'it counts, so the search stops short', is: ({ j, w, counted }) => w.profile.applyMode === 'auto_no_new' && counted && (j.holdWarnings || []).length > 0 && FORM.includes(j.status) },
  { section: '9.3', later: 'Find the jobs prepares nothing', today: 'its planned jobs are written up', is: ({ o, w }) => w.profile.applyMode === 'open_only' && o.next },
  { section: '9.3', later: 'with a yes for each job, a draft starts at a strong match', today: 'a possible job is drafted too', is: ({ j, o, w }) => (w.profile.applyMode || 'attended') === 'attended' && j.mark === 'possible' && !j.kept && o.next },
  { section: '9.2 step 4', later: 'the level is the reader\'s verdict', today: 'a level word inside another word counts ("intern" in "Internal")', is: ({ j, o }) => o.sendRule === 'level_excluded' && /Internal/.test(j.title) && !/Staff/.test(j.title) },
  { section: '5.2, 5.5', later: 'the number for a period caps sends only', today: 'it also caps the plan and the lookups', is: ({ j, m }) => j.status === 'reviewed' && m.stage === 'judged' && m.reason === 'period_max' },
  { section: '5.4', later: 'the person is asked whether it went out', today: 'the report still says it is next, for ever', is: ({ m }) => m.stage === 'sent_unknown' && m.waitsFor === null },
  { section: '4.2', later: 'a company the person rules out is skipped at once', today: 'its form is prepared first', is: ({ o, sees }) => o.next && sees.excluded },
];
const hits = new Map(CHANGES.map((c) => [c, 0]));
const seen = { reasons: new Set(), stages: new Set(), actions: new Set(), handouts: new Set(), lastChecks: new Set(), rules: new Set() };

const TURNS = ['attended', 'unattended'];
function compare(world, filled, label) {
  const copy = structuredClone({ state: world.state, profile: world.profile, overlay: world.overlay });
  const shared = todayShared(copy);
  return TURNS.reduce((n, mode) => n + compareTurn(world, todayAnswers(copy, shared, mode, filled), mode, filled, label), 0);
}
function compareTurn(world, old, mode, filled, label) {
  const { main, heldKeys, ...mine } = decideAnswers(world, mode, filled);
  const show = (k) => `${label}, ${mode}\nprofile ${JSON.stringify(world.profile)}\nrules ${JSON.stringify(world.overlay)}${k ? `\njob ${JSON.stringify(world.state.jobs[k])}\nyes ${JSON.stringify(world.state.approvals[k])}` : ''}`;
  for (const [k, o] of Object.entries(old.jobs)) {
    for (const f of Object.keys(o)) if (!same(o[f], mine.jobs[k][f])) assert.deepEqual({ [f]: mine.jobs[k][f] }, { [f]: o[f] }, `${f}\n${show(k)}`);
    const bad = mainProblem(world, world.state.jobs[k], old, main[k], mode, heldKeys.has(k));
    if (bad) assert.fail(`${bad}: ${JSON.stringify(main[k])}\n${JSON.stringify(o)}\n${show(k)}`);
    const row = { j: world.state.jobs[k], o, m: main[k], w: world, mode, counted: old.fitWaiting > 0 && FIT_COUNTS(world, k), sees: { excluded: world.excluded(world.state.jobs[k]) } };
    for (const c of CHANGES) if (c.is(row)) hits.set(c, hits.get(c) + 1);
    seen.reasons.add(main[k].reason); seen.stages.add(main[k].stage); seen.actions.add(main[k].action); seen.handouts.add(o.handout); seen.lastChecks.add(o.lastCheck); seen.rules.add(o.sendRule);
  }
  for (const f of ['all', 'one', 'slots', 'bring', 'held', 'first', 'fitWaiting', 'need', 'yours', 'yoursInFull', 'hidden']) if (!same(old[f], mine[f])) assert.deepEqual({ [f]: mine[f] }, { [f]: old[f] }, `${f}\n${show()}`);
  return Object.keys(old.jobs).length;
}
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const FIT_COUNTS = (world, k) => fitWaiting({ ...world.state, jobs: { [k]: world.state.jobs[k] } }, world.profile, NOW) === 1;

// ---- the states -------------------------------------------------------------------------------------------------------------------------
// A seeded random source (mulberry32), so a failure repeats: the message names the seed.
const rng = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const EXCLUDED = { id: 'x', effect: 'exclude_company', value: { name: 'Meta', aliases: ['Facebook'], domains: ['meta.test'] }, words: 'never Meta' };
const FILL_THERE = { id: 'f', effect: 'fill_only', value: { name: 'Stripe', aliases: [], domains: [] }, words: 'only fill at Stripe' };
const COMPANIES = { plain: 'Acme', near: 'Meta Platforms', excluded: 'Meta', nearFill: 'Stripe Payments', fill: 'Stripe', referral: 'Refer Co', referralMaybe: 'Refer Co Labs', lesson: 'Lesson Co' };
const SCORES = [[POSSIBLE - 1, 'possible'], [POSSIBLE, 'possible'], [FIT - 1, 'possible'], [FIT, 'fit'], [FIT + 12, 'fit'], [null, null]];
const scored = ([fit, mark]) => (fit === null ? {} : { fit, mark });
let counter = 0;
const board = (n, token = `co${n}`) => ({ url: `https://boards.greenhouse.io/${token}/jobs/${n}`, system: 'greenhouse', token, jobId: String(n), source: 'apply_link' });
function jobOf(over = {}) {
  const n = ++counter;
  const url = `https://boards.greenhouse.io/co${n}/jobs/${n}`;
  return { key: url, url, n, title: `${over.level || 'Software'} Engineer #${n}`, company: 'Acme', city: 'Berlin', hash: 'h1', status: 'apply_ready', warnings: [], parked: null, employerPosting: board(n), reviewedHash: 'h1', placeFit: 'yes', firstSeen: ago(50 * HOUR), sheet: sheetOf(), ...over, level: undefined };
}
const sheetOf = (over = {}) => ({ hash: HASH, passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label: 'First name', value: 'Sam', tag: 'fact' }], ...over });
function worldOf(jobs, { profile = {}, rules = [], lessons = [], state = {} } = {}) {
  const overlay = { rules, lessons };
  const s = { ...emptyState(), ...state, jobs: Object.fromEntries(jobs.map((j) => [j.key, j])) };
  const wants = (save('profile.json', profile), wantsVersion(profile));
  for (const j of jobs) if (j.wantsFor === undefined && (typeof j.fit === 'number' || j.mark)) j.wantsFor = wants;
  // a "leave it" that still holds, and a site question already asked about this version of the job
  for (const j of jobs) { if (j.left && j.left.inputs === 'now') j.left = { ...j.left, inputs: work.inputsHash(s, j, overlay, profile, j.left.reason) }; if (j.siteAskedV === 'now') j.siteAskedV = work.itemVersion(j); }
  const named = (j, r) => [r.value.name, ...(r.value.aliases || [])].includes(j.company);
  return {
    state: s, profile, overlay,
    excluded: (j) => rules.includes(EXCLUDED) && named(j, EXCLUDED),
    personSubmits: (j) => Boolean(j.fillOnly) || (!(j.submitNow && j.submitNow.sheetHash === j.sheet.hash && j.submitNow.fillRules === fillRulesKey(overlay)) && (profile.applyMode === 'fill_only' || rules.some((r) => r.effect === 'fill_only' && (r.value === true || r.value === 'all' || named(j, r))))),
  };
}
const MODES = [undefined, 'attended', 'fill_only', 'open_only', 'auto_no_new'];
const ANSWERED = { referralList: { answeredAt: ago(100 * HOUR), words: 'none' } };
const SEND_ON = { consent: { unattended: { at: ago(90 * HOUR) }, dryRun: { records: [], confirmedAt: ago(80 * HOUR) } } };
const product = (lists) => lists.reduce((rows, l) => rows.flatMap((r) => l.map((x) => [...r, x])), [[]]);

test('decide() answers as today for every mix of mode, floor, score, pick, place, level, warning, company and yes', (t) => {
  let rows = 0;
  const cells = product([SCORES.slice(0, 5), [false, true], ['yes', 'no', null], ['Software', 'Staff'], [{}, { warnings: ['stealth'], holdWarnings: ['stealth'] }, { warnings: ['injection_suspected'] }], ['plain', 'near', 'excluded', 'nearFill', 'fill'], [null, HASH, OLD]]);
  for (const mode of MODES.slice(1)) for (const floor of mode === 'auto_no_new' ? [undefined, POSSIBLE] : [undefined]) {
    const profile = { ...(mode ? { applyMode: mode } : {}), ...ANSWERED, unattended: { excludeLevels: ['staff'], ...(floor === undefined ? {} : { minScore: floor }) } };
    for (let i = 0; i < cells.length; i += 96) {
      const approvals = {};
      const jobs = cells.slice(i, i + 96).map(([score, kept, placeFit, level, warning, company, yes]) => {
        const j = jobOf({ ...scored(score), ...(kept ? { kept } : {}), placeFit, level, ...warning, company: COMPANIES[company] });
        if (yes) approvals[j.key] = { sheetHash: yes, at: ago(HOUR) };
        return j;
      });
      const world = worldOf(jobs, { profile, rules: [EXCLUDED, FILL_THERE, { id: 'p', effect: 'period_max', value: 'none', words: 'all' }], state: { ...SEND_ON, approvals } });
      rows += compare(world, HASH, `product ${mode}, floor ${floor}, cells ${i}`);
    }
  }
  t.diagnostic(`${rows} rows`);
});

// One random state: settings, records and jobs that a person's use can leave. A yes can be older than its form: `J sheet build` changes the
// form and keeps the yes.
function randomWorld(seed) {
  const r = rng(seed);
  const pick = (...l) => l[Math.floor(r() * l.length)];
  const some = (p, v, other) => (r() < p ? (typeof v === 'function' ? v() : v) : other);
  const mode = pick(...MODES, 'auto_no_new', 'auto_no_new', 'attended');
  const auto = mode === 'auto_no_new';
  const rules = [EXCLUDED, FILL_THERE, some(0.1, { id: 'fa', effect: 'fill_only', value: pick(true, 'all'), words: 'fill all' }),
    some(0.7, () => ({ id: 'p', effect: 'period_max', words: 'n', value: pick('none', 'none', 1, 3, 6, { catchUp: 4, perRound: 2, at: ago(HOUR) }, { catchUp: 4, perRound: 2, at: ago(400 * HOUR) }, { catchUp: 2, perRound: 'none', at: ago(400 * HOUR) }, { catchUp: null, perRound: 3 }, { perDay: 2 }) }))].filter(Boolean);
  const profile = {
    ...(mode ? { applyMode: mode } : {}), search: { role: 'software engineer' }, places: ['Berlin'],
    unattended: { ...some(0.5, () => ({ minScore: pick(POSSIBLE, POSSIBLE + 15, FIT, FIT + 10) }), {}), ...some(0.3, () => ({ hosts: pick(['*'], ['greenhouse'], ['lever']) }), {}), ...some(0.5, { excludeLevels: ['staff', 'intern'] }, {}) },
    ...some(0.5, () => ({ autoAllow: pick([], ['terms'], ['terms', 'answers']) }), {}), ...some(0.6, () => ({ apply: { where: pick('employer', 'site', 'ask'), source: 'person' } }), {}),
    ...some(0.4, () => ({ frequency: pick('weekly', 'twice_daily', 'every_180m', 'every_2880m') }), {}), ...some(0.7, ANSWERED, {}),
    referrals: { 'refer co': { company: 'Refer Co', status: pick('pending', 'pending', 'in', 'without') } },
    ...some(0.1, { resumeThin: true }, {}), ...some(0.3, () => ({ resumeSource: 'file', resumePath: pick(path.join(home, 'gone.pdf'), import.meta.filename) }), {}),
  };
  const state = {
    consent: { unattended: some(0.85, { at: ago(90 * HOUR) }, null), dryRun: { records: [], confirmedAt: some(0.7, ago(80 * HOUR), null) } },
    start: { ...some(0.7, () => ({ firstAt: ago(pick(1, 400) * HOUR) }), {}), ...some(0.5, () => ({ pick: pick({ status: 'pending' }, { status: 'pending', shownAt: ago(2 * HOUR) }, { status: 'pending', shownAt: ago(400 * HOUR) }, { status: 'done', shownAt: ago(30 * HOUR), doneAt: ago(29 * HOUR) }, { status: 'done', doneAt: ago(29 * HOUR) }) }), {}) },
    stops: some(0.4, () => [{ kind: pick('captcha', 'captcha', 'login'), at: ago(pick(5, g.captchaPauseMinutes - 1, g.captchaPauseMinutes, 60) * MIN), url: pick('https://boards.greenhouse.io/x/jobs/1', 'https://jobs.lever.co/x/1', 'https://careers.own.test/1') }], []),
    handouts: Array.from({ length: Math.floor(r() * 5) }, () => ({ key: 'k', counted: r() < 0.8, at: ago(pick(1, 1, 400) * HOUR) })),
    search: { boards: [], seq: 0, history: some(0.3, () => [{ at: ago(pick(1, 400) * HOUR) }], []), rounds: [] },
    approvals: {}, applications: [], shownApprove: { sheets: {} },
  };
  const lessons = some(0.4, () => [{ id: 'l', effect: 'company_attended', subject: 'lesson co', expires: new Date(NOW + pick(-1, 1) * HOUR).toISOString() }], []);
  const jobs = Array.from({ length: 1 + Math.floor(r() * 14) }, () => {
    const status = pick('new', 'reviewed', 'reviewed', 'reviewed', 'shortlisted', 'prepared', 'prepared', 'apply_ready', 'apply_ready', 'apply_ready', 'apply_ready', 'submitted', 'skipped', 'closed', 'stopped');
    const form = FORM.includes(status) || status === 'submitted';
    const j = jobOf({ status, company: some(0.45, () => pick(...Object.values(COMPANIES)), 'Acme'), level: some(0.25, () => pick('Staff', 'Internal Tools'), 'Software'), placeFit: pick('yes', 'yes', 'yes', 'no', 'unsure', null) });
    if (status !== 'new') Object.assign(j, scored(some(0.08, [FIT, undefined], pick(...SCORES.slice(0, 5), SCORES[3], SCORES[4]))));
    else j.reviewedHash = some(0.3, () => pick('h0', 'h1'), undefined); // the posting changed, or `J import undo` put it back
    if (status !== 'new' && r() < 0.6) j.checkedAt = ago(pick(1, 29.5, 40, 500) * HOUR);
    if (r() < 0.2 && status !== 'new') j.kept = true;
    if (r() < 0.1) Object.assign(j, pick({ warnings: ['stealth'], holdWarnings: ['stealth'] }, { warnings: ['injection_suspected'] }, { warnings: ['odd pay'] }));
    if (r() < 0.05) j.reviewAgain = true;
    if (r() < 0.05) j.wantsFor = 'older';
    if (r() < 0.05) j.employerWebsite = 'https://www.meta.test';
    // where it is applied to
    const page = some(0.35, () => pick('none', 'shared', 'lever', 'ashby', 'own', 'denied', 'http'), 'board');
    if (page === 'none' && status !== 'submitted') { j.employerPosting = null; j.url = pick(j.url, `https://www.linkedin.com/jobs/view/${j.n}`); if (r() < 0.3) j.applyLinks = [`https://careers.own.test/${j.n}`]; }
    if (page === 'shared') j.employerPosting = board(j.n, 'shared');
    if (page === 'lever') j.employerPosting = { url: `https://jobs.lever.co/acme/${j.n}`, system: 'lever', token: null, jobId: null };
    if (page === 'ashby') j.employerPosting = { url: `https://jobs.ashbyhq.com/acme/${j.n}`, system: 'ashby', token: 'acme', jobId: String(j.n) };
    if (page === 'own') j.employerPosting = { url: `https://careers.own.test/${j.n}`, system: 'employer_site', token: null, jobId: null };
    if (page === 'denied') { j.employerPosting = { url: `https://www.linkedin.com/jobs/view/${j.n}`, system: 'employer_site', token: null, jobId: null }; j.url = j.employerPosting.url; }
    if (page === 'http') j.employerPosting = { url: `http://careers.own.test/${j.n}`, system: 'employer_site', token: null, jobId: null };
    if (r() < 0.2) j.siteLinks = [{ site: 'LinkedIn', url: 'https://www.linkedin.com/jobs/view/1' }];
    if (r() < 0.08) j.applyVia = pick('employer', 'site');
    if (r() < 0.04) j.marketplace = true;
    if (r() < 0.08) j.lookup = pick({ kind: 'login' }, { kind: 'login', done: 'link' }, { kind: 'login', done: 'none' });
    // the form
    if (!form) { j.sheet = some(status === 'shortlisted' ? 0.4 : 0.05, () => sheetOf({ passed: false }), null); j.questions = some(0.5, [], undefined); if (r() < 0.3) j.questionsTried = true; if (r() < 0.3) { j.needsWriting = true; if (r() < 0.4) j.drafts = { 'Why us?': 'Because.' }; } } else {
      const kind = some(0.35, () => pick('open', 'asks', 'asks', 'eeo', 'upload', 'writing', 'history', 'twice', 'none'), 'ok');
      if (kind === 'none') j.sheet = null;
      if (kind === 'open') j.sheet = sheetOf({ passed: false });
      if (kind === 'asks') { j.sheet = sheetOf({ passed: false, unanswered: [{ label: 'Notice period', factKey: 'notice_period' }] }); if (status === 'prepared') { j.awaitingApproval = true; j.missingFacts = ['notice_period']; } }
      if (kind === 'twice') j.sheet.fields.push({ label: 'LinkedIn', value: 'x', tag: 'fact' }, { label: 'LinkedIn', value: 'x', tag: 'fact' }); // the board's own question and the employer's
      if (kind === 'asks' && status === 'prepared' && r() < 0.3) j.sheet = null; // a new page for the job clears its form
      if (kind === 'eeo') j.sheet = sheetOf({ eeoMissing: true });
      if (kind === 'upload') j.sheet.fields.push({ label: 'Resume', value: 'cv.pdf', tag: 'upload' });
      if (kind === 'writing') j.sheet.fields.push({ label: 'Why us?', value: 'Because.', tag: 'new_writing' });
      if (kind === 'history') j.sheet.fields.push({ label: 'Work history with job titles', value: 'x', tag: 'fact' });
      if (r() < 0.35) state.approvals[j.key] = { sheetHash: pick(HASH, HASH, OLD), at: ago(HOUR) };
      if (r() < 0.2) state.shownApprove.sheets[j.key] = HASH;
      if (r() < 0.2) j.approvalShown = { hash: HASH, at: ago(HOUR) };
    }
    if (r() < 0.15) { const why = pick(['captcha'], ['login'], ['needs_facts'], ['referral_pending'], ['fill_problem', 'referral_pending'], ['place_not_in_rules'], ['where_needs_answer'], ['timeout']); if (why[0] === 'needs_facts' && j.sheet) j.sheet = sheetOf({ passed: false, unanswered: [{ label: 'Notice period', factKey: 'notice_period' }] }); j.parked = { key: `${j.key}@h1`, reasons: why }; }
    if (r() < 0.05) j.noChromeTools = true;
    // the browser
    if (form && r() < 0.2) j.fillReady = { at: ago(HOUR), ...some(0.3, { captcha: true }, {}) };
    if (j.sheet && form && r() < (j.fillReady ? 0.5 : 0.03)) j.submitNow = { sheetHash: pick(HASH, HASH, OLD), fillRules: pick(fillRulesKey({ rules }), 'older') };
    if (form && r() < 0.1) j.fillOnly = true;
    if (form && r() < 0.35) j.inFlight = { at: ago(pick(5, 19, 20, 25) * MIN), mode: pick('attended', 'unattended', 'unattended'), submit: r() < 0.7, sheetHash: pick(HASH, HASH, OLD, undefined) };
    if (form && r() < 0.08) j.mayAt = ago(5 * MIN);
    if (form && r() < 0.05) j.readbackBad = { hash: pick(HASH, OLD) };
    if (r() < 0.06) j.openedAt = ago(HOUR);
    if (r() < 0.06) { j.siteShownAt = ago(HOUR); if (r() < 0.5) j.siteAskedV = 'now'; }
    if (r() < 0.25) j.broughtAt = ago(pick(1, 400) * HOUR);
    if (r() < 0.08) j.left = { reason: pick('low_score', 'no_match', 'sign_in'), inputs: pick('now', 'older') };
    // the ledger
    if (status === 'submitted' || r() < 0.03) state.applications.push({ key: j.key, companyKey: companyTitleKey(j), at: ago(HOUR) });
    if (r() < 0.05) state.applications.push({ key: 'https://elsewhere.test/1', companyKey: companyTitleKey(j), at: ago(pick(g.unattendedWindow.duplicateDays - 1, g.unattendedWindow.duplicateDays, g.unattendedWindow.duplicateDays + 1) * 24 * HOUR), ...some(0.5, { source: 'import', importId: 'i1' }, {}) });
    return j;
  });
  if (state.start.pick && state.start.pick.shownAt && r() < 0.5) state.start.pick.shown = jobs.slice(0, 3).map((j) => j.key).concat('gone');
  if (auto && r() < 0.6) state.consent.dryRun.records.push({ key: pick(...jobs).key });
  return worldOf(jobs, { profile, rules, lessons, state });
}
const STATES = Number(process.env.DECIDE_STATES || 1200);
const SEED = Number(process.env.DECIDE_SEED || 1);
test('decide() answers as today for random states: ways to apply, forms, stops, filled forms, referrals, periods, pauses and jobs in the browser', (t) => {
  let rows = 0;
  const { recommended } = g.search;
  const counts = { setSize: g.prepare.setSize, first: recommended.first, perRound: recommended.perRound, pause: g.captchaPauseMinutes, days: g.unattendedWindow.duplicateDays };
  const setCounts = (v) => { g.prepare.setSize = v.setSize; recommended.first = v.first; recommended.perRound = v.perRound; g.captchaPauseMinutes = v.pause; g.unattendedWindow.duplicateDays = v.days; };
  for (let i = 0; i < STATES; i++) {
    // each third state has other default counts, small enough to matter: a count written into decide() shows here
    setCounts(i % 3 ? counts : { setSize: 2, first: 4, perRound: 1, pause: 7, days: 30 });
    try { rows += compare(randomWorld(SEED + i), i % 5 ? HASH : OLD, `seed ${SEED + i}`); } finally { setCounts(counts); }
  }
  t.diagnostic(`${STATES} states, ${rows} rows`);
});

// The end of a long list of checks is rare in a random state. These start from a form that may be sent now, and break up to three things.
const NEARLY = [
  (w) => { w.job.status = 'shortlisted'; }, (w) => { w.job.status = 'submitted'; }, (w) => { w.apps.push({ key: w.job.key, companyKey: 'x', at: ago(HOUR) }); },
  (w) => { w.apps.push({ key: 'k2', companyKey: companyTitleKey(w.job), at: ago((g.unattendedWindow.duplicateDays - 1) * 24 * HOUR) }); },
  (w) => { w.profile.applyMode = 'attended'; }, (w) => { w.profile.applyMode = 'open_only'; }, (w) => { w.profile.applyMode = 'fill_only'; }, (w) => { w.job.fillOnly = true; },
  (w) => { w.job.siteLinks = [{ url: 'https://www.linkedin.com/jobs/view/1' }]; w.profile.apply = { where: 'ask', source: 'person' }; }, (w) => { w.job.siteLinks = [{ url: 'https://www.linkedin.com/jobs/view/1' }]; w.job.applyVia = 'site'; },
  (w) => { w.job.parked = { key: 'k', reasons: ['captcha'] }; }, (w) => { w.job.parked = { key: 'k', reasons: ['referral_pending'] }; }, (w) => { w.job.noChromeTools = true; },
  (w) => { w.job.sheet.passed = false; }, (w) => { w.job.sheet.hash = OLD; }, (w) => { w.job.sheet.eeoMissing = true; }, (w) => { w.job.sheet.fields.push({ label: 'Why us?', value: 'x', tag: 'new_writing' }); }, (w) => { w.profile.autoAllow = ['answers']; },
  (w) => { w.job.readbackBad = { hash: HASH }; }, (w) => { w.job.mayAt = ago(MIN); }, (w) => { w.job.inFlight = null; }, (w) => { w.job.inFlight.sheetHash = OLD; }, (w) => { w.job.inFlight.mode = 'attended'; }, (w) => { w.job.inFlight.submit = false; }, (w) => { w.job.inFlight.at = ago(25 * MIN); },
  (w) => { w.job.company = 'Meta'; }, (w) => { w.job.company = 'Meta Platforms'; }, (w) => { w.job.company = 'Refer Co'; }, (w) => { w.job.company = 'Lesson Co'; }, (w) => { w.job.reviewAgain = true; }, (w) => { delete w.profile.referralList; },
  (w) => { w.consent.unattended = null; }, (w) => { w.consent.dryRun.confirmedAt = null; }, (w) => { w.profile.unattended.hosts = ['lever']; }, (w) => { w.job.warnings = ['injection_suspected']; }, (w) => { w.job.placeFit = 'unsure'; },
  (w) => { w.profile.unattended.excludeLevels = ['software']; }, (w) => { w.profile.unattended.minScore = FIT + 13; }, (w) => { w.job.fit = FIT - 1; w.job.mark = 'possible'; w.profile.unattended.minScore = POSSIBLE; }, (w) => { delete w.job.mark; w.profile.unattended.minScore = POSSIBLE; }, (w) => { w.job.kept = true; },
  (w) => { w.counted -= 1; }, (w) => { w.counted += 1; }, (w) => { w.counted += 1; }, (w) => { delete w.yes; }, (w) => { w.yes = { sheetHash: OLD }; },
];
function nearlySent(i) {
  const r = rng(SEED + 70000 + i);
  const w = { job: jobOf({ fit: FIT + 12, mark: 'fit', inFlight: { at: ago(5 * MIN), mode: 'unattended', submit: true, sheetHash: HASH } }), apps: [], counted: 3, yes: { sheetHash: HASH }, profile: { applyMode: 'auto_no_new', ...ANSWERED, unattended: {}, referrals: { 'refer co': { company: 'Refer Co', status: 'pending' } } }, consent: structuredClone(SEND_ON.consent) };
  for (let n = i % 4; n > 0; n--) { const f = NEARLY[Math.floor(r() * NEARLY.length)]; if (w.job.inFlight || !/inFlight/.test(f)) f(w); }
  return worldOf([w.job], { profile: w.profile, rules: [EXCLUDED, { id: 'p', effect: 'period_max', value: 3, words: 'three' }], lessons: [{ id: 'l', effect: 'company_attended', subject: 'lesson co', expires: new Date(NOW + HOUR).toISOString() }], state: { consent: w.consent, applications: w.apps, approvals: w.yes ? { [w.job.key]: w.yes } : {}, handouts: Array.from({ length: w.counted }, () => ({ key: 'k', counted: true, at: ago(MIN) })) } });
}
test('decide() answers as today for a form that may be sent now, with up to three things wrong', (t) => {
  let rows = 0;
  for (let i = 0; i < 1500; i++) rows += compare(nearlySent(i), HASH, `nearly sent ${i}`);
  // with no batch open, nothing is handed out and the last check passes nothing
  const { state, profile, overlay } = nearlySent(0);
  const [job] = Object.values(state.jobs);
  const c = D.contextOf(ctxOf({ state, profile, overlay }, 'unattended', HASH, false));
  assert.equal(D.decide(job, c).today.lastCheck, maySubmit(state, profile, overlay, job.key, HASH, false, { now: NOW, mode: 'unattended' }).why);
  assert.equal(D.handouts(c).refused, apply.applyNext({ state, profile, overlay, mode: 'unattended', now: NOW, batchOpen: false, workingFolder: home }).refused);
  t.diagnostic(`${rows} rows`);
});

test('decide() answers as today for several ready forms at once: the room, the preview, one board at a time and a paused site', (t) => {
  let rows = 0;
  const reasons = new Set();
  for (const [mode, number, counted, previewDone, paused] of product([['auto_no_new', 'attended', 'fill_only'], [1, 2, 3, 6, 'none'], [0, 1, 2], [true, false], [false, true]])) {
    // the first two share a company board, and one is on another site
    const jobs = [70, 90, 80, 85, 75].map((fit, i) => { const j = jobOf({ fit: Math.max(fit, FIT), mark: 'fit', company: `Co ${i}` }); j.employerPosting = i === 4 ? { url: `https://jobs.lever.co/co/${j.n}`, system: 'lever', token: 'co', jobId: String(j.n) } : board(j.n, i < 2 ? 'same' : undefined); return j; });
    const world = worldOf(jobs, { profile: { applyMode: mode, ...ANSWERED }, rules: [{ id: 'p', effect: 'period_max', value: number, words: 'n' }], state: {
      consent: { ...SEND_ON.consent, dryRun: { records: [], confirmedAt: previewDone ? ago(80 * HOUR) : null } }, approvals: Object.fromEntries(jobs.map((j) => [j.key, { sheetHash: HASH }])),
      handouts: Array.from({ length: counted }, () => ({ key: 'k', counted: true, at: ago(MIN) })), stops: paused ? [{ kind: 'captcha', at: ago(MIN), url: 'https://jobs.lever.co/x/1' }] : [] } });
    rows += compare(world, HASH, `several ready: ${[mode, number, counted, previewDone, paused]}`);
    const c = D.contextOf(ctxOf(world, 'unattended', HASH));
    if (mode === 'auto_no_new') for (const j of jobs) reasons.add(D.decide(j, c).reason);
  }
  assert.deepEqual([...reasons].map(String).sort(), ['host_busy', 'null', 'period_max', 'site_paused', 'test_form_waits']);
  t.diagnostic(`${rows} rows`);
});

test('decide() reads no file and no clock, and one job alone gets the same answer as with its shared context', (t) => {
  const worlds = Array.from({ length: 40 }, (_, i) => { const w = randomWorld(SEED + 9000 + i); return [w, freeze(ctxOf(w, TURNS[i % 2], HASH))]; });
  const before = worlds.map(([w, ctx]) => { const c = D.contextOf(ctx); return Object.values(w.state.jobs).map((j) => D.decide(j, c)); });
  t.mock.timers.enable({ apis: ['Date'], now: NOW + 5000 * HOUR });
  for (const f of ['readFileSync', 'existsSync', 'statSync']) t.mock.method(fs, f, () => { throw new Error(`decide() called fs.${f}`); });
  const again = worlds.map(([w, ctx]) => Object.values(w.state.jobs).map((j) => D.decide(j, ctx)));
  t.mock.reset();
  t.mock.timers.reset();
  assert.deepEqual(again, before);
});

test('the next period is the first time that starts one, also when the clocks change', (t) => {
  const { TZ } = process.env;
  t.after(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ; });
  const world = worldOf([jobOf({})], {});
  const often = ['daily', 'twice_daily', 'weekly', ...[60, 72, 90, 300, 720, 1380, 2880, 3360].map((m) => `every_${m}m`)];
  let shorter = 0;
  for (const zone of ['America/New_York', 'UTC']) {
    process.env.TZ = zone;
    for (const day of ['2027-03-13', '2027-03-14', '2026-10-31', '2026-11-01']) for (const frequency of often) {
      const from = Date.parse(`${day}T05:00:00Z`);
      const starts = new Set();
      for (let x = from; x < from + 9 * 24 * HOUR; x += 6 * MIN) starts.add(periodStart(x, frequency));
      for (let now = from; now < from + 24 * HOUR; now += HOUR / 2) {
        const next = [...starts].find((x) => x > now);
        const c = D.contextOf({ ...ctxOf({ ...world, profile: { ...world.profile, frequency } }, 'attended', HASH), now });
        assert.equal(c.nextPeriod, next, `${zone} ${frequency} ${new Date(now).toISOString()}`);
        if (next - periodStart(now, frequency) < intervalMsOf(frequency)) shorter++;
      }
    }
  }
  assert.ok(shorter > 0);
});

// Two answers live only inside the commands: which refusals `J apply next` stores as a stop, and when `J approve` takes no yes.
// The commands run here in this process, on the same random states, with the clock held.
test('decide() answers as the commands do: the stops a round stores, and a yes on the board or in the chat', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  // A command prints its answer as text; the test runner's own messages are bytes and go through.
  const { write } = process.stdout;
  let said = '';
  const J = async (name, pos, flags) => {
    process.stdout.write = (x, ...rest) => (typeof x === 'string' ? Boolean(said = x) : write.call(process.stdout, x, ...rest));
    try { await commands[name](pos, flags); } finally { process.stdout.write = write; process.exitCode = undefined; }
    return JSON.parse(said);
  };
  const put = (world, batch) => { delete saved['state.json']; save('state.json', { ...world.state, batch }); save('profile.json', world.profile); save('rules.json', world.overlay); };
  const stops = (j) => (j.parked ? j.parked.reasons : null);
  const CHAT = [[/is on a job site and on an employer site/, 'where'], [/has no complete sheet yet/, 'sheet'], [/the sheet changed after it was shown/, 'changed'], [/is not filled and waiting/, 'not_filled']];
  const chatWhy = (a) => (a.error ? a.why || (CHAT.find(([re]) => re.test(a.error)) || [0, a.error])[1] : null);
  const at = ago(MIN);
  const kept = { stored: new Set(), waits: new Set() };
  const round = async (world, label) => {
    for (const mode of TURNS) {
      put(world, { mode, openedAt: at, touchedAt: at });
      await J('apply', ['next'], { all: true, unattended: mode === 'unattended' });
      const after = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).jobs;
      const c = D.contextOf(freeze(ctxOf(world, mode, HASH)));
      const refused = new Set(D.handouts(c, { all: true }).queue.map((q) => q.key));
      for (const j of Object.values(world.state.jobs)) {
        const { today: d } = D.decide(j, c);
        const old = (stops(j) || []).filter((x) => x !== 'referral_pending' || d.held);
        const want = refused.has(j.key) && d.stored ? [d.handout] : old.length ? old : null;
        if (refused.has(j.key) && d.handout) kept[d.stored ? 'stored' : 'waits'].add(d.handout);
        assert.deepEqual(stops(after[j.key]), want, `${label}, ${mode}, ${JSON.stringify(j)}`);
      }
    }
  };
  // the browser has none of these yet, and the period has room
  for (let i = 0; i < 400; i++) { const world = nearlySent(i); for (const j of Object.values(world.state.jobs)) j.inFlight = null; world.state.handouts = []; await round(world, `nearly sent ${i}`); }
  const refusals = new Set();
  for (let i = 0; i < 60; i++) {
    const world = randomWorld(SEED + 5000 + i);
    await round(world, `seed ${SEED + 5000 + i}`);
    const c = D.contextOf(freeze(ctxOf(world, 'attended', HASH)));
    const closed = D.contextOf(freeze(ctxOf(world, 'attended', HASH, false)));
    for (const j of Object.values(world.state.jobs).filter((x) => FORM.includes(x.status))) {
      const { today: d } = D.decide(j, c);
      put(world, { mode: 'attended', openedAt: at, touchedAt: at });
      const board = await J('approve', [j.key], { hash: HASH });
      put(world, null);
      const chat = await J('approve', [j.key], {});
      put(world, null);
      const now = await J('approve', [j.key], { 'submit-now': true });
      const label = `seed ${SEED + 5000 + i}, ${JSON.stringify(j)}`;
      assert.deepEqual({ board: board.why || null, chat: chatWhy(chat), now: chatWhy(now) }, { board: d.takesYes, chat: d.takesChatYes, now: d.takesSubmitNow }, label);
      // with no batch open, a new answer goes through the board's edits first, which are not about the job's fate
      if (d.takesYes !== 'batch') { put(world, null); assert.equal((await J('approve', [j.key], { hash: HASH })).why || null, D.decide(j, closed).today.takesYes, label); }
      refusals.add(d.takesYes).add(d.takesChatYes).add(d.takesSubmitNow);
    }
    // which forms code writes up in the next work call: the shortlisted ones, and the set it takes from the plan
    put(world, null);
    await prepareInCode({ fetch: async (url) => ({ ok: true, status: 200, url, headers: new Map(), text: async () => '{"questions":[]}', json: async () => ({ questions: [] }) }), profile: world.profile });
    const after = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).jobs;
    for (const j of Object.values(world.state.jobs)) {
      const { today: d } = D.decide(j, c);
      const reads = Boolean(j.questions) || ((j.employerPosting || {}).system === 'greenhouse' && !j.questionsTried);
      const want = d.prepares || (d.next && reads && !(j.needsWriting && !j.drafts)) ? 'written' : d.next ? 'shortlisted' : j.status;
      const got = after[j.key].status;
      assert.equal(['reviewed', 'shortlisted'].includes(j.status) && FORM.includes(got) ? 'written' : got, want, `seed ${SEED + 5000 + i}, prepares ${JSON.stringify(j)}`);
    }
  }
  // a shortlisted job is written up by code, or given to the round's writer, also after "leave it", a stop or a low score
  const open = { hash: HASH, passed: false, fields: [], unanswered: [{ label: 'Why us?', why: 'needs writing' }] };
  const question = [{ label: 'Why us?', type: 'textarea', required: true }];
  const held = [{}, { left: { reason: 'nothing_new' } }, { left: { reason: 'nothing_new', inputs: 'now' } }, { parked: { key: 'k', reasons: ['login'] } }, { fit: 1, mark: undefined }];
  const code = [...held, { status: 'reviewed', left: { reason: 'nothing_new', inputs: 'now' } }, { needsWriting: true }].map((more) => ({ status: 'shortlisted', questions: question, sheet: null, ...more }));
  const writer = [...held, { status: 'reviewed' }, { status: 'prepared' }, { needsWriting: false }, { sheet: null }, { questions: null }].map((more) => ({ status: 'shortlisted', questions: question, sheet: open, needsWriting: true, ...more }));
  for (const [field, rows] of [['prepares', code], ['writes', writer]]) for (const [i, over] of rows.entries()) {
    const job = jobOf({ title: `Held job ${i}.`, ...over });
    const world = worldOf([job], { profile: { applyMode: 'attended', ...ANSWERED } });
    put(world, null);
    if (field === 'writes') await J('write-prompt', [], { round: true });
    else said = JSON.stringify(await prepareInCode({ profile: world.profile })).includes(job.key) ? job.title : '';
    const { today: d, reason } = D.decide(job, ctxOf(world, 'attended', HASH));
    assert.equal(said.includes(job.title), d[field], `${field} ${JSON.stringify(over)}`);
    assert.equal(d[field], i < held.length);
    if (d[field]) assert.notEqual(reason, 'left_alone');
  }
  assert.deepEqual([...kept.waits].sort(), ['no_chrome_tools', 'no_fit_mark', 'no_recorded_yes', 'parked', 'possible_job', 'referral_list_unanswered', 'review_due', 'sheet_not_checked', 'warning_blocks_unattended']);
  for (const code of ['place_not_in_rules', 'level_excluded', 'score_below_rule', 'guard_near_match', 'host_not_in_rules', 'new_answer_needs_yes', 'company_excluded', 'already_applied', 'sheet_changed_needs_new_yes']) assert.ok(kept.stored.has(code), code);
  assert.deepEqual([...refusals].map(String).sort(), ['batch', 'captcha', 'changed', 'gone', 'limit', 'not_filled', 'null', 'referral_pending', 'sheet', 'site', 'where']);
});

test('the table reaches each answer the design changes, each stage, and each reason but the ones a stop names', (t) => {
  for (const [c, n] of hits) { t.diagnostic(`${n} rows change on purpose (design ${c.section}): ${c.later}; today ${c.today}`); assert.ok(n > 0, c.later); }
  // every answer that today's three lists of checks can give was met
  const RULES = ['host_not_in_rules', 'warning_blocks_unattended', 'lesson_company_attended', 'guard_near_match', 'place_not_in_rules', 'level_excluded', 'score_below_rule', 'possible_job', 'no_fit_mark'];
  const BOTH = ['open_only_mode', 'site_path', 'where_needs_answer', 'already_applied', 'company_excluded', 'referral_pending', 'review_due', 'referral_list_unanswered', 'new_answer_needs_yes', ...RULES];
  const HANDOUT = [...BOTH, 'no_apply_link', 'platform_url', 'host_not_allowed', 'parked', 'no_chrome_tools', 'sheet_not_checked', 'eeo_missing', 'needs_resume_file', 'applied_to_company_title_within_90_days', 'no_recorded_yes', 'sheet_changed_needs_new_yes'];
  const LAST = [...BOTH, 'fill_only', 'stopped', 'sheet_changed', 'sheet_not_passed', 'readback_failed', 'already_checked', 'not_handed_out', 'no_yes', 'not_handed_out_for_submit', 'not_auto_mode', 'no_consent', 'dry_run_not_confirmed', 'period_max'];
  for (const [met, all] of [[seen.rules, RULES], [seen.handouts, HANDOUT], [seen.lastChecks, LAST]]) assert.deepEqual([...met].map(String).sort(), [...all, 'null'].sort());
  assert.deepEqual(D.STAGES.filter((s) => !seen.stages.has(s)), []);
  assert.deepEqual(D.ACTIONS.filter((s) => !seen.actions.has(s)), []);
  const byName = ['account', 'no_apply', 'email_code', 'assessment', 'upload_blocked', 'injection_suspected', 'unknown_field', 'forbidden_field', 'ai_use_never', 'form_changed'];
  assert.deepEqual(D.REASONS.filter((s) => !seen.reasons.has(s) && !byName.includes(s)), []);
});
