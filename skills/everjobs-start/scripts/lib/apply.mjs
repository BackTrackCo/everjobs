import fs from 'node:fs';
import { graph } from './graph.mjs';
import { duplicateWithin, sha } from './dedupe.mjs';
import { verdictStale } from './wants.mjs';
import { isFillOnly } from './fillonly.mjs';
import { openUrlOf } from './open.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';
import { hostOf, isNeverAutomated } from './platforms.mjs';
import { resumeSourceFor, stagedPathFor } from './uploads.mjs';
import { inLedger } from './import.mjs';
import { NEEDS_HISTORY } from './sheet.mjs';
import { referralHold, referralListHolds } from './referral.mjs';
import { guardExact, guardNear, guardOf } from './guards.mjs';
import { activeLessons, canonical, rulesHash, ruleValue } from './overlay.mjs';
import { allows } from './modes.mjs';

export const WRITING_SCOPE = 'application_free_text';
// The holds on a new answer that waits for the person's yes (writingHold below). `J writing approve` saves the answer, which ends either one.
export const WRITING_HOLDS = ['writing_needs_yes', 'new_answer_needs_yes'];
// A new answer in an unattended submit waits for the person unless they let Send automatically send the answers it writes ('answers'), and
// then still waits without a current writing consent (optional writing follows the consent's skip or wait). The handout and the last check
// before the submit both ask here.
export function writingHold(job, state, profile, writingOk) {
  const nw = (job.sheet.fields || []).filter((f) => f.tag === 'new_writing');
  if (!nw.length) return null;
  if (!allows(profile, 'answers')) return 'new_answer_needs_yes';
  if (!writingOk && (nw.some((f) => f.required) || state.consent.unattended.optionalWriting === 'wait')) return 'writing_needs_yes';
  return null;
}

const HOUR = 3600000;

// ---- unattended consent -------------------------------------------------
// The positions rule: a number, or no limit. The person's words and date are kept with the rule.
// The number counts for each round (one period of the search interval), whatever the interval: every hour, every day or every week.
// The rule is a number (the number for each round), 'none', or {catchUp, perRound, at}: a first-run catch-up, then a number for each
// round. The catch-up applies once, to the period the rule was recorded in, and is not carried over. A rule saved with the older key
// `perDay` reads as the number for each round. A most, not a target.
// With no rule saved, the number is the default of graph.json (`search.recommended`: 20 in the first round, 5 each round after), as the search
// size reads it. A person who names "no limit" has a rule of 'none'. `startAt` is when the person's start was recorded (the first round), and
// `noDefault` is for the callers that size the search with the recommended numbers themselves.
export const startAtOf = (state) => Date.parse(((state || {}).start || {}).firstAt || ((state || {}).start || {}).positionsAt) || NaN;
export function periodLimit(overlay, { profile = {}, now = Date.now(), ignoreCatchUp = false, startAt = NaN, noDefault = false } = {}) {
  let v = ruleValue(overlay, 'period_max');
  if (v === undefined && !noDefault) { const rec = graph().search.recommended; v = { catchUp: rec.first, perRound: rec.perRound, at: Number.isNaN(startAt) ? undefined : new Date(startAt).toISOString() }; }
  if (v === undefined || v === 'none' || v === null) return null;
  if (typeof v !== 'object') return Number(v); // a whole number of positions for each round
  const freq = frequencyOf(profile);
  const obj = v;
  const at = obj.at ? Date.parse(obj.at) : NaN;
  if (!ignoreCatchUp && Number.isInteger(obj.catchUp) && !Number.isNaN(at) && periodStart(now, freq) === periodStart(at, freq)) return obj.catchUp;
  const each = obj.perRound !== undefined ? obj.perRound : obj.perDay;
  if (each === 'none' || each === undefined || each === null) return null;
  return Number(each);
}

