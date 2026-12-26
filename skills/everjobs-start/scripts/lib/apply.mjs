import fs from 'node:fs';
import { graph } from './graph.mjs';
import { duplicateWithin } from './dedupe.mjs';
import { holdsOf } from './store.mjs';
import { actionOf, verdictStale, wantsForm } from './wants.mjs';
import { isFillOnly } from './fillonly.mjs';
import { openUrlOf } from './open.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';
import { applySystemOf, hostOf, isNeverAutomated, systemHostsOf } from './platforms.mjs';
import { parseBoardUrl } from './boards.mjs';
import { resumeSourceFor, stagedPathFor } from './uploads.mjs';
import { inLedger } from './import.mjs';
import { NEEDS_HISTORY } from './sheet.mjs';
import { referralHold, referralListHolds } from './referral.mjs';
import { guardExact, guardNear } from './guards.mjs';
import { activeLessons, ruleValue } from './overlay.mjs';
import { allows } from './modes.mjs';
import { placesOf, remoteOf } from './profile.mjs';
import { placesUsed } from './sends.mjs';


// ---- unattended consent -------------------------------------------------
// The positions rule: a number, or no limit. The person's words and date are kept with the rule.
// The number counts for each round (one period of the search interval), whatever the interval: every hour, every day or every week.
// The rule is a number (the number for each round), 'none', or {catchUp, perRound, at}: a first-run catch-up, then a number for each
// round. The catch-up applies once, to the period the rule was recorded in, and is not carried over. A rule saved with the older key
// `perDay` reads as the number for each round. A most, not a target.
// With no rule saved, the number is the default of graph.json (`search.recommended`), as the search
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
// How many more applications may go out on their own in this period: the person's number less the places taken (sends.mjs).
export function sendRoom(state, profile, overlay, now = Date.now()) {
  const limit = periodLimit(overlay, { profile, now, startAt: startAtOf(state) });
  return limit === null ? Infinity : Math.max(0, limit - placesUsed(state, profile, now));
}

// Sending automatically reads the search as the person last set it (placesOf, remoteOf): the review judges each job's place against it, so
// it needs a place, or remote for a person who works only remote (no city, and the review judges each remote job by where they live).
export function unattendedProblems(profile) {
  return placesOf(profile).length || remoteOf(profile) === true ? [] : ['no place (a city, or remote for a person who works only remote)'];
}

// Only an attended yes records it: the switch into sending automatically (`J start record`), or `J consent record unattended` after
// the rules were shown back.
export function recordConsent(state, profile, now = Date.now()) {
  const problems = unattendedProblems(profile);
  if (problems.length) throw new Error(`cannot record consent: ${problems.join('; ')}`);
  state.consent.unattended = { at: new Date(now).toISOString() };
  state.consent.dryRun = { records: [], confirmedAt: null };
  return state.consent.unattended;
}

export function revokeConsent(state, which) {
  if (which === 'unattended') state.consent.unattended = null;
  else if (which === 'email') state.consent.email = null;
  else throw new Error('revoke unattended or email');
}

// The one yes: the switch into sending automatically. The person's later changes to their settings and rules never turn it off.
export function consentStatus(state) {
  return state.consent.unattended ? { ok: true } : { ok: false, reason: 'no_consent' };
}

export function recordDryRun(state, record) {
  state.consent.dryRun.records.push({ ...record, submitted: false });
}
export function confirmDryRun(state, now = Date.now()) {
  if (!consentStatus(state).ok) throw new Error('record the unattended consent first');
  if (!state.consent.dryRun.records.length) throw new Error('the dry run has no records to review');
  state.consent.dryRun.confirmedAt = new Date(now).toISOString();
}
export const dryRunDone = (state) => Boolean(state.consent.dryRun.confirmedAt);
// A test fill (a dry run: handed out before any test form was confirmed), while its step runs. A bot check after its fill makes it the one
// form the person sees first (`J stop`).
export const isTestFill = (state, j) => Boolean(j && j.inFlight && j.inFlight.dryRun) && !dryRunDone(state);
export function keepTestFill(state, key) {
  if (isTestFill(state, state.jobs[key]) && !state.consent.dryRun.records.some((x) => x.key === key)) recordDryRun(state, { key });
}
// The test fill (dry run) is one form the person sees before anything goes out on its own: once one is filled, it waits for their yes
// (`J ask dryrun`, then `J dryrun confirm`). A job they skipped, or one that ended, no longer waits: the next round fills another. So does
// a test form whose tab is gone: the plain bot-check stop drops its record (J stop).
export function testFormWaiting(state) {
  const r = [...(state.consent.dryRun.records || [])].reverse().find((x) => state.jobs[x.key] && ['prepared', 'apply_ready'].includes(state.jobs[x.key].status));
  return r ? state.jobs[r.key] : null;
}

