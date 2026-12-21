import { parseBoardUrl } from './boards.mjs';
import { duplicateWithin, importMatcher } from './dedupe.mjs';
import { fillRulesKey } from './fillonly.mjs';
import { guardExact, guardNear } from './guards.mjs';
import { hostOf } from './platforms.mjs';
import { mayBeRecordOf, referralCompanyMayMatch } from './referral.mjs';
import { frequencyOf, intervalMsOf, periodStart } from './schedule.mjs';
import { NEEDS_HISTORY } from './sheet.mjs';
import { byMarkThenScore, companyTitleKey, reviewStale } from './store.mjs';
import { wantsStale } from './wants.mjs';

// One decision for each job: what everjobs does with it (action), where it is (stage), who it waits for, one reason from a closed list, and when
// its next step is due. Pure: no model, no file, no clock (`now` comes in), and nothing it is given changes. No caller uses it yet.
//
// It gives today's answers, bugs included. Today's callers do not always agree about one job, so there are two parts:
//   the five main fields follow the callers that can send: the handout (`J apply next`), then the last check (`J may-submit`);
//   `today` holds what each caller answers now. When a caller moves here it reads the main fields, and its entry in `today` goes.
// tests/job-search/decide.test.mjs replays both against the callers.
//
// ctx: { state, profile, overlay, now, limits, wants, left, noFile, factAsked, siteAsked, turn }
//   limits     graph.json: the fit lines, the set size, the default counts, the pause and the hosts. No count is a literal here.
//   wants      the version of the person's wants now (wants.mjs wantsVersion)
//   left       the keys that a "leave it" still holds (work.mjs stillLeft)
//   noFile     the keys of the jobs whose saved resume file is not on the disk
//   factAsked  the keys of the jobs whose missing fact is in an open question (facts.mjs collectFacts)
//   siteAsked  the keys asked "did you apply on the site?" since they last changed
//   turn       { mode, open, filled }: 'attended' or 'unattended' (left out, it is who would send: nobody there in sending automatically), whether
//              a batch of applications is open (left out, it is), and the hash of the sheet the browser filled (the last check)
// The settings are the ones upkeep has brought up to date: it renames the old `auto_write` mode on the first command after an update.
// The matching of names, links, imports and periods is imported. Every rule, hold, limit and order of checks is written here.
export const ACTIONS = ['skip', 'show', 'prepare', 'send'];
export const STAGES = ['found', 'judged', 'shown', 'left', 'needs_form', 'needs_writing', 'ready', 'waits_person', 'applying', 'sent', 'sent_unknown', 'stopped'];
export const WAITS = ['person', 'model', 'time', 'room']; // model: a reader, writer or browser step can run now; room: another job has to move on first; none: code does it at `due`
export const REASONS = [
  // not in play any more
  'skipped', 'closed', 'left_alone', 'already_applied', 'applied_to_company_title_within_90_days', 'company_excluded',
  // before a form
  'not_reviewed', 'review_due', 'waits_for_pick', 'score_below_rule', 'no_apply_link', 'page_lookup', 'period_max', 'set_full', 'needs_form', 'needs_writing', 'writing_failed',
  // where and how
  'open_only_mode', 'site_path', 'where_needs_answer', 'platform_url', 'host_not_allowed',
  // the form
  'sheet_not_checked', 'needs_facts', 'unknown_field', 'eeo_missing', 'forbidden_field', 'ai_use_never', 'form_changed', 'needs_resume_file', 'fill_problem',
  // the person's yes, and what a send with no yes needs
  'no_recorded_yes', 'sheet_changed_needs_new_yes', 'referral_pending', 'referral_list_unanswered', 'host_not_in_rules', 'warning_blocks_unattended', 'lesson_company_attended', 'guard_near_match',
  'place_not_in_rules', 'level_excluded', 'possible_job', 'no_fit_mark', 'new_answer_needs_yes', 'not_auto_mode', 'no_consent', 'test_form_waits',
  // the send
  'no_chrome_tools', 'site_paused', 'host_busy', 'in_flight', 'already_checked', 'filled', 'page_open',
  // what stopped the browser (`J stop --kind`); any other kind is `stopped`
  'captcha', 'login', 'account', 'no_apply', 'email_code', 'assessment', 'upload_blocked', 'injection_suspected', 'stopped',
];

const LIVE = ['reviewed', 'shortlisted', 'prepared', 'apply_ready'];
const FORM = ['prepared', 'apply_ready'];
const OUT = ['already_applied', 'applied_to_company_title_within_90_days', 'company_excluded']; // it goes nowhere
const BROWSER_STOPS = ['captcha', 'login', 'account', 'no_apply', 'email_code', 'assessment', 'upload_blocked', 'injection_suspected', 'stopped'];
const PERSON_OPENS = ['captcha', 'login', 'sign_in']; // after one of these the page is opened for the person
const HOUR = 3600000;
const RUNNING_MS = 20 * 60000; // a handed-out job counts as running this long
// Why the handout refuses a job and leaves it in the queue. Any other refusal is stored on the job as a stop.
const NOT_STORED = ['sheet_not_checked', 'no_recorded_yes', 'no_chrome_tools', 'host_busy', 'site_paused', 'parked', 'possible_job', 'no_fit_mark', 'warning_blocks_unattended', 'review_due', 'referral_list_unanswered'];