export function unattendedProblems(profile) {
  const u = profile.unattended;
  const p = [];
  if (!u) return ['the unattended rules are not set'];
  // The role and the place are the review's call, from the person's own words (the note, `places`, `search.remote`): nothing here repeats them.
  if (typeof u.minScore !== 'number') p.push('no lowest fit score');
  if (!Array.isArray(u.hosts) || !u.hosts.length || u.hosts.some((h) => typeof h !== 'string' || !h.trim())) p.push('no hiring systems (a list, or "*" for any)');
  return p;
}

// Only an attended yes records it, and only with the person's choice for optional writing fields:
// skip leaves them out, wait holds the job for the person. There is no default.
export function recordConsent(state, profile, overlay, now = Date.now(), optionalWriting) {
  const problems = unattendedProblems(profile);
  if (problems.length) throw new Error(`cannot record consent: ${problems.join('; ')}`);
  if (!['skip', 'wait'].includes(optionalWriting)) throw new Error('the person picks skip or wait for optional writing fields; there is no default');
  // Limits that only tighten stay out of the hash, but the consent remembers the limits it was given under: removing or
  // raising the positions rule, or removing a fill-only rule, loosens an unattended run and needs a new consent.
  state.consent.unattended = { rulesHash: rulesHash(profile, overlay), at: new Date(now).toISOString(), optionalWriting, limits: limitsOf(overlay) };
  state.consent.dryRun = { records: [], confirmedAt: null, rulesHash: null };
  return state.consent.unattended;
}

// Writing consent is separate from the unattended consent: it covers new writing in an unattended submit.
// It is bound to the writing scope and the person's writing rules, so a changed rule makes it stale.
export const writingHash = (rulesText = '') => sha(canonical({ scope: WRITING_SCOPE, rules: String(rulesText).trim() }));
export function recordWritingConsent(state, rulesText = '', now = Date.now()) {
  state.consent.writing = { at: new Date(now).toISOString(), hash: writingHash(rulesText) };
  return state.consent.writing;
}
export function writingConsentCurrent(state, rulesText = '') {
  return Boolean(state.consent.writing && state.consent.writing.hash === writingHash(rulesText));
}
export function revokeConsent(state, which) {
  if (which === 'unattended') state.consent.unattended = null;
  else if (which === 'writing') state.consent.writing = null;
  else if (which === 'email') state.consent.email = null;
  else throw new Error('revoke unattended, writing or email');
}

export function limitsOf(overlay) {
  const fill = (overlay.rules || []).filter((r) => r.effect === 'fill_only').map((r) => { const g = guardOf(r); return g ? g.name.toLowerCase().replace(/\s+/g, ' ') : '*'; });
  // With no rule, the limits the consent is given under are the default ones (graph.json), so a later widening fails it.
  const v = ruleValue(overlay, 'period_max') ?? (({ first, perRound }) => ({ catchUp: first, perRound }))(graph().search.recommended);
  const catchUp = v && typeof v === 'object' && Number.isInteger(v.catchUp) ? v.catchUp : null;
  return { periodMax: periodLimit(overlay, { ignoreCatchUp: true }), catchUp, fillOnly: [...new Set(fill)] };
}
// The most one period may hold under these limits: the catch-up number in the first period, else the number for each round.
const firstCap = (l) => (l.catchUp !== null && l.catchUp !== undefined ? l.catchUp : l.periodMax === null || l.periodMax === undefined ? Infinity : l.periodMax);
// True when the current limits are looser than the ones the consent was given under.
export function loosened(was, now) {
  if (!was) return false;
  if (was.periodMax !== null && (now.periodMax === null || now.periodMax > was.periodMax)) return true;
  if (firstCap(now) > firstCap({ catchUp: was.catchUp ?? null, periodMax: was.periodMax })) return true;
  if (was.fillOnly.includes('*') && !now.fillOnly.includes('*')) return true;
  return was.fillOnly.some((v) => v !== '*' && !now.fillOnly.includes(v) && !now.fillOnly.includes('*'));
}

export function consentStatus(state, profile, overlay) {
  const c = state.consent.unattended;
  if (!c) return { ok: false, reason: 'no_consent' };
  if (c.rulesHash !== rulesHash(profile, overlay) || loosened(c.limits, limitsOf(overlay))) return { ok: false, reason: 'rules_changed' };
  return { ok: true };
}

