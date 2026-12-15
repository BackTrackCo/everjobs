import { loadAnswers } from './answers.mjs';
import { loadOverlay } from './overlay.mjs';
import { SHEET_HOLDS, syncReferralState } from './prepare.mjs';
import { eeoTextOf } from './profile.mjs';
import { buildSheet, checkSheet } from './sheet.mjs';
import { loadState, updateState } from './store.mjs';
import { park, plainReason, unpark } from './work.mjs';
import { codeHash } from './paths.mjs';

// After the running version changes (a handover, or a reload), every hold is looked at once more. A hold is saved data: a fix in a new release
// does not lift it by itself. Code only does what code can know here: a reason this version no longer has is gone, a fact or a choice is now
// present, a sheet now builds clean. What waits for the person (an answer, a yes, a sign-in) stays, and nothing is answered for them.
// A released job goes back to prepare, never to sending: it passes each later check as a new job would. It changes no consent, no permission and
// no yes, so it is safe to run twice.

// Every reason this version parks a job for (`J stop --kind`, the sheet check, the referral hold) and every reason of a held line.
export const PARK_REASONS = [...SHEET_HOLDS, 'referral_pending', 'captcha', 'login', 'email_code', 'assessment', 'account', 'upload_blocked', 'injection_suspected', 'fill_problem'];
export const HELD_LINE_REASONS = ['source_empty', 'tenjin_setup', 'tenjin_missing', 'chrome_disconnected', 'no_chrome_tools', 'stopped'];
// The reasons that only the person (or the live page) can settle: the re-check leaves them held.
const PERSON_REASONS = ['captcha', 'login', 'email_code', 'assessment', 'account', 'upload_blocked', 'injection_suspected', 'fill_problem'];
const LIVE = ['shortlisted', 'prepared', 'apply_ready'];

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
const nextOf = (r) => NEXT[r] || (PERSON_REASONS.includes(r) ? 'it needs you at the page, then J unpark' : 'J work lists it');

// Whether one reason still applies. `true` stays, `false` is lifted. Only what code can calculate lifts a reason that is still known.
function stillApplies(job, reason, profile, answers, overlay) {
  if (!PARK_REASONS.includes(reason)) return false;
  if (reason === 'needs_facts') return !(job.missingFacts || []).every((k) => (profile.facts || {})[k] !== undefined && profile.facts[k] !== '');
  if (reason === 'eeo_missing') return !eeoTextOf(profile);
  if (reason === 'needs_resume_file') return Boolean(profile.resumeThin);
  if (['unknown_field', 'forbidden_field', 'form_changed'].includes(reason)) {
    if (!job.questions) return true;
    try { return !checkSheet(buildSheet({ job, questions: job.questions, profile, answers, drafts: job.drafts || {}, overlay })).ok; } catch { return true; }
  }
  return true; // referral_pending is settled by syncReferralState; the others wait for the person
}

export function recheckHolds({ profile }) {
  return updateState((s) => {
    const overlay = loadOverlay();
    const answers = loadAnswers().entries;
    const res = { released: 0, droppedLines: 0, stillHeld: [] };
    // referral holds first: the one lifter that already exists
    const held = Object.values(s.jobs).filter((j) => j.parked && j.parked.reasons.includes('referral_pending')).map((j) => j.key);
    syncReferralState(s, profile);
    res.released += held.filter((k) => !s.jobs[k].parked).length;
    for (const j of Object.values(s.jobs)) {
      if (!j.parked || !Array.isArray(j.parked.reasons) || !LIVE.includes(j.status)) continue;
      const keep = j.parked.reasons.filter((r) => stillApplies(j, r, profile, answers, overlay));
      const lifted = j.parked.reasons.length - keep.length;
      if (keep.length) {
        if (lifted) park(j, keep);
        res.stillHeld.push({ key: j.key, company: j.company, title: j.title, reasons: keep.map(plainReason), next: [...new Set(keep.map(nextOf))] });
        continue;
      }
      unpark(j);
      res.released++;
      // Back to the step before the hold: the sheet is built again by prepare, and every later check runs as for a new job.
      if (j.status !== 'shortlisted') { j.status = 'shortlisted'; delete j.sheet; j.awaitingApproval = false; j.needsWriting = false; j.mayAt = null; j.inFlight = null; }
    }
    // a held line of a reason this version does not have is dropped; the lines that sources and stops write are rewritten by them
    const lines = (s.held || []).filter((h) => HELD_LINE_REASONS.includes(h.reason));
    res.droppedLines = (s.held || []).length - lines.length;
    s.held = lines;
    return res;
  });
}

// Runs once for each change of version: the mark is the hash of the code that runs. Waits while a batch is open (the caller checks).
export function recheckDue(state = loadState()) {
  let mark = null;
  try { mark = codeHash(); } catch {}
  return mark !== null && ((state.release || {}).recheck || {}).mark !== mark ? mark : null;
}
export function runRecheck({ profile, mark, now = Date.now() }) {
  const res = recheckHolds({ profile });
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