const never = (url, limits) => { const h = hostOf(url); return Boolean(h) && limits.neverHosts.some((b) => h === b || h.endsWith(`.${b}`)); };
const systemOf = (url, limits) => (Object.entries(limits.applyHostNames).find(([, names]) => names.includes(hostOf(url))) || [])[0];
const siteOf = (url, limits) => systemOf(url, limits) || hostOf(url);
const boardOf = (ep) => { const b = ep.token ? { ats: ep.system, token: ep.token } : parseBoardUrl(ep.url); return b && b.token ? `${b.ats}:${b.token}` : hostOf(ep.url); };
const lastRule = (overlay, effect) => { const r = (overlay.rules || []).filter((x) => x.effect === effect).pop(); return r ? r.value : undefined; };

// The settings of today read as standing rules: `grant` is the most a job with no word of its own may get, and the rest takes away from it.
//   Find the jobs: show. Fill them, or fill and send after a yes: prepare. Send automatically: send, for a fit job at a place the check said yes to.
// `floor` is the person's own lowest score, in every mode, or the fit mark when they send automatically and said none.
export function rulesOf(profile = {}, overlay = {}) {
  const mode = profile.applyMode;
  const auto = mode === 'auto_no_new';
  const u = profile.unattended || {};
  return {
    grant: auto ? 'send' : mode === 'open_only' ? 'show' : 'prepare',
    fillsAll: mode === 'fill_only', // the mode, not the rule of the same name: today only the mode takes a form off the list of yeses
    floor: typeof u.minScore === 'number' ? u.minScore : auto ? 'fit' : null,
    systems: (u.hosts || []).length && !u.hosts.includes('*') ? u.hosts : null,
    notLevels: (u.excludeLevels || []).map((l) => String(l).toLowerCase()),
    sendsAnswers: auto && (profile.autoAllow || []).includes('answers'),
    personSubmits: mode === 'fill_only' || (overlay.rules || []).some((r) => r.effect === 'fill_only' && (r.value === true || r.value === 'all')),
  };
}

// The most applications in a period: the person's number, else the default of graph.json. null is no limit, undefined is no number said.
function numberSaid(c) {
  const v = lastRule(c.overlay, 'period_max');
  return v === undefined ? undefined : numberIn(c, v);
}
function numberIn(c, v) {
  if (v === 'none' || v === null) return null;
  if (typeof v !== 'object') return Number(v);
  const at = Date.parse(v.at || '');
  if (Number.isInteger(v.catchUp) && !Number.isNaN(at) && periodStart(at, c.freq) === c.period) return v.catchUp;
  const each = v.perRound !== undefined ? v.perRound : v.perDay;
  return each === 'none' || each === undefined || each === null ? null : Number(each);
}
const defaultNumber = (c, from) => numberIn(c, { catchUp: c.limits.search.recommended.first, perRound: c.limits.search.recommended.perRound, at: Number.isNaN(from) ? undefined : new Date(from).toISOString() });