export function recordDryRun(state, record) {
  state.consent.dryRun.records.push({ ...record, submitted: false });
}
export function confirmDryRun(state, profile, overlay, now = Date.now()) {
  if (!consentStatus(state, profile, overlay).ok) throw new Error('record the unattended consent first');
  if (!state.consent.dryRun.records.length) throw new Error('the dry run has no records to review');
  state.consent.dryRun.confirmedAt = new Date(now).toISOString();
  state.consent.dryRun.rulesHash = rulesHash(profile, overlay);
}
export const dryRunDone = (state, profile, overlay) => Boolean(state.consent.dryRun.confirmedAt && state.consent.dryRun.rulesHash === rulesHash(profile, overlay));

// A company the person excluded, by its exact name, an alias or its domain (guards.mjs): no application, whatever the yes on file. The one home
// is the exclude_company rule in rules.json: no other copy is read.
export const companyExcluded = (job, profile, overlay) => guardExact(job, overlay, 'exclude_company');
// A company whose name only resembles a guarded one ("Meta Platforms, Inc." for an excluded "Meta"): the job waits for the person's yes in every
// mode, and the hold never expires.
export const guardNearMatch = (job, overlay) => guardNear(job, overlay, 'exclude_company') || guardNear(job, overlay, 'fill_only');

// ---- the unattended rules against one job ---------------------------------
// The lowest score of a fit job that an unattended submit takes with no yes from the person. One place, one number.
export const UNATTENDED_FIT_BAR = 90;
// A job the person picked at the pick is their own choice, so no "which jobs" limit holds it: not their rules (role words, place, level,
// excluded company, score floor) or the fit mark and bar. A pick is not a yes to a warning they never saw, so a layoff check still due and
// the review's holds keep it, as do the hard limits: the sites sending automatically may use, a suspected injection, and outside this file
// the consent, the test form, the yes tied to its form and the legal and new-answer permissions. The gate and the yes the person is asked
// for read this one rule, so they agree.
const ownChoice = (job) => job.kept === true;
const injected = (job) => (job.warnings || []).includes('injection_suspected');
// A job the unattended gate will never take (not a fit job, a score under the bar, a warning the review marked hold: a layoff, a stealth
// company, a recruiter post): in an auto mode it waits for the person's yes, and that yes sends it through the attended path. Pay is the
// review's to judge, from the posting and the person's note.
// With level words set, a verdict must say `levelHold: true|false`: a rank that left it out holds the job for the person's yes (a guard fails closed).
export const levelHeld = (job, profile = {}) => (((profile.unattended || {}).excludeLevels || []).length ? job.levelHold !== false : job.levelHold === true);
export const unattendedNeedsYes = (job, profile = {}, overlay = null) => Boolean(job.importLookalike) || (overlay !== null && guardNearMatch(job, overlay)) || injected(job) || (job.holdWarnings || []).length > 0 || (levelHeld(job, profile) && !ownChoice(job)) || (!ownChoice(job) && (job.mark !== 'fit' || typeof job.fit !== 'number' || job.fit < UNATTENDED_FIT_BAR));
// Under the person's score floor (unattended.minScore): such a job is not planned, prepared or sent on its own.
export const underFloor = (job, profile = {}) => { const floor = (profile.unattended || {}).minScore; return typeof floor === 'number' && !(typeof job.fit === 'number' && job.fit >= floor); };
export function unattendedRuleFailure(job, profile, overlay, now = Date.now()) {
  const u = profile.unattended;
  if (!u.hosts.includes('*') && !u.hosts.includes(job.ats)) return 'host_not_in_rules';
  if (injected(job)) return 'warning_blocks_unattended';
  // A warning the review marked hold (a layoff, a stealth company, a recruiter post: its judgment) keeps the job for the person.
  if (job.layoffDue) return 'layoff_check_pending';
  if ((job.holdWarnings || []).length) return 'warning_blocks_unattended';
  for (const l of activeLessons(overlay, now)) {
    if (l.effect === 'host_attended' && l.subject === job.ats) return 'lesson_host_attended';
    if (l.effect === 'company_attended' && String(job.company).toLowerCase() === String(l.subject).toLowerCase()) return 'lesson_company_attended';
  }
  // A company that only resembles a guarded one waits for the person's yes, also a job they picked: the pick did not name that company.
  if (guardNearMatch(job, overlay)) return 'guard_near_match';
  if (ownChoice(job)) return null;
  // Fail closed: only a review verdict of "yes" counts, for a remote job too (a "Remote - US only" job is not a yes for a person in Canada).
  // No verdict, "no" or "unsure" goes to attended. A verdict judged against other places is stale and never gets here (`verdictStale`).
  if (job.placeFit !== 'yes') return 'place_not_in_rules';
  // The levels the person never wants sent on their own are their words (`unattended.excludeLevels`). The review judges each job against them
  // and says so on its verdict (`levelHold`): such a job waits for the person's yes. Code never looks for those words in a title.
  if (levelHeld(job, profile)) return 'level_excluded';
  if (companyExcluded(job, profile, overlay)) return 'company_excluded';
  if (typeof job.fit !== 'number' || underFloor(job, profile)) return 'score_below_rule';
  // A possible job has a doubt the person decides. A fit job goes with no person only at a high score: measured, a pass of the check
  // is a fitting job 6.5 and 7.4 times in 10, and a score of 90 or more 8 of 8 and 59 of 63. Below the bar it waits for the person's yes.
  if (job.mark === 'possible') return 'possible_job';
  if (job.mark !== 'fit') return 'no_fit_mark';
  if (job.fit < UNATTENDED_FIT_BAR) return 'score_below_unattended_bar';
  return null;
}

