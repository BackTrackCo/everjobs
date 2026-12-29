import { applyOp, bump, loadState, updateState } from './store.mjs';
import { buildSheet, checkSheet, formNow, formStale, parseGreenhouseQuestions, restsOn } from './sheet.mjs';
import { loadAnswers } from './answers.mjs';
import { guardedFetch } from './net.mjs';
import { questionsUrl } from './platforms.mjs';
import { park, plannedJobs, unpark } from './work.mjs';
import { loadOverlay } from './overlay.mjs';
import { readForm } from './writing.mjs';
import { referralHold } from './referral.mjs';
import { nextSet } from './sets.mjs';

// The sheet check, shared by `J sheet check` and the prepare step: a passing sheet moves a prepared job to apply_ready; a
// failing one parks the job with the reason and the names of what is missing.
export const SHEET_HOLDS = ['needs_facts', 'unknown_field', 'forbidden_field', 'ai_use_never', 'same_label', 'form_changed', 'eeo_missing', 'needs_resume_file'];
// The holds the sheet did not cause (a login, an assessment or a bot check from `J stop`, a referral): a new sheet keeps them.
const otherHolds = (job) => (job.parked ? job.parked.reasons.filter((x) => !SHEET_HOLDS.includes(x)) : []);
// Lifts the holds the sheet caused; the others stay as they are.
const liftSheetHolds = (job) => {
  const kept = otherHolds(job);
  if (!kept.length) unpark(job);
  else if (kept.length < job.parked.reasons.length) park(job, kept);
};
export function checkJobSheet(job, live = null, profile = {}) {
  // Something the writer read has changed: the form goes back to the writer. A helper that is filling it is refused at its last check.
  if (job.sheet.readAgain) {
    job.sheet.passed = false;
    Object.assign(job, { needsWriting: true, awaitingApproval: false, inFlight: null, fillReady: null, submitNow: null, approvalShown: null });
    if (job.status !== 'shortlisted') { job.status = 'shortlisted'; bump(job); }
    liftSheetHolds(job);
    return { ok: false, problems: ['the writer reads this form again: something its answers rest on changed'] };
  }
  const { unclear, ...r } = checkSheet(job.sheet, live);
  job.sheet.passed = r.ok;
  if (r.ok) {
    job.awaitingApproval = false;
    // A passing sheet check lifts only a hold the sheet itself caused; a stop (a bot check, a login, a suspected injection, a
    // read-back that failed) stays until the person or `J unpark` lifts it.
    liftSheetHolds(job);
    if (job.status === 'prepared') job.status = 'apply_ready';
  } else if (!unclear.length && (job.sheet.unmapped || []).length && job.status === 'shortlisted') {
    // Fields nobody has mapped yet: the job waits for the round's writer call, never a hold that would keep that call away.
    job.needsWriting = true;
  } else {
    // What the person answers: a fact, an acknowledgment, or a question code asks as it stands (a choice, a field nobody mapped).
    // Two fields with one name that the page does not tell apart: no answer helps, so the form holds before anything is asked.
    const facts = job.sheet.unanswered.filter((u) => u.factKey || u.ack || u.ask).map((u) => u.factKey || (u.ack ? `ack:${u.ack}` : u.label));
    job.missingFacts = [...new Set(facts)];
    // Attended ("Fill and send after your yes"): a missing fact is asked inside the approval itself, so the job is not parked: it waits
    // prepared, and `J approve <key> --facts` saves the answers, completes the sheet and records the yes. An auto mode holds
    // the job as needs_facts.
    const attended = !profile.applyMode || ['attended', 'fill_only', 'open_only'].includes(profile.applyMode);
    if (attended && !unclear.length && facts.length && facts.length === job.sheet.unanswered.length && !job.sheet.eeoMissing && !job.sheet.forbidden.length && !(job.sheet.aiUseNever || []).length) {
      job.awaitingApproval = true;
      liftSheetHolds(job);
      return r;
    }
    job.awaitingApproval = false;
    park(job, [...otherHolds(job), unclear.length ? 'same_label' : (job.sheet.aiUseNever || []).length ? 'ai_use_never' : job.sheet.eeoMissing ? 'eeo_missing' : facts.length && facts.length === job.sheet.unanswered.length ? 'needs_facts' : job.sheet.unanswered.length || (job.sheet.unmapped || []).length ? 'unknown_field' : job.sheet.forbidden.length ? 'forbidden_field' : 'form_changed']);
  }
  return r;
}

// Each form that rests on something changed since (sheet.mjs formStale) goes back to the writer. The yes stays, and counts only if
// the form comes back the same (dropOldYes). A form that may be out already stays as it is: one past its last check, and one filled in an
// open tab, which the person may have submitted. Their "Submit it now" (`notSent`) says that they did not.
export function rereadForms(state, profile, { notSent = [] } = {}) {
  const answers = loadAnswers().entries;
  const again = [];
  if (profile.applyMode === 'open_only') return again;
  for (const j of Object.values(state.jobs)) {
    if (!['prepared', 'apply_ready'].includes(j.status) || j.mayAt || (j.fillReady && !notSent.includes(j.key)) || !j.sheet || !j.questions) continue;
    const sheet = buildSheet({ job: j, questions: j.questions, profile, answers });
    if (!sheet.readAgain) {
      if (formStale(j, profile, answers)) j.readFrom = restsOn(j, profile, answers); // every answer on it is the person's own: nothing to read again
      continue;
    }
    j.sheet = { ...sheet, passed: false };
    checkJobSheet(j, null, profile);
    again.push(j.key);
  }
  return again;
}
// A yes covers the sheet it was given for.
const dropOldYes = (state, j) => { const a = (state.approvals || {})[j.key]; if (a && a.sheetHash !== j.sheet.hash) delete state.approvals[j.key]; };