// A company the person excluded, by its exact name, an alias or its domain (guards.mjs): no application, whatever the yes on file. The one home
// is the exclude_company rule in rules.json: no other copy is read.
export const companyExcluded = (job, profile, overlay) => guardExact(job, overlay, 'exclude_company');
// A company whose name only resembles a guarded one ("Meta Platforms, Inc." for an excluded "Meta"): the job waits for the person's yes in every
// mode, and the hold never expires.
export const guardNearMatch = (job, overlay) => guardNear(job, overlay, 'exclude_company') || guardNear(job, overlay, 'fill_only');

// ---- what goes out with no yes --------------------------------------------
// What to do with a job is the reader's answer from the person's words, or their pick of this one job (wants.mjs actionOf). Code never adds a
// reason to send: below are the few things that hold a `send` for the person's yes. The report, the queue, the handout and the last check
// before the submit all ask here, so they agree, and none of them asks whether the person is in the chat.
export function needsYes(job, profile, overlay, now = Date.now()) {
  // A warning the reader marked hold (a scam sign, a stealth company, a recruiter post): a pick is no yes to a warning they never saw.
  if ((job.warnings || []).includes('injection_suspected') || holdsOf(job).length) return 'warning_needs_yes';
  if (activeLessons(overlay, now).some((l) => l.effect === 'company_attended' && String(job.company).toLowerCase() === String(l.subject).toLowerCase())) return 'lesson_company_attended';
  if (guardNearMatch(job, overlay)) return 'guard_near_match';
  if (actionOf(job) !== 'send') return 'not_a_send';
  // An answer the skill wrote, unless they let Send automatically send those ('answers', on the setup card).
  if (((job.sheet || {}).fields || []).some((f) => f.tag === 'new_writing') && !allows(profile, 'answers')) return 'new_answer_needs_yes';
  return null;
}
// Sending automatically is on and its consent stands. In every other mode each form needs a yes.
const sendsAlone = (state, profile) => (profile || {}).applyMode === 'auto_no_new' && consentStatus(state).ok;
// Their yes to exactly the form as it is now.
export const hasYes = (state, job) => Boolean(job.sheet) && (state.approvals[job.key] || {}).sheetHash === job.sheet.hash;
// Whether the person is asked for this form's yes. A form that is only filled needs none, unless its company only resembles a guarded one.
export function yesNeeded(state, profile, job, overlay) {
  if (hasYes(state, job) || (profile || {}).applyMode === 'open_only' || referralHeld(job, profile, overlay)) return false;
  if (isFillOnly(job, overlay, profile)) return guardNearMatch(job, overlay);
  return !sendsAlone(state, profile) || (!verdictStale(job, profile) && needsYes(job, profile, overlay) !== null);
}
// Why a form with no yes does not go out on its own now, or null. `taken`: the places of this period's number that are used.
export function aloneFailure({ job, state, profile, overlay, now, taken }) {
  if (!sendsAlone(state, profile)) return 'no_recorded_yes';
  if (verdictStale(job, profile)) return 'review_due'; // its posting or their words changed: it is read again first
  if (referralListHolds(state, profile, job)) return 'referral_list_unanswered';
  const why = needsYes(job, profile, overlay, now);
  if (why) return why;
  const limit = periodLimit(overlay, { profile, now, startAt: startAtOf(state) });
  return limit !== null && taken >= limit ? 'period_max' : null;
}