// ---- apply next -----------------------------------------------------------
// Pure. ctx: {state, profile, overlay, mode, now, batchOpen}. A job is handed out only in an open batch.
// Returns {handout} or {refused} plus the jobs that must wait, each with its reason.
// A handed-out job counts as in flight for 20 minutes (a little longer than the slowest browser step) until it is submitted,
// filled, stopped or withdrawn. `all` hands out the whole set, one job per host: two jobs on the same host wait for each other, so
// no site sees many forms at once from one browser; each job keeps its own claim, its own `J may-submit` check and its own stops.
export const IN_FLIGHT_MS = 20 * 60000;
export const inFlight = (job, now = Date.now()) => Boolean(job.inFlight && now - Date.parse(job.inFlight.at) < IN_FLIGHT_MS);
export function applyNext(ctx) {
  const { state, profile, overlay, mode = 'attended', now = Date.now(), batchOpen, writingRulesText = '', all = false, workingFolder: folder } = ctx;
  const writingOk = writingConsentCurrent(state, writingRulesText);
  const queue = [];
  const out = (o) => ({ handout: null, handouts: [], refused: null, queue, ...o });
  if (!batchOpen) return out({ refused: 'no_batch' });
  let dry = false;
  if (mode === 'unattended') {
    // Only an auto mode hands out for an unattended submit; a person who went back to an attended mode keeps their consent on file
    // but nothing is submitted without a yes until they pick an auto mode again.
    if (profile.applyMode && profile.applyMode !== 'auto_no_new') return out({ refused: 'not_auto_mode' });
    const cs = consentStatus(state, profile, overlay);
    if (!cs.ok) return out({ refused: cs.reason });
    dry = !dryRunDone(state, profile, overlay);
  }
  // Positions per period: how many applications an unattended run makes in one period. The rest stay ranked in the
  // queue for the next period and none is dropped. No rule, or "none", means no limit.
  const limit = periodLimit(overlay, { profile, now, startAt: startAtOf(state) });
  let room = Infinity;
  if (mode === 'unattended' && limit !== null) {
    const start = periodStart(now, frequencyOf(profile));
    const done = (state.handouts || []).filter((h) => h.counted && Date.parse(h.at) >= start).length;
    if (done >= limit) return out({ refused: 'period_max', limit, done });
    room = limit - done;
  }
  const hostLast = new Set(activeLessons(overlay, now).filter((l) => l.effect === 'host_last').map((l) => l.subject));
  const cands = Object.values(state.jobs)
    .filter((j) => ['prepared', 'apply_ready'].includes(j.status) && (!j.fillReady || j.submitNow))
    .sort((a, b) => Number(hostLast.has(a.ats)) - Number(hostLast.has(b.ats)));
  const busy = new Set(cands.filter((j) => inFlight(j, now) && j.employerPosting).map((j) => hostOf(j.employerPosting.url)));
  const handouts = [];
  for (const job of cands) {
    if (inFlight(job, now) || job.mayAt) continue; // already handed out and still running, or past its last check: never twice
    const why = jobFailure({ job, state, profile, overlay, mode, now, writingOk });
    if (why) {
      queue.push({ key: job.key, reason: why });
      continue;
    }
    const host = hostOf(job.employerPosting.url);
    if (all && busy.has(host)) {
      queue.push({ key: job.key, reason: 'host_busy' }); // waits for its host to free up; never parked
      continue;
    }
    const skipFields = mode === 'unattended' && !writingOk && state.consent.unattended.optionalWriting === 'skip' ? (job.sheet.fields || []).filter((f) => f.tag === 'new_writing' && !f.required).map((f) => f.label) : [];
    const fillOnly = isFillOnly(job, overlay, profile);
    // The file a form takes is staged in the working folder just before the upload (`J uploads stage <key>`); the handout names that path.
    const source = (job.sheet.fields || []).some((f) => f.tag === 'upload') ? resumeSourceFor(job, profile) : null;
    const resume = source ? stagedPathFor(source, folder, job.key) : null;
    handouts.push({ key: job.key, url: job.employerPosting.url, host, sheetHash: job.sheet.hash, mode, dryRun: dry, fillOnly, submit: !dry && !fillOnly, skipFields, ...(resume ? { resume, stage: `J uploads stage ${job.key}`, unstage: `J uploads unstage ${job.key}` } : {}), ...(job.submitNow ? { fromFilled: true } : {}) });
    busy.add(host);
    if (!all || handouts.length >= room) break;
  }
  if (handouts.length) return out({ handout: handouts[0], handouts });
  return out({});
}

