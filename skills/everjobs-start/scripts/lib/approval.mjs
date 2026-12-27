import { isFillOnly } from './fillonly.mjs';
import { applyPathOf, companyExcluded, consentStatus, dryRunDone, ownPick, personLimit, referralHeld, unattendedRuleFailure, writingHold } from './apply.mjs';
import { inLedger } from './import.mjs';
import { referralListHolds } from './referral.mjs';
import { verdictStale } from './wants.mjs';
import { checkFilled, placesSpent, sendHeld } from './sends.mjs';
import { roundTake } from './round.mjs';
import { payStale } from './sheet.mjs';

// What the person is told after every approval, from code and as given: what was and was not submitted. It names companies
// only, never personal details. The model never says it is "recording your yes" without this line.
export const CHROME_STEPS = 'To turn it on: install the Claude in Chrome extension if it is not installed, then exit and run `claude --chrome --resume`.';

export function stateLine(state, profile, overlay, keys) {
  const names = (ks) => [...new Set(ks.map((k) => state.jobs[k].company))].join(', ');
  const filling = keys.filter((k) => isFillOnly(state.jobs[k], overlay, profile));
  const applying = keys.filter((k) => !filling.includes(k));
  const parts = ['Submitted: none.'];
  if (filling.length) parts.push(`Filling, never submitting: ${names(filling)}.`);
  if (applying.length) parts.push(`Applying next: ${names(applying)}.`);
  if (state.chrome === 'off' && keys.length) parts.push(`Waiting: Claude in Chrome is off in this session, so nothing fills or submits yet. ${CHROME_STEPS}`);
  return parts.join(' ');
}

// The last check right before the submit click, and the only one: there is no hook. It says no when the job changed after its
// yes or its handout: sending paused, fill-only turned on, the yes withdrawn, the sheet hash changed or no longer passes, the batch
// closed, a stop recorded, the job already submitted or already past this check, a company since excluded, or the job site chosen as
// the place to apply. Then the filled form itself: `filled` is the read-back of this step's own tab ({step, tab, url, read}), and
// with none, or with a required field left blank (sends.mjs checkFilled), the answer is no.
// In an unattended batch there is no yes on file; the job must have been handed out for a submit, and the consent, its rules
// hash, the dry run, the two numbers and the apply mode must all still hold, and the job must still pass the
// unattended rules that its handout passed (a board refresh after the handout can clear its place verdict).
export function maySubmit(state, profile, overlay, key, sheetHash, batchActive, { now = Date.now(), mode = 'attended', filled = {} } = {}) {
  const job = state.jobs[key];
  if (!job) return { ok: false, why: 'unknown_job' };
  if (!batchActive) return { ok: false, why: 'batch_closed' };
  if (sendHeld(state, overlay, job.company)) return { ok: false, why: 'sending_paused' };
  if (job.status === 'shortlisted') return { ok: false, why: 'sheet_changed' }; // back with the writer: the note or the posting changed the pay
  if (!['prepared', 'apply_ready'].includes(job.status) || inLedger(state, job)) return { ok: false, why: 'already_applied' };
  if (profile.applyMode === 'open_only') return { ok: false, why: 'open_only_mode' };
  // Only the employer's own form is submitted: not a job the person chose to apply to on a job site, nor one waiting for that choice.
  { const route = applyPathOf(job, profile); if (route !== 'employer') return { ok: false, why: route === 'site' ? 'site_path' : 'where_needs_answer' }; }
  if (isFillOnly(job, overlay, profile)) return { ok: false, why: 'fill_only' };
  if (job.parked || job.noChromeTools) return { ok: false, why: 'stopped' };
  if (!job.sheet || job.sheet.hash !== sheetHash) return { ok: false, why: 'sheet_changed' };
  if (job.sheet.passed !== true) return { ok: false, why: 'sheet_not_passed' };
  if (job.mayAt) return { ok: false, why: 'already_checked' };
  if (payStale(job, profile)) return { ok: false, why: 'sheet_changed' };
  if (companyExcluded(job, profile, overlay)) return { ok: false, why: 'company_excluded' };
  if (referralHeld(job, profile, overlay)) return { ok: false, why: 'referral_pending' };
  const h = job.inFlight;
  if (!h) return { ok: false, why: 'not_handed_out' };
  if (!h.step || h.step !== filled.step) return { ok: false, why: 'step_over' };
  if (h.sheetHash !== sheetHash) return { ok: false, why: 'sheet_changed' };
  if (mode === 'unattended') {
    if (h.mode !== 'unattended' || h.submit !== true) return { ok: false, why: 'not_handed_out_for_submit' };
    // A posting that changed after its review (also while the form was filled) is reviewed again before any automatic submit.
    if (verdictStale(job, profile)) return { ok: false, why: 'review_due' };
    if (profile.applyMode !== 'auto_no_new') return { ok: false, why: 'not_auto_mode' }; // a profile with no mode is attended
    if (referralListHolds(state, profile, job)) return { ok: false, why: 'referral_list_unanswered' };
    const cs = consentStatus(state);
    if (!cs.ok) return { ok: false, why: cs.reason };
    if (!dryRunDone(state)) return { ok: false, why: 'dry_run_not_confirmed' };
    // A new review during the fill (a possible mark, a lower score, a warning with a hold) is read here too: the same rules as the handout.
    const rule = unattendedRuleFailure(job, profile, overlay, now);
    if (rule) return { ok: false, why: rule };
    const held = writingHold(job, profile);
    if (held) return { ok: false, why: held };
    const limit = personLimit(overlay, { profile, now });
    if (limit !== null && placesSpent(state, limit.since) >= limit.max) return { ok: false, why: 'period_max' };
    const take = roundTake(state, overlay, now);
    if (!ownPick(state, key) && placesSpent(state, take.since, (k) => ownPick(state, k)) >= take.number) return { ok: false, why: 'round_full' };
  } else {
    const a = state.approvals[key];
    if (!a || a.sheetHash !== sheetHash) return { ok: false, why: 'no_yes' };
  }
  return checkFilled(job, filled, profile);
}

// An application the skill sent after the person's yes: not one they submitted themselves from a filled tab or a page it opened.
const sentAfterYes = (state, key) => { const j = state.jobs[key]; return Boolean(j) && j.status === 'submitted' && !j.fillOnly && !j.openedAt && !j.send?.kept; };
// The applications the person said yes to that went out, and, newest yes first, how many in a row went out with nothing changed between the
// first time their page showed and the yes (a yes records `changed` when the sheet it covers is not the one first shown). The offer to send
// on their own reads it: never before 3 in a row.
export const LATER_FLOOR = 3;
export function approvedSent(state) {
  const sent = Object.entries(state.approvals || {}).filter(([k]) => sentAfterYes(state, k)).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at)));
  const edited = sent.findIndex(([, a]) => a.changed === true);
  return { approved: sent.length, unchanged: edited < 0 ? sent.length : edited };
}
// The applications an attended round handed out to send (`tellSent`) that went out since the person was last told: the line after a send
// names each one once. A send the person was not there for shows up in the morning message instead.
export const sentToTell = (state) => Object.values(state.jobs).filter((j) => j.tellSent && j.status === 'submitted');