// ---- apply next -----------------------------------------------------------
// Pure. ctx: {state, profile, overlay, now, batchOpen}. A job is handed out only in an open batch.
// Returns {handout} or {refused} plus the jobs that must wait, each with its reason. A reason in STOPS is stored on the job as its stop
// (`J apply next`); every other one ends by itself or with the person's yes.
export const STOPS = ['open_only_mode', 'site_path', 'where_needs_answer', 'no_apply_link', 'platform_url', 'host_not_allowed', 'eeo_missing', 'needs_resume_file', 'applied_to_company_title_within_90_days', 'already_applied', 'company_excluded', 'referral_pending'];
// A handed-out job counts as in flight for 20 minutes (a little longer than the slowest browser step) until it is submitted,
// filled, stopped or withdrawn. `all` hands out the whole set, one job per company board: two jobs on the same board wait for each
// other, so no company sees many forms at once from one browser; each job keeps its own claim, its own `J may-submit` check and its own stops.
export const IN_FLIGHT_MS = 20 * 60000;
export const inFlight = (job, now = Date.now()) => Boolean(job.inFlight && now - Date.parse(job.inFlight.at) < IN_FLIGHT_MS);
// A slot is a company board (its hiring system and board token, as greenhouse:acme), or the host for a job with no board (an employer's own site).
// A board page stored with no token (a link a first read followed, or one the lookup found) still names its board in its URL.
const slotOf = (ep) => {
  const board = ep.token ? { ats: ep.system, token: ep.token } : parseBoardUrl(ep.url);
  return board && board.token ? `${board.ats}:${board.token}` : hostOf(ep.url);
};
// The site a bot check pauses: the hiring system with all its hosts (graph.json applyHostNames), else the host.
const siteOf = (url) => applySystemOf(url) || hostOf(url);
// After a bot check (a captcha stop), its whole site gets no new handout for `captchaPauseMinutes` (graph.json); other sites go on, and forms
// already handed out finish. The stop keeps the page the check showed on (`url`, J stop), also on a first read with no form page stored yet.
export function pausedSites(state, now = Date.now()) {
  const ms = graph().captchaPauseMinutes * 60000;
  return new Set((state.stops || []).filter((s) => s.kind === 'captcha' && s.url && now - Date.parse(s.at) < ms).map((s) => siteOf(s.url)));
}
// What the browser needs from the handout: every host the form may redirect to, and the sheet as it is now (the approval card can be
// older), each field's id, question and value, and a date's parts. The browser fills exactly these, plus the `alsoFill` of `J sheet check --live`.
export const toFill = (f) => ({ id: f.id, label: f.label, ...(f.parent ? { after: f.parent } : {}), value: f.value, ...(f.parts ? { parts: f.parts } : {}) });
const applyPage = (job) => ({ hosts: systemHostsOf(job.employerPosting.url), fields: (job.sheet.fields || []).map(toFill) });
export function applyNext(ctx) {
  const { state, profile, overlay, now = Date.now(), batchOpen, all = false, workingFolder: folder } = ctx;
  const queue = [];
  const out = (o) => ({ handout: null, handouts: [], refused: null, queue, ...o });
  if (!batchOpen) return out({ refused: 'no_batch' });
  if (state.sendPause) return out({ refused: 'sending_paused' });
  // One test form at a time comes before anything goes out with no yes: it waits for the person's look, and no other is filled until then.
  const dry = !dryRunDone(state);
  let testForm = dry && Boolean(testFormWaiting(state) || Object.values(state.jobs).some((j) => isTestFill(state, j) && inFlight(j, now)));
  // Positions per period: how many applications go out with no yes in one period. The rest stay ranked for the next one, and none is dropped.
  let taken = placesUsed(state, profile, now);
  const cands = Object.values(state.jobs).filter((j) => ['prepared', 'apply_ready'].includes(j.status) && (!j.fillReady || j.submitNow));
  const busy = new Set(cands.filter((j) => inFlight(j, now) && j.employerPosting).map((j) => slotOf(j.employerPosting)));
  const paused = pausedSites(state, now);
  const handouts = [];
  for (const job of cands) {
    if (inFlight(job, now) || job.mayAt) continue; // already handed out and still running, or past its last check: never twice
    const fillOnly = isFillOnly(job, overlay, profile);
    const alone = !hasYes(state, job) && (!fillOnly || guardNearMatch(job, overlay) || !wantsForm(job)); // a fill sends nothing, so it needs no yes
    const why = jobFailure({ job, state, profile, overlay, now }) || (alone ? aloneFailure({ job, state, profile, overlay, now, taken }) || (testForm ? 'test_form_waits' : null) : !fillOnly && verdictStale(job, profile) ? 'review_due' : null);
    if (why) {
      queue.push({ key: job.key, reason: why });
      continue;
    }
    if (paused.has(siteOf(job.employerPosting.url))) {
      queue.push({ key: job.key, reason: 'site_paused' }); // a bot check paused its site; never parked
      continue;
    }
    const slot = slotOf(job.employerPosting);
    if (all && busy.has(slot)) {
      queue.push({ key: job.key, reason: 'host_busy' }); // waits for its board to free up; never parked
      continue;
    }
    const host = hostOf(job.employerPosting.url);
    const dryRun = alone && dry;
    // The file a form takes is staged in the working folder just before the upload (`J uploads stage <key>`); the handout names that path.
    const source = (job.sheet.fields || []).some((f) => f.tag === 'upload') ? resumeSourceFor(job, profile) : null;
    const resume = source ? stagedPathFor(source, folder, job.key) : null;
    handouts.push({ key: job.key, url: job.employerPosting.url, host, sheetHash: job.sheet.hash, dryRun, fillOnly, submit: !dryRun && !fillOnly, ...(resume ? { resume, stage: `J uploads stage ${job.key}`, unstage: `J uploads unstage ${job.key}` } : {}), ...(job.submitNow ? { fromFilled: true, ...((job.fillReady || {}).tab ? { tab: job.fillReady.tab } : {}) } : {}), ...applyPage(job) });
    busy.add(slot);
    taken += 1;
    testForm ||= dryRun;
    if (!all) break;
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
// A stop the person is told about: not one on a form they no longer want, unless that form may be out.
export const stopTold = (job) => wantsForm(job) || Boolean(job.unknownSend);
// A form that only the person can move on: parked on a hold, held for a referral, opened for them (a job-site page or open only), filled and
// waiting for their submit, or (in an auto mode) in need of their yes. The sets (sets.mjs) and the period's places (work.mjs) read it.
export function withPerson(state, job, profile = {}, overlay = { rules: [] }) {
  if (parkedNow(job, profile, overlay) || referralHeld(job, profile, overlay) || job.openedAt || job.siteShownAt || job.fillReady) return true;
  return job.status !== 'shortlisted' && profile.applyMode === 'auto_no_new' && yesNeeded(state, profile, job, overlay);
}

// What stops a job in every case, its yes or their permission aside.
export function jobFailure({ job, state, profile, overlay, now }) {
  if (profile.applyMode === 'open_only') return 'open_only_mode'; // the page is opened for the person, never filled or submitted
  const path = applyPathOf(job, profile);
  if (path === 'site') return 'site_path'; // opened for the person, who applies there
  if (path === 'ask') return 'where_needs_answer'; // the choice joins the approval call; nothing is handed out before it
  // Only a page that code checked exactly is handed out: a link that exists, https, off the deny list.
  const ep = job.employerPosting;
  if (!ep) return 'no_apply_link';
  if (isNeverAutomated(ep.url)) return 'platform_url';
  if (!/^https:\/\//.test(String(ep.url || ''))) return 'host_not_allowed';
  if (parkedNow(job, profile, overlay)) return 'parked';
  if (job.noChromeTools) return 'no_chrome_tools';
  if (!job.sheet || !job.sheet.passed) return 'sheet_not_checked';
  if (job.sheet.eeoMissing) return 'eeo_missing';
  // A resume given as text only has no file: a form that requires one holds this job, which asks once for the file.
  if (profile.resumeThin && [...(job.sheet.fields || []), ...(job.sheet.unanswered || [])].some((f) => NEEDS_HISTORY.test(f.label))) return 'needs_resume_file';
  if ((job.sheet.fields || []).some((f) => f.tag === 'upload') && profile.resumeSource && !(resumeSourceFor(job, profile) && fs.existsSync(resumeSourceFor(job, profile)))) return 'needs_resume_file';
  if (duplicateWithin(state, job, now, graph().unattendedWindow.duplicateDays)) return 'applied_to_company_title_within_90_days';
  if (inLedger(state, job)) return 'already_applied';
  if (companyExcluded(job, profile, overlay)) return 'company_excluded';
  return referralHeld(job, profile, overlay) ? 'referral_pending' : null;
}