// Where the person applies this job: 'employer' (the skill applies on the employer's page), 'site' (the person applies on the
// job's own page on a job site, which the skill opens for them and does nothing on) or 'ask' (both exist and the person chose
// to be asked). A job with no job-site link takes the employer site under the apply mode.
export function applyPathOf(job, profile = {}) {
  if (job.applyVia === 'employer' || job.applyVia === 'site') return job.applyVia;
  if (!(job.siteLinks || []).length) return 'employer';
  const where = (profile.apply && profile.apply.where) || 'employer';
  if (where === 'site') return 'site';
  if (where === 'ask') return job.employerPosting ? 'ask' : 'site';
  return 'employer';
}

// A job that waits for the person's referral, in every apply mode: one the skill would send, on the employer's form, at a listed company
// whose referral is pending. It joins no approval and no round until the referral is in or the person applies without it. A job the person
// submits or opens themselves (a filled form, fill-only, a page the skill opens for them, a job site) shows the note and never waits.
// "Submit it now" on a filled form makes the skill send it, so the hold applies again: stored on the job, or (`submitNow`) when it is
// offered or recorded, before the yes lifts fill-only.
export const referralHeld = (job, profile = {}, overlay = { rules: [] }, { submitNow = false } = {}) => profile.applyMode !== 'open_only' && applyPathOf(job, profile) === 'employer' && (submitNow || ((!job.fillReady || job.submitNow) && !isFillOnly(job, overlay, profile))) && !openUrlOf(job, profile) && referralHold(profile, job) !== null;
// A stored stop, read where it is used: a referral hold that an earlier round stored counts only while the job's current route still holds
// it, so a switch to fill-only or to an opened page lets the job go on (`J apply next` then clears it). parkReasons gives the reasons
// that still count; the work list, the board and the report read them.
export const parkReasons = (job, profile = {}, overlay = { rules: [] }) => ((job.parked && job.parked.reasons) || []).filter((r) => r !== 'referral_pending' || referralHeld(job, profile, overlay));
export const parkedNow = (job, profile = {}, overlay = { rules: [] }) => parkReasons(job, profile, overlay).length > 0;