// What the jobs of one state share, read once. decide() takes a plain ctx too; a caller with many jobs makes this first.
export function contextOf(ctx) {
  if (ctx.rules) return ctx;
  const { state, now, limits } = ctx;
  const profile = ctx.profile || {};
  const overlay = ctx.overlay || { rules: [] };
  const start = state.start || {};
  const pick = start.pick || null;
  const none = new Set();
  const c = { left: none, noFile: none, factAsked: none, siteAsked: none, ...ctx, profile, overlay, pick, jobs: Object.values(state.jobs), rules: rulesOf(profile, overlay), fillRules: fillRulesKey(overlay), imported: importMatcher(state), freq: frequencyOf(profile), facts: new Map() };
  c.turn = { mode: c.rules.grant === 'send' ? 'unattended' : 'attended', open: true, ...ctx.turn };
  c.period = periodStart(now, c.freq);
  // The next period: the first time after now that starts another one. On a day of 23 or 25 hours a period can be an hour shorter or longer than its interval, and as short as 12 minutes.
  { let t = Math.max(now, c.period + intervalMsOf(c.freq) - 2 * HOUR); do t += HOUR / 6; while (periodStart(t, c.freq) === c.period); c.nextPeriod = periodStart(t, c.freq); }
  c.startedAt = Date.parse(start.firstAt || start.positionsAt);
  const said = numberSaid(c);
  c.limit = said === undefined ? defaultNumber(c, c.startedAt) : said;
  c.handedOut = (state.handouts || []).filter((h) => h.counted && Date.parse(h.at) >= c.period).length;
  c.consent = Boolean(state.consent.unattended);
  c.previewDone = Boolean(state.consent.dryRun.confirmedAt);
  c.previewWaits = !c.previewDone && (state.consent.dryRun.records || []).some((r) => state.jobs[r.key] && FORM.includes(state.jobs[r.key].status));
  // The pick is over for the search once it is answered, or once a new period began after the person saw it.
  c.pickOver = !(pick && pick.status === 'pending') || (Boolean(pick.shownAt) && c.period > Date.parse(pick.shownAt));
  c.pausedUntil = new Map();
  for (const s of state.stops || []) {
    const until = Date.parse(s.at) + limits.captchaPauseMinutes * 60000;
    if (s.kind === 'captcha' && s.url && until > now) c.pausedUntil.set(siteOf(s.url, limits), Math.max(until, c.pausedUntil.get(siteOf(s.url, limits)) || 0));
  }
  // The companies of the referral question that an automatic send waits for: every company until the pick is answered, then the kept ones.
  c.askedReferrals = c.rules.grant !== 'send' || (profile.referralList || {}).answeredAt ? [] : !(pick && pick.status === 'done') ? null
    : c.jobs.filter((j) => j.kept && [...LIVE, 'submitted', 'stopped'].includes(j.status) && ['fit', 'possible'].includes(j.mark)).map((j) => j.company);
  Object.assign(c, plansOf(c));
  c.held = new Set(brought(c).held);
  c.round = handouts({ ...c, turn: { ...c.turn, open: true } }); // what a round would hand out now
  return c;
}

