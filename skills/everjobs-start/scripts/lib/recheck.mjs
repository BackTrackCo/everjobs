import { loadAnswers } from './answers.mjs';
import { resumeHeld } from './held.mjs';
import { loadOverlay } from './overlay.mjs';
import { scriptsHash } from './paths.mjs';
import { eeoTextOf } from './profile.mjs';
import { buildSheet, checkSheet } from './sheet.mjs';
import { loadState, updateState } from './store.mjs';
import { park, plainReason, unpark } from './work.mjs';

// After the running version changes (a handover, or a reload), every hold is looked at once more. A hold is saved data: a fix in a new release
// does not lift it by itself. A guard fails closed, so a hold stays unless one of two things lifts it:
//  (a) code can settle it: a fact or a choice is now present (resumeHeld), or the sheet now builds clean with this version's code;
//  (b) its reason is on RETIRED_REASONS, the list that a release names for reasons that the code on main has already retired.
// A reason this version does not know stays held and is listed in the report: it may be a newer version's guard (a rollback keeps it).
// What waits for the person (an answer, a yes, a sign-in) stays, and nothing is answered for them. A released job goes back to prepare, never
// to sending, and passes each later check as a new job would. No consent, permission or yes changes, so it is safe to run twice.
export const RETIRED_REASONS = [];
const LIVE = ['shortlisted', 'prepared', 'apply_ready'];
const SHEET_CODE = ['unknown_field', 'forbidden_field', 'form_changed'];

const NEXT = {
  needs_facts: 'answer the questions that J ask facts shows',
  eeo_missing: 'answer the demographic choice that J ask facts shows',
  needs_resume_file: 'give a resume file or the text of your work history',
  unknown_field: 'a field of the form is not mapped, so J work lists it for the next round',
  forbidden_field: 'the form asks for something that is never filled, so you apply to it yourself or skip it',
  form_changed: 'the form changed, so J work lists it for the next round',
  referral_pending: 'say J referral in or without for that company',
  fill_problem: 'J work lists it, and a stop is lifted with J unpark after you looked at it',
};
const PAGE = ['captcha', 'login', 'email_code', 'assessment', 'account', 'upload_blocked', 'injection_suspected'];
const nextOf = (r) => NEXT[r] || (PAGE.includes(r) ? 'it needs you at the page, then J unpark' : 'J work lists it, and it stays held until it is settled');

// Whether one reason still applies. Only a reason that code settles, or that a release retired, is lifted.
function stillApplies(job, reason, { profile, answers, overlay, retired }) {
  if (retired.includes(reason)) return false;
  if (reason === 'needs_facts') return !(job.missingFacts || []).every((k) => (profile.facts || {})[k] !== undefined && profile.facts[k] !== '');
  if (reason === 'eeo_missing') return !eeoTextOf(profile);
  if (reason === 'needs_resume_file') return Boolean(profile.resumeThin);
  if (SHEET_CODE.includes(reason) && job.questions) {
    try { return !checkSheet(buildSheet({ job, questions: job.questions, profile, answers, drafts: job.drafts || {}, overlay })).ok; } catch { return true; }
  }
  return true;
}

export function recheckHolds({ profile, retired = RETIRED_REASONS }) {
  // the lifter that already exists: facts, the EEO choice and the referral hold, for a job held for that one reason
  const res = { released: resumeHeld(profile), droppedLines: 0, stillHeld: [] };
  return updateState((s) => {
    const ctx = { profile, answers: loadAnswers().entries, overlay: loadOverlay(), retired };
    for (const j of Object.values(s.jobs)) {
      if (!j.parked || !Array.isArray(j.parked.reasons) || !LIVE.includes(j.status)) continue;
      const keep = j.parked.reasons.filter((r) => stillApplies(j, r, ctx));
      if (keep.length) {
        if (keep.length < j.parked.reasons.length) park(j, keep);
        res.stillHeld.push({ key: j.key, company: j.company, title: j.title, reasons: keep.map(plainReason), next: [...new Set(keep.map(nextOf))] });
        continue;
      }
      unpark(j);
      res.released++;
      // Back to the step before the hold: the sheet is built again by prepare, and every later check runs as for a new job.
      if (j.status !== 'shortlisted') { j.status = 'shortlisted'; delete j.sheet; j.awaitingApproval = false; j.needsWriting = false; j.mayAt = null; j.inFlight = null; }
    }
    // a held line of a retired reason is dropped. Every other line stays: the sources and stops that wrote it rewrite it.
    const lines = (s.held || []).filter((h) => !retired.includes(h.reason));
    res.droppedLines = (s.held || []).length - lines.length;
    s.held = lines;
    return res;
  });
}

// Runs once for each change of version: the mark is the hash of every file of scripts/. Waits while a batch is open (the caller checks).
export function recheckDue(state = loadState()) {
  let mark = null;
  try { mark = scriptsHash(); } catch {}
  return mark !== null && ((state.release || {}).recheck || {}).mark !== mark ? mark : null;
}
export function runRecheck({ profile, mark, now = Date.now(), retired }) {
  const res = recheckHolds({ profile, retired });
  updateState((s) => { (s.release ||= { reload: null, did: [] }).recheck = { mark, at: new Date(now).toISOString(), released: res.released, droppedLines: res.droppedLines, stillHeld: res.stillHeld, reported: false }; });
  return res;
}

// The line for the next report, once: how many held jobs the update released and how many are still held, with the next step.
export function recheckForReport() {
  const r = (loadState().release || {}).recheck;
  if (!r || r.reported) return null;
  updateState((s) => { s.release.recheck.reported = true; });
  if (!r.released && !r.droppedLines && !r.stillHeld.length) return null;
  const held = r.stillHeld.length ? `\n${r.stillHeld.slice(0, 10).map((h) => `- ${h.company}, ${h.title}: ${h.reasons.join(', ')}. Next: ${h.next.join('; ')}.`).join('\n')}${r.stillHeld.length > 10 ? `\n- and ${r.stillHeld.length - 10} more (J work lists them)` : ''}` : '';
  return `After the update I looked at every held job again. Released: ${r.released}, and each goes through the normal checks again as a new job would. Still held: ${r.stillHeld.length}.${held}`;
}