export function jobFailure({ job, state, profile, overlay, mode, now, writingOk = false }) {
  if (profile.applyMode === 'open_only') return 'open_only_mode'; // the page is opened for the person, never filled or submitted
  const path = applyPathOf(job, profile);
  if (path === 'site') return 'site_path'; // opened for the person, who applies there
  if (path === 'ask') return 'where_needs_answer'; // the choice joins the approval call; nothing is handed out before it
  // Only the employer's own posting, found exactly or confirmed, on any host off the deny list, is ever handed out.
  const ep = job.employerPosting;
  if (!ep || !['exact', 'confirmed'].includes(ep.confidence)) return 'no_employer_posting';
  if (job.openConfirmed !== true) return 'not_confirmed_open';
  if (isNeverAutomated(ep.url)) return 'platform_url';
  if (!/^https:\/\//.test(String(ep.url || ''))) return 'host_not_allowed';
  if (parkedNow(job, profile, overlay)) return 'parked';
  if (job.noChromeTools) return 'no_chrome_tools';
  if (!job.verifiedAt || now - Date.parse(job.verifiedAt) > graph().unattendedWindow.verifiedHours * HOUR) return 'not_verified_recently';
  if (!job.sheet || !job.sheet.passed) return 'sheet_not_checked';
  if (job.sheet.eeoMissing) return 'eeo_missing';
  // A resume given as text only has no file: a form that requires one holds this job, which asks once for the file.
  if (profile.resumeThin && [...(job.sheet.fields || []), ...(job.sheet.unanswered || [])].some((f) => NEEDS_HISTORY.test(f.label))) return 'needs_resume_file';
  if ((job.sheet.fields || []).some((f) => f.tag === 'upload') && profile.resumeSource && !(resumeSourceFor(job, profile) && fs.existsSync(resumeSourceFor(job, profile)))) return 'needs_resume_file';
  if (duplicateWithin(state, job, now, graph().unattendedWindow.duplicateDays)) return 'applied_to_company_title_within_90_days';
  if (inLedger(state, job)) return 'already_applied';
  // The same company and title as an application the person imported, under another link: it waits for their yes, in unattended runs too.
  if (job.importLookalike && mode === 'unattended' && !state.approvals[job.key]) return 'import_lookalike';
  if (companyExcluded(job, profile, overlay)) return 'company_excluded';
  if (referralHeld(job, profile, overlay)) return 'referral_pending';
  if (mode === 'attended') {
    // Nothing is submitted in fill-only, so no yes is needed, unless the company only resembles a guarded one: that waits for a yes.
    if (isFillOnly(job, overlay, profile) && !guardNearMatch(job, overlay)) return null;
    const a = state.approvals[job.key];
    if (!a) return 'no_recorded_yes';
    if (a.sheetHash !== job.sheet.hash) return 'sheet_changed_needs_new_yes';
    return null;
  }
  // A posting whose text changed after its review waits for the new review (`J work` lists it as review_due): the merge dropped its
  // place verdict, and a place hold set now would outlive that review. It is never parked.
  if (verdictStale(job, profile)) return 'review_due';
  // A job at a company the unanswered Referrals page asks about waits for that answer (referral.mjs referralListHolds).
  if (referralListHolds(state, profile, job)) return 'referral_list_unanswered';
  const rule = unattendedRuleFailure(job, profile, overlay, now);
  if (rule) return rule;
  return writingHold(job, state, profile, writingOk);
}