// The facts and holds of one job, in today's stored fields.
function factsOf(job, c) {
  if (c.facts.has(job.key)) return c.facts.get(job.key);
  const { state, profile, overlay, rules, limits, now } = c;
  const f = {};
  const ep = job.employerPosting || null;
  const stops = job.parked ? job.parked.reasons : [];
  const { where } = profile.apply || {};
  f.live = LIVE.includes(job.status);
  f.kept = job.kept === true; // the person picked it at the first list
  f.excluded = guardExact(job, overlay, 'exclude_company');
  f.near = guardNear(job, overlay, 'exclude_company') || guardNear(job, overlay, 'fill_only'); // maybe a company they named: only a yes decides
  f.path = ['employer', 'site'].includes(job.applyVia) ? job.applyVia : !(job.siteLinks || []).length || !['site', 'ask'].includes(where) ? 'employer' : where === 'ask' && ep ? 'ask' : 'site';
  const lifted = Boolean(job.submitNow && job.sheet && job.submitNow.sheetHash === job.sheet.hash && job.submitNow.fillRules === c.fillRules); // "Submit it now", for this sheet and these rules
  f.personSubmits = Boolean(job.fillOnly) || (!lifted && (rules.personSubmits || guardExact(job, overlay, 'fill_only')));
  f.opens = rules.grant === 'show' ? Boolean(ep && job.sheet) : Boolean(ep) && stops.some((r) => PERSON_OPENS.includes(r));
  f.asksReferral = (mayBeRecordOf(profile, job.company) || {}).status === 'pending' && rules.grant !== 'show' && f.path === 'employer' && !f.opens; // the person asks there first
  f.referral = f.asksReferral && (!job.fillReady || Boolean(job.submitNow)) && !f.personSubmits;
  f.stops = stops.filter((r) => r !== 'referral_pending' || f.referral);
  f.link = (ep && ep.url && !never(ep.url, limits) ? ep.url : null) || [job.url, ...(job.applyLinks || [])].find((u) => /^https:\/\//.test(String(u || '')) && !never(u, limits)) || null;
  f.lookup = !job.marketplace && (job.lookup ? !job.lookup.done : !f.link);
  f.warned = (job.warnings || []).includes('injection_suspected') || (job.holdWarnings || []).length > 0;
  f.under = !f.kept && rules.floor !== null && (rules.floor === 'fit' ? job.mark !== 'fit' : !(typeof job.fit === 'number' && job.fit >= rules.floor));
  f.doubt = f.near || f.warned || (!f.kept && (job.mark !== 'fit' || typeof job.fit !== 'number')); // an automatic send leaves it to the person
  f.unpicked = Boolean(c.pick) && !job.kept && (c.pick.status === 'pending' || Date.parse(job.checkedAt || '') <= Date.parse(c.pick.shownAt || c.pick.doneAt));
  f.stale = reviewStale(job) || wantsStale(job, c.wants);
  f.imported = Boolean(c.imported(job));
  f.applied = f.imported || (state.applications || []).some((a) => a.source !== 'import' && a.key === job.key);
  f.running = Boolean(job.inFlight && now - Date.parse(job.inFlight.at) < RUNNING_MS);
  f.yes = state.approvals[job.key] || null;
  f.asks = !f.yes && (f.near || (!job.fillOnly && !rules.fillsAll)) && rules.grant !== 'show' && (rules.grant !== 'send' || f.doubt) && !f.referral;
  f.plannable = f.live && !f.unpicked && ((Boolean(f.link) && !job.marketplace && !f.lookup) || ((job.siteLinks || []).length > 0 && f.path === 'site')) && !job.left && !f.under && !f.imported;
  c.facts.set(job.key, f);
  return f;
}

// Why a send with no yes does not take this job, or null. A job the person picked skips the place, level, score and mark checks.
function sendRule(job, c) {
  const { rules, overlay, limits, now } = c;
  const f = factsOf(job, c);
  if (rules.systems && !rules.systems.includes(systemOf((job.employerPosting || {}).url, limits))) return 'host_not_in_rules';
  if (f.warned) return 'warning_blocks_unattended';
  if ((overlay.lessons || []).some((l) => Date.parse(l.expires) > now && l.effect === 'company_attended' && String(l.subject).toLowerCase() === String(job.company).toLowerCase())) return 'lesson_company_attended';
  if (f.near) return 'guard_near_match';
  if (f.kept) return null;
  if (job.placeFit !== 'yes') return 'place_not_in_rules';
  if (rules.notLevels.some((l) => job.title.toLowerCase().includes(l))) return 'level_excluded';
  if (typeof job.fit !== 'number' || f.under) return 'score_below_rule';
  return job.mark === 'possible' ? 'possible_job' : job.mark !== 'fit' ? 'no_fit_mark' : null;
}
const writingWaits = (job, c) => ((job.sheet.fields || []).some((x) => x.tag === 'new_writing') && !c.rules.sendsAnswers ? 'new_answer_needs_yes' : null);
const referralUnanswered = (job, c) => c.askedReferrals === null || c.askedReferrals.some((name) => referralCompanyMayMatch(name, job.company));

// Why the handout refuses this job in this turn, or null: the browser may get it.
function handout(job, c) {
  const { state, profile, rules, limits, now } = c;
  const f = factsOf(job, c);
  const ep = job.employerPosting;
  const { sheet } = job;
  if (rules.grant === 'show') return 'open_only_mode';
  if (f.path !== 'employer') return f.path === 'site' ? 'site_path' : 'where_needs_answer';
  if (!ep) return 'no_apply_link';
  if (never(ep.url, limits)) return 'platform_url';
  if (!/^https:\/\//.test(String(ep.url || ''))) return 'host_not_allowed';
  if (f.stops.length) return 'parked';
  if (job.noChromeTools) return 'no_chrome_tools';
  if (!sheet || !sheet.passed) return 'sheet_not_checked';
  if (sheet.eeoMissing) return 'eeo_missing';
  if (profile.resumeThin && [...(sheet.fields || []), ...(sheet.unanswered || [])].some((x) => NEEDS_HISTORY.test(x.label))) return 'needs_resume_file';
  if (profile.resumeSource && c.noFile.has(job.key) && (sheet.fields || []).some((x) => x.tag === 'upload')) return 'needs_resume_file';
  if (duplicateWithin(state, job, now, limits.unattendedWindow.duplicateDays)) return 'applied_to_company_title_within_90_days';
  if (f.applied) return 'already_applied';
  if (f.excluded) return 'company_excluded';
  if (f.referral) return 'referral_pending';
  if (c.turn.mode === 'attended') return f.personSubmits && !f.near ? null : !f.yes ? 'no_recorded_yes' : f.yes.sheetHash !== sheet.hash ? 'sheet_changed_needs_new_yes' : null;
  if (f.stale) return 'review_due';
  if (referralUnanswered(job, c)) return 'referral_list_unanswered';
  return sendRule(job, c) || writingWaits(job, c);
}

// Why the last check before the submit click refuses this job, or null. `turn.filled` is the hash of the sheet the browser filled.
function lastCheck(job, c) {
  const { rules, turn } = c;
  const f = factsOf(job, c);
  const h = job.inFlight;
  if (!turn.open) return 'batch_closed';
  if (!FORM.includes(job.status) || f.applied) return 'already_applied';
  if (rules.grant === 'show') return 'open_only_mode';
  if (f.path !== 'employer') return f.path === 'site' ? 'site_path' : 'where_needs_answer';
  if (f.personSubmits) return 'fill_only';
  if (job.parked || job.noChromeTools) return 'stopped'; // any stored stop, also one the handout no longer counts
  if (!job.sheet || job.sheet.hash !== turn.filled) return 'sheet_changed';
  if (job.sheet.passed !== true) return 'sheet_not_passed';
  if (job.readbackBad && job.readbackBad.hash === turn.filled) return 'readback_failed';
  if (job.mayAt) return 'already_checked';
  if (f.excluded) return 'company_excluded';
  if (f.referral) return 'referral_pending';
  if (!h) return 'not_handed_out';
  if (h.sheetHash && h.sheetHash !== turn.filled) return 'sheet_changed';
  if (turn.mode === 'attended') return f.yes && f.yes.sheetHash === turn.filled ? null : 'no_yes';
  if (h.mode !== 'unattended' || h.submit !== true) return 'not_handed_out_for_submit';
  if (f.stale) return 'review_due';
  if (rules.grant !== 'send') return 'not_auto_mode';
  if (referralUnanswered(job, c)) return 'referral_list_unanswered';
  if (!c.consent) return 'no_consent';
  if (!c.previewDone) return 'dry_run_not_confirmed';
  return sendRule(job, c) || writingWaits(job, c) || (c.limit !== null && c.handedOut > c.limit ? 'period_max' : null); // over the limit: this handout is counted already
}

// The planned jobs, best first within the period's number, and the ones the next set of forms takes.
function plansOf(c) {
  const all = c.jobs.filter((j) => factsOf(j, c).plannable).sort(byMarkThenScore);
  const began = (j) => j.status !== 'reviewed' || Boolean(j.siteShownAt);
  const started = all.filter(began);
  const planned = c.limit === null ? all : [...started, ...all.filter((j) => !began(j)).slice(0, Math.max(0, c.limit - started.length))];
  const slots = c.jobs.filter((j) => holdsSlot(j, c)).length;
  const next = planned.filter((j) => j.status === 'reviewed' && !j.parked).slice(0, Math.max(0, c.limits.prepare.setSize - slots));
  // The jobs with no page yet that the period can use: only these get a lookup.
  const pageless = c.jobs.filter((j) => j.status === 'reviewed' && !factsOf(j, c).unpicked && !factsOf(j, c).under);
  const lookups = c.limit === null ? pageless : pageless.filter((j) => !j.employerPosting).sort(byMarkThenScore).slice(0, c.limit);
  const keys = (l) => new Set(l.map((j) => j.key));
  return { planned: keys(planned), next: keys(next), lookups: keys(lookups), slots };
}

// Whether a job still holds one place of the set being prepared: not once it is stopped, filled, opened or waits for the person after one ask.
function holdsSlot(job, c) {
  const f = factsOf(job, c);
  if (!f.live || job.status === 'reviewed' || f.stops.length || f.referral || job.openedAt || job.siteShownAt || job.fillReady) return false;
  if (job.status === 'shortlisted') return true;
  const asked = Boolean(job.approvalShown) || job.key in ((c.state.shownApprove || {}).sheets || {});
  return !(f.asks && asked) && !(c.rules.grant === 'send' && !f.yes && f.doubt);
}

// The steps the work list gives a job, and why it lists it as resting instead.
function workOf(job, c) {
  const f = factsOf(job, c);
  const steps = [];
  const end = (step, rests = null) => ({ steps: step ? [...steps, step] : steps, rests });
  if (c.limits.terminal.includes(job.status) || f.imported) return end(null);
  if (c.left.has(job.key)) return end(null, 'left');
  if (f.live && ((typeof job.fit === 'number' && !job.mark) || f.stale)) steps.push('review_due');
  if (f.live && f.opens && !f.unpicked && !job.openedAt) return end('open_ready');
  if (f.stops.length) return end(null, 'parked');
  if (job.status === 'stopped') return end(null, 'stopped');
  if (job.fillReady) return end('fill_ready');
  if (f.lookup && (job.lookup || c.lookups.has(job.key))) return end('employer_page');
  if (f.live && !f.unpicked && (job.siteLinks || []).length && f.path === 'site') {
    if (job.siteShownAt) return end(c.siteAsked.has(job.key) ? null : 'site_applied');
    if (job.sheet || !job.employerPosting) return end('site_ready');
  }
  if (job.status === 'new' && !(job.reviewedHash && job.reviewedHash === job.hash)) return end(job.reviewedHash ? 'review_due' : 'new_job');
  if (job.status === 'shortlisted' && (job.needsWriting || (!job.questions && (job.questionsTried || !formReadable(job))))) return end('prepare_due');
  if (job.status === 'apply_ready') return f.referral ? end(null, 'referral') : end('apply_ready');
  return end(null);
}
// Whether code writes up this job's form in the next work call, and whether the round's writer gets it. Both look at no "leave it", no stop and no score.
const prepares = (job) => job.status === 'shortlisted' && (Boolean(job.questions) || (formReadable(job) && !job.questionsTried)) && !(job.needsWriting && !Object.keys(job.drafts || {}).length);
const writes = (job) => job.status === 'shortlisted' && Boolean(job.needsWriting && job.sheet && job.questions);
const formReadable = (job) => { const ep = job.employerPosting; return Boolean(ep && ep.system === 'greenhouse' && ep.token && ep.jobId); }; // code reads this form; any other needs the browser

// What each of today's callers answers about the job.
function todayOf(job, c) {
  const { state, rules, limits } = c;
  const f = factsOf(job, c);
  const work = workOf(job, c);
  const over = limits.terminal.includes(job.status);
  const listed = ((job.status === 'apply_ready' && Boolean(job.sheet)) || (job.status === 'prepared' && Boolean(job.awaitingApproval))) && Boolean(job.employerPosting) && !f.under && f.asks;
  const refused = handout(job, c);
  const yours = !job.employerPosting && (Boolean(job.marketplace) || (job.lookup || {}).done === 'none') && !over;
  return {
    planned: c.planned.has(job.key), // the plan, and the report's count
    next: c.next.has(job.key), // goes into the set being prepared
    slot: holdsSlot(job, c),
    steps: work.steps,
    rests: work.rests,
    wakes: !job.noChromeTools && !(rules.grant === 'send' && !c.consent) && (f.near ? Boolean(f.yes) : (rules.grant === 'send' && !f.doubt) || rules.fillsAll || Boolean(job.fillOnly) || Boolean(f.yes)), // a ready form is work with nobody there
    asks: f.asks,
    listed, // in the report's list of yeses
    card: listed && Boolean(job.sheet), // on the card that asks for them
    prepares: prepares(job),
    writes: writes(job),
    // the push to the phone. A job stopped only for a fact is in the push of its question, and its yes is still asked for.
    push: over ? null : job.fillReady ? 'fill' : job.parked && !(job.parked.reasons.join() === 'needs_facts' && c.factAsked.has(job.key)) ? 'park' : job.status === 'apply_ready' && !f.yes && job.employerPosting && !job.fillOnly && rules.grant === 'prepare' && !rules.fillsAll && !f.referral ? 'yes' : null,
    // the report's words beside a planned job
    said: job.status === 'apply_ready' ? (f.referral ? 'waits_referral' : f.yes ? 'approved' : f.asks ? 'waits_yes' : rules.fillsAll || rules.grant === 'show' || job.fillOnly ? 'to_fill' : 'applying')
      : job.status === 'prepared' ? (job.awaitingApproval ? 'prepared_asks' : 'prepared') : job.status === 'reviewed' ? 'waits_turn' : job.needsWriting ? 'being_written' : 'being_prepared',
    waitsOnYou: !over && f.stops.length > 0,
    held: f.referral, // a referral the person asked for keeps it back
    yours: yours && job.status !== 'submitted' && !f.applied, // for the person to apply to, in the short report
    yoursInFull: yours, // in the full one, also after they applied
    counted: f.live && job.mark === 'fit' && !f.under && !(c.pickOver && f.unpicked), // the search takes it from the number it looks for
    under: f.under,
    doubt: f.doubt,
    sendRule: sendRule(job, c),
    handout: refused,
    stored: refused !== null && !NOT_STORED.includes(refused), // the refusal becomes a stop on the job
    lastCheck: lastCheck(job, c),
    takesYes: takesYes(job, c), // on the board
    takesChatYes: takesChatYes(job, f, f.referral), // in the chat: fewer checks
    takesSubmitNow: takesChatYes(job, f, f.asksReferral) || (!job.fillReady ? 'not_filled' : job.fillReady.captcha ? 'captcha' : null), // "Submit it now" on a filled form
  };
}
const takesChatYes = (job, f, waits) => (f.path === 'ask' ? 'where' : !job.sheet || !job.sheet.passed ? 'sheet' : waits ? 'referral_pending' : job.approvalShown && job.approvalShown.hash !== job.sheet.hash ? 'changed' : null);
// Why the board's yes on this job is not taken (`J approve --hash`), or null.
function takesYes(job, c) {
  const f = factsOf(job, c);
  if (!job.sheet || !FORM.includes(job.status)) return 'gone';
  if (job.sheet.passed !== true || job.parked) return 'changed';
  if (f.path !== 'employer') return f.path === 'ask' ? 'where' : 'site';
  if (f.referral) return 'referral_pending';
  if (!job.broughtAt && roomOf(c) === 0) return 'limit';
  if (c.turn.open && job.sheet.fields.some((x) => x.tag === 'new_writing')) return 'batch';
  return new Set(job.sheet.fields.map((x) => x.label)).size < job.sheet.fields.length ? 'changed' : null; // two questions with one label never match what the board showed
}
// How many jobs the work list may still bring to the person in this period, or null for no limit.
const roomOf = (c) => (c.limit === null ? null : Math.max(0, c.limit - c.jobs.filter((j) => j.broughtAt && Date.parse(j.broughtAt) >= c.period).length));

// The five main fields: the next thing that happens to the job.
function mainOf(job, c) {
  const { now } = c;
  const f = factsOf(job, c);
  const say = (action, stage, waitsFor = null, reason = null, due = null) => ({ action, stage, waitsFor, reason, due });
  const form = FORM.includes(job.status);
  const { steps } = workOf(job, c);
  // done, or out
  if (job.status === 'submitted') return say(job.mayAt ? 'send' : 'prepare', 'sent'); // the skill's own submit passed the last check; the person's did not need it
  if (job.status === 'skipped' || job.status === 'closed') return say('skip', 'left', null, job.appliedImport ? 'already_applied' : job.status);
  if (f.imported) return say('skip', 'left', f.stops.length ? 'person' : null, 'already_applied');
  // The handout and the preparing step look at no "leave it", and at no page opened for the person: a job they still take is not at rest.
  const why = form ? handout(job, c) : null;
  const goes = form ? f.running || Boolean(job.mayAt) || (why === null && (!job.fillReady || Boolean(job.submitNow))) : prepares(job) || writes(job) || steps.includes('prepare_due');
  if (c.left.has(job.key) && !goes) return say('skip', 'left', null, 'left_alone');
  // a stop is the person's, whatever the rules say
  const stop = f.stops.length ? f.stops.find((x) => REASONS.includes(x)) || 'stopped' : null;
  const out = stop || (form && f.applied ? 'already_applied' : why);
  if (OUT.includes(out)) return say('skip', 'left', 'person', out);
  if (stop) return say('prepare', BROWSER_STOPS.includes(stop) ? 'stopped' : 'waits_person', 'person', stop);
  if (job.status === 'stopped') return say('prepare', 'stopped', 'person', 'writing_failed');
  if (job.status === 'new') return steps.length ? say('show', 'found', 'model', steps[0] === 'employer_page' ? 'page_lookup' : job.reviewedHash ? 'review_due' : 'not_reviewed', now) : say('show', 'found', null, 'not_reviewed'); // read once and put back: nothing takes it up
  // in the browser, or past its last check with no result: nothing brings the second kind back
  if (form && f.running) return say(job.inFlight.submit === false ? 'prepare' : 'send', 'applying', 'time', 'in_flight', Date.parse(job.inFlight.at) + RUNNING_MS);
  if (form && job.mayAt) return say('send', 'sent_unknown', null, 'already_checked');
  if (job.fillReady && !job.submitNow) return say('prepare', 'waits_person', 'person', job.fillReady.captcha ? 'captcha' : 'filled');
  // the person's own step: a page to open, on the job site or the employer's
  const opens = steps.includes('site_ready') ? 'site_path' : steps.includes('open_ready') ? 'open_only_mode' : null;
  const held = Boolean(opens) && c.held.has(job.key); // brought to the person in the next period
  if (opens && !held) return say('prepare', 'waits_person', 'person', opens);
  if ((job.openedAt || job.siteShownAt) && !goes && !held) return say('prepare', 'waits_person', 'person', 'page_open');
  if (!form) return beforeForm(job, c, say, steps, held);
  if (held) return steps.includes('review_due') ? say('prepare', 'judged', 'model', 'review_due', now) : say('prepare', 'judged', 'time', 'period_max', c.nextPeriod);
  // a form: what the handout says in this turn
  if (why === 'sheet_not_checked') return job.awaitingApproval ? say('prepare', 'waits_person', 'person', 'needs_facts') : say('prepare', 'needs_form', 'model', why, now);
  if (why === 'review_due') return say('send', 'judged', 'model', why, now);
  if (why) return say('prepare', 'waits_person', 'person', why);
  const ready = (...rest) => say(f.personSubmits ? 'prepare' : 'send', 'ready', ...rest);
  const { refused, handouts: given, queue } = c.round;
  const full = () => ready('time', 'period_max', c.nextPeriod);
  if (refused) return refused === 'period_max' ? full() : ready('person', refused);
  if (given.some((h) => h.key === job.key)) return ready(null, null, now);
  const waits = queue.find((q) => q.key === job.key);
  if (waits) return waits.reason === 'site_paused' ? ready('time', 'site_paused', c.pausedUntil.get(siteOf(job.employerPosting.url, c.limits))) : ready('room', 'host_busy');
  return given[0].dryRun ? ready('room', 'test_form_waits') : full(); // the round ends before this job
}
function beforeForm(job, c, say, steps, held) {
  const { now } = c;
  const f = factsOf(job, c);
  if (steps.includes('employer_page')) return say('prepare', 'needs_form', 'model', 'page_lookup', now);
  if (job.status === 'shortlisted' && (!held || prepares(job) || writes(job))) return prepares(job) ? say('prepare', 'needs_form', null, 'needs_form', now) : say('prepare', job.needsWriting ? 'needs_writing' : 'needs_form', 'model', job.needsWriting ? 'needs_writing' : 'needs_form', now);
  if (steps.includes('review_due')) return say(c.planned.has(job.key) ? 'prepare' : 'show', 'judged', 'model', 'review_due', now); // its verdict is out of date
  if (held && !c.next.has(job.key)) return say('prepare', 'judged', 'time', 'period_max', c.nextPeriod);
  if (f.unpicked) return say('show', 'shown', 'person', 'waits_for_pick');
  if (f.under) return say('show', 'shown', null, 'score_below_rule');
  if (job.left) return say('show', 'judged', null, 'left_alone', now); // news came: the next work call takes it up again
  if (c.next.has(job.key)) return say('prepare', 'needs_form', formReadable(job) ? null : 'model', 'needs_form', now);
  if (c.planned.has(job.key)) return say('prepare', 'needs_form', 'room', 'set_full');
  if (f.plannable || f.lookup) return say('prepare', 'judged', 'room', 'period_max'); // the jobs already begun fill the number, in every period, until one ends
  return say('show', 'shown', 'person', 'no_apply_link');
}

export function decide(job, ctx) {
  const c = contextOf(ctx);
  return { ...mainOf(job, c), today: todayOf(job, c) };
}

// ---- the answers about all jobs together -------------------------------------------------------------------------------------------
// The forms the browser gets now, in the order the jobs are stored (not best first), one for each company board when `all` is set, and why each other
// ready form is not among them.
export function handouts(ctx, { all = true } = {}) {
  const c = contextOf(ctx);
  const { limits, now } = c;
  const auto = c.turn.mode === 'unattended';
  const preview = auto && !c.previewDone;
  const refused = !c.turn.open ? 'no_batch' : !auto ? null : c.rules.grant !== 'send' ? 'not_auto_mode' : !c.consent ? 'no_consent' : c.previewWaits ? 'test_form_waits' : c.limit !== null && c.handedOut >= c.limit ? 'period_max' : null;
  const out = { refused, handouts: [], queue: [] };
  if (refused) return out;
  const room = auto && c.limit !== null ? c.limit - c.handedOut : Infinity;
  const ready = c.jobs.filter((j) => FORM.includes(j.status) && (!j.fillReady || j.submitNow));
  const busy = new Set(ready.filter((j) => factsOf(j, c).running && j.employerPosting).map((j) => boardOf(j.employerPosting)));
  for (const job of ready) {
    if (factsOf(job, c).running || job.mayAt) continue;
    const why = handout(job, c) || (c.pausedUntil.has(siteOf(job.employerPosting.url, limits)) ? 'site_paused' : all && busy.has(boardOf(job.employerPosting)) ? 'host_busy' : null);
    if (why) { out.queue.push({ key: job.key, reason: why }); continue; }
    out.handouts.push({ key: job.key, dryRun: preview, submit: !preview && !factsOf(job, c).personSubmits });
    busy.add(boardOf(job.employerPosting));
    if (!all || preview || out.handouts.length >= room) break;
  }
  return out;
}

// Which jobs new to the person this work list brings, and how many wait for the next period.
export function brought(ctx) {
  const c = contextOf(ctx);
  const fresh = c.jobs.filter((j) => !j.broughtAt && workOf(j, c).steps.some((s) => ['apply_ready', 'site_ready', 'open_ready'].includes(s)));
  if (c.limit === null) return { bring: fresh.map((j) => j.key), held: [] };
  const ranked = fresh.sort(byMarkThenScore).map((j) => j.key);
  return { bring: ranked.slice(0, roomOf(c)), held: ranked.slice(roomOf(c)) };
}

// How many fit jobs a search round still looks for: the person's number, else the default, less the ones that wait. Infinity is "as many as possible".
export function searchNeed(ctx) {
  const c = contextOf(ctx);
  const waiting = c.jobs.filter((j) => todayOf(j, c).counted).length;
  const said = numberSaid(c);
  if (said === null && lastRule(c.overlay, 'period_max') !== null) return { number: null, sizeFrom: 'all', fitWaiting: waiting, need: Infinity };
  if (typeof said === 'number') return { number: said, sizeFrom: 'number', fitWaiting: waiting, need: Math.max(0, said - waiting) };
  // The first round is the one of the person's start, else of the first search, else this one.
  const { history = [], rounds = [] } = c.state.search || {};
  const from = c.startedAt || Math.min(...[...history, ...rounds].map((x) => Date.parse(x.at)), c.now);
  const { first, perRound } = c.limits.search.recommended;
  const number = periodStart(from, c.freq) >= c.period ? first : perRound;
  return { number, sizeFrom: 'recommended', fitWaiting: waiting, need: Math.max(0, number - waiting) };
}

// The first list the person picks from: the one they saw, else best first, one job for each company and title, the ones with a form first among equals.
export function pickable(ctx) {
  const c = contextOf(ctx);
  if (c.pick && c.pick.shown) return c.pick.shown.filter((k) => c.state.jobs[k]);
  const seen = new Set();
  return c.jobs.filter((j) => j.status === 'reviewed' && ['fit', 'possible'].includes(j.mark) && !j.left && !factsOf(j, c).imported)
    .sort((a, b) => byMarkThenScore(a, b) || Number(Boolean(b.employerPosting)) - Number(Boolean(a.employerPosting)))
    .filter((j) => !seen.has(companyTitleKey(j)) && seen.add(companyTitleKey(j))).map((j) => j.key);
}