// The round's writer call has work on a form when it has a field nobody has read yet.
export const needsWriter = (sheet) => !(sheet.unclear || []).length && (sheet.unmapped || []).length > 0;

// Prepare in code. A shortlisted job's sheet is built from its questions (Greenhouse publishes them; Lever and Ashby need the
// browser first, which stays a model step). A form with only standard fields (name, email, phone, resume) is checked and goes straight to
// apply_ready, with no model. Any other one waits for the round's one writer call.
export async function prepareInCode({ fetch, profile }) {
  const fetched = {};
  const attempted = new Set();
  // The jobs this pass prepares: the shortlisted ones and the planned ones it shortlists below (the next set, best first).
  const cur = loadState();
  const planned = new Set(nextSet(cur, plannedJobs(cur, profile, loadOverlay()), profile, loadOverlay()).map((j) => j.key));
  for (const j of Object.values(cur.jobs)) {
    if (!(j.status === 'shortlisted' || planned.has(j.key)) || j.questions || j.questionsTried || !fetch) continue;
    const url = questionsUrl(j);
    if (!url) continue;
    attempted.add(j.key);
    try {
      const res = await guardedFetch(url, {}, fetch);
      if (res.ok) fetched[j.key] = parseGreenhouseQuestions(await res.json());
    } catch {}
  }
  return updateState((s) => {
    const out = { ready: [], needsWriting: [], waiting: [] };
    const answers = loadAnswers().entries;
    rereadForms(s, profile);
    // A job the skill plans to apply to is prepared with no question, a set at a time, best first. The count and the shortlist happen in
    // this one update, under the state lock, so two callers never shortlist past the set.
    for (const j of nextSet(s, plannedJobs(s, profile, loadOverlay()), profile, loadOverlay())) applyOp(s, { op: 'transition', key: j.key, to: 'shortlisted' });
    for (const j of Object.values(s.jobs)) {
      if (j.status !== 'shortlisted' || profile.applyMode === 'open_only') continue;
      if (!j.questions && fetched[j.key]) j.questions = fetched[j.key];
      if (!j.questions) {
        if (attempted.has(j.key)) j.questionsTried = true; // a failed fetch: the model step takes it
        out.waiting.push(j.key);
        continue;
      }
      const sheet = buildSheet({ job: j, questions: j.questions, profile, answers });
      j.sheet = { ...sheet, passed: false };
      if (needsWriter(sheet)) {
        j.needsWriting = true;
        out.needsWriting.push(j.key);
        continue;
      }
      j.needsWriting = false;
      applyOp(s, { op: 'transition', key: j.key, to: 'prepared' });
      checkJobSheet(j, null, profile);
      dropOldYes(s, j);
      out.ready.push(j.key);
    }
    return out;
  });
}

// The round's writer result: each form is saved as the writer filled it out, with what its own prompt showed (`saw`), so an answer to an older
// prompt never passes for one to the newest. A field the writer left out, or an answer the form cannot take, is asked of the person: it is
// never guessed, and never sent round again. `asked`: the forms of the prompt this answers.
export function applyForms(state, forms, profile, asked) {
  const res = { written: 0, acceptedAnswers: 0, applications: 0 };
  const answers = loadAnswers().entries;
  for (const { key, saw, fields } of asked) {
    const j = state.jobs[key];
    if (!forms[key] || !j || j.status !== 'shortlisted' || !j.questions) continue;
    const ids = new Set(fields.map((f) => f.id));
    const r = readForm(j.questions.filter((q) => ids.has(q.id)), forms[key], profile);
    j.form = { ...formNow(j, profile, answers), ...r.form };
    j.readFrom = saw;
    for (const k of ['fieldMap', 'drafts', 'mappedAt']) delete j[k]; // how a version before `form` kept it
    res.written++;
    res.acceptedAnswers += r.accepted;
    if (r.accepted) res.applications++;
    if (r.refused.length) (res.rejectedDrafts ||= []).push(...r.refused.map((x) => ({ job: key, ...x })));
    const sheet = buildSheet({ job: j, questions: j.questions, profile, answers });
    j.sheet = { ...sheet, passed: false };
    j.needsWriting = needsWriter(sheet); // something changed while the writer worked
    if (j.needsWriting) continue;
    applyOp(state, { op: 'transition', key, to: 'prepared' });
    checkJobSheet(j, null, profile);
    dropOldYes(state, j);
  }
  return res;
}

// Whenever referral state changes: lift the referral_pending holds that no longer apply. A form rests on who refers the person, so the forms
// written under another state go back to the writer.
export function syncReferralState(state, profile) {
  let unparked = 0;
  for (const j of Object.values(state.jobs || {})) {
    if (!['shortlisted', 'prepared', 'apply_ready'].includes(j.status) || j.mayAt) continue; // past its last check: it may be out already
    if (!j.parked || !(j.parked.reasons || []).includes('referral_pending') || referralHold(profile, j)) continue;
    const rest = j.parked.reasons.filter((r) => r !== 'referral_pending');
    if (rest.length) j.parked = { key: `${j.key}@${j.hash}`, reasons: rest };
    else unpark(j);
    unparked++;
    bump(j);
  }
  return { unparked, rebuilt: rereadForms(state, profile).length };
}
