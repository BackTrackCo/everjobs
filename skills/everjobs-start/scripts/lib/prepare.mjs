import { applyOp, bump, loadState, updateState } from './store.mjs';
import { byId } from './fields.mjs';
import { filledCheck } from './fillonly.mjs';
import { NEEDS_HISTORY, buildSheet, checkSheet, isFile, isWork, normMap, parseGreenhouseQuestions, sourceOf } from './sheet.mjs';
import { loadAnswers } from './answers.mjs';
import { guardedFetch } from './net.mjs';
import { questionsUrl } from './platforms.mjs';
import { park, plannedJobs, unpark } from './work.mjs';
import { loadOverlay } from './overlay.mjs';
import { mapNoneNeedsAnswer, parseWritingResult } from './writing.mjs';
import { referralHold } from './referral.mjs';
import { nextSet } from './sets.mjs';

// The sheet check, shared by `J sheet check` and the prepare step: a passing sheet moves a prepared job to apply_ready; a
// failing one parks the job with the reason and the names of what is missing.
// A LinkedIn profile is thin: employers with dates and no job titles. A form that needs a file, or work history with titles,
// holds only that job and asks once for a resume file or the text.
export const SHEET_HOLDS = ['needs_facts', 'unknown_field', 'forbidden_field', 'ai_use_never', 'same_label', 'form_changed', 'eeo_missing', 'needs_resume_file'];
// The holds the sheet did not cause (a login, an assessment or a bot check from `J stop`, a referral): a new sheet keeps them.
export const otherHolds = (job) => (job.parked ? job.parked.reasons.filter((x) => !SHEET_HOLDS.includes(x)) : []);
// Lifts the holds the sheet caused; the others stay as they are.
const liftSheetHolds = (job) => {
  const kept = otherHolds(job);
  if (!kept.length) unpark(job);
  else if (kept.length < job.parked.reasons.length) park(job, kept);
};
export function checkJobSheet(job, live = null, profile = {}) {
  const { unclear, ...r } = checkSheet(job.sheet, live);
  if (profile.resumeThin && [...(job.sheet.fields || []), ...(job.sheet.unanswered || [])].some((f) => NEEDS_HISTORY.test(f.label))) {
    job.sheet.passed = false;
    park(job, [...otherHolds(job), 'needs_resume_file']);
    return { ok: false, problems: ['the form needs work history with job titles and the resume is a LinkedIn profile: a file or the text is needed'] };
  }
  // Fields wait for the writer: one not read yet while the job is prepared, or later a reading to make again (`writerAgain`). The job goes
  // back to be prepared, and a helper that is filling its form is refused at its last check. Two fields with one name still hold the form.
  // A box that says no AI was used, which the person said not to confirm, holds the form whatever the writer would read.
  if (!unclear.length && ((job.sheet.writerAgain && !(job.sheet.aiUseNever || []).length) || ((job.sheet.unmapped || []).length && job.status === 'shortlisted'))) {
    job.sheet.passed = false;
    Object.assign(job, { needsWriting: true, awaitingApproval: false, inFlight: null, fillReady: null, submitNow: null, approvalShown: null });
    if (job.status !== 'shortlisted') { job.status = 'shortlisted'; bump(job); }
    liftSheetHolds(job);
    return r;
  }
  job.sheet.passed = r.ok;
  if (r.ok) {
    job.awaitingApproval = false;
    // A passing sheet check lifts only a hold the sheet itself caused; a stop (a bot check, a login, a suspected injection, a
    // read-back that failed) stays until the person or `J unpark` lifts it.
    liftSheetHolds(job);
    if (job.status === 'prepared') job.status = 'apply_ready';
  } else {
    // What the person answers: a fact, an acknowledgment, or a question code asks as it stands (a choice, a field nobody mapped).
    // Two fields with one name that the page does not tell apart: no answer helps, so the form holds before anything is asked.
    const facts = job.sheet.unanswered.filter((u) => u.factKey || u.ack || u.ask).map((u) => u.factKey || (u.ack ? `ack:${u.ack}` : u.label));
    job.missingFacts = [...new Set(facts)];
    // Attended ("Fill and send after your yes"): a missing fact is asked inside the approval itself, so the job is not parked: it waits
    // prepared, and `J approve <key> --facts` saves the answers, completes the sheet and records the yes. An auto mode holds
    // the job as needs_facts, as before.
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

// The person may already have submitted the open form. A sheet refresh must not reclaim a verification handoff, and a reading that would
// send a filled form back to the writer leaves it as it is.
export const tabStays = (job, sheet) => Boolean(filledCheck(job) || (job.fillReady && sheet.writerAgain));

// Each waiting form that has something for the writer to read again (a changed pay, for one) goes back to it. The yes stays, and counts only
// if the form comes back the same (dropOldYes). A form that may be out already stays as it is: one past its last check, and one filled in an
// open tab, which the person may have submitted. Their "Submit it now" (`notSent`) says that they did not.
export function sendBackToWriter(state, profile, { notSent = [] } = {}) {
  const answers = loadAnswers().entries;
  const again = [];
  for (const j of Object.values(state.jobs)) {
    if (!['prepared', 'apply_ready'].includes(j.status) || j.mayAt || (j.fillReady && !notSent.includes(j.key)) || !j.sheet || !j.questions) continue;
    const sheet = buildSheet({ job: j, questions: j.questions, profile, answers, drafts: j.drafts || {} });
    if (!sheet.writerAgain) continue;
    j.sheet = { ...sheet, passed: false };
    checkJobSheet(j, null, profile);
    if (j.status === 'shortlisted') again.push(j.key);
  }
  return again;
}
// A yes covers the sheet it was given for.
const dropOldYes = (state, j) => { const a = (state.approvals || {})[j.key]; if (a && a.sheetHash !== j.sheet.hash) delete state.approvals[j.key]; };

// Required free-text questions that no fact, earlier answer or draft covers: the only writing a writer is for. A fact the
// profile lacks, a choice, a file or a field the writer could not answer is a question to the person.
export const writableFields = (sheet) => (sheet.unanswered || []).filter((u) => !u.factKey && !u.ack && !u.live && !u.ask && !u.file && !/^draft failed/.test(u.why));
// The round's writer call has work on a sheet when a field needs writing or nobody has said yet what fills it.
export const needsWriter = (sheet) => !(sheet.unclear || []).length && (writableFields(sheet).length > 0 || (sheet.unmapped || []).length > 0);

// Prepare in code. A shortlisted job's sheet is built from its questions (Greenhouse publishes them; Lever and Ashby need the
// browser first, which stays a model step). A sheet with no new writing is checked and goes straight to apply_ready, with no
// model. A sheet that needs writing waits for the round's one writer call.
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
    sendBackToWriter(s, profile);
    // A job the skill plans to apply to is prepared with no question, 10 at a time, best first. The count and the shortlist happen in
    // this one update, under the state lock, so two callers never shortlist past the set.
    for (const j of nextSet(s, plannedJobs(s, profile, loadOverlay()), profile, loadOverlay())) applyOp(s, { op: 'transition', key: j.key, to: 'shortlisted' });
    for (const j of Object.values(s.jobs)) {
      if (j.status !== 'shortlisted') continue;
      if (!j.questions && fetched[j.key]) j.questions = fetched[j.key];
      if (!j.questions) {
        if (attempted.has(j.key)) j.questionsTried = true; // a failed fetch: the model step takes it
        out.waiting.push(j.key);
        continue;
      }
      const sheet = buildSheet({ job: j, questions: j.questions, profile, answers, drafts: j.drafts || {} });
      // waits for the round's writer call, unless an answer given since left the writer nothing to do
      if (j.needsWriting && !Object.keys(j.drafts || {}).length && needsWriter(sheet)) continue;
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

// Keeps the writer's checked drafts on the job, and null for each field it left null or wrote a draft for that failed its checks: the sheet
// asks the person for a null one (a zip code, where they will work, pay in another currency), so one such field never stops the job. What the
// writer supplied that the person never said goes with its draft (`job.gaps`), and leaves with it.
export function keepDrafts(job, r) {
  job.drafts = { ...(job.drafts || {}), ...Object.fromEntries(Object.keys(r.problems).filter((id) => id !== '_').map((id) => [id, null])), ...r.drafts };
  job.gaps = { ...Object.fromEntries(Object.entries(job.gaps || {}).filter(([id]) => !Object.hasOwn(r.drafts, id))), ...r.gaps };
}

// The round's writer result for the sheets: each job's field mapping is checked and kept with the context that its own prompt showed (`saw`, by
// job), so an answer to an older prompt never passes for one to the newest. Its drafts are checked, the sheet is rebuilt and checked, and a passing sheet moves on. A field the writer could not answer, or did not
// map, is asked of the person.
export function applyRoundDrafts(state, answers, profile, maps = {}, saw = {}) {
  const res = { written: 0, mapped: 0, acceptedAnswers: 0, applications: 0 };
  const known = loadAnswers().entries;
  for (const key of new Set([...Object.keys(answers || {}), ...Object.keys(maps || {})])) {
    const j = state.jobs[key];
    if (!j || j.status !== 'shortlisted' || !j.questions) continue;
    const before = buildSheet({ job: j, questions: j.questions, profile, answers: known, drafts: j.drafts || {} });
    if (before.unmapped.length) {
      // A field read again gets a fresh answer or none. One the writer leaves out is kept as null: it is asked of the person, never read again and again.
      for (const u of before.unmapped) delete (j.drafts || {})[u.id];
      const had = j.fieldMap || {};
      j.fieldMap = { ...had, ...Object.fromEntries(before.unmapped.map((u) => [u.id, null])), ...normMap(j.questions, (maps || {})[key], saw[key]) };
      for (const u of before.unmapped) if (had[u.id]?.asked && j.fieldMap[u.id]) j.fieldMap[u.id].asked = true; // asked once stays asked
      res.mapped++;
    }
    const mapped = buildSheet({ job: j, questions: j.questions, profile, answers: known, drafts: j.drafts || {} });
    // The required free text, an optional free-text field mapped to none, and a work or office field (the right to work, a visa, moving), which
    // the writer answers in the same call for this job's place: a checked draft for any of them is kept, so an optional field gets filled
    // too.
    const filled = new Set(mapped.fields.map((f) => f.id));
    const optional = j.questions.filter((q) => !q.required && !filled.has(q.id) && !isFile(q) && (sourceOf(j, q) || {}).source === 'none' && mapNoneNeedsAnswer(q));
    const work = j.questions.filter((q) => isWork(j, q));
    // On a second read (the pay alone, after the note changed) an answer from the first one stays.
    const asked = new Set([...before.unmapped, ...writableFields(before)].map((u) => u.id));
    const want = new Set([...writableFields(mapped), ...[...optional, ...work].filter((q) => asked.has(q.id) || !Object.hasOwn(j.drafts || {}, q.id))].map((u) => u.id));
    const r = parseWritingResult(JSON.stringify((answers || {})[key] || {}), j.questions.filter((q) => want.has(q.id)), profile, j.writeIt);
    const accepted = Object.keys(r.drafts).length;
    res.acceptedAnswers += accepted;
    if (accepted) res.applications++;
    const given = byId((answers || {})[key], j.questions);
    for (const [id, problems] of Object.entries(r.problems)) {
      if (given[id] != null) (res.rejectedDrafts ||= []).push({ job: key, id, field: j.questions.find((q) => q.id === id).label, problems });
    }
    keepDrafts(j, r);
    for (const id of Object.keys(j.writeIt || {})) if (want.has(id) && !Object.hasOwn(j.drafts, id)) j.drafts[id] = null; // asked once: a field left out goes to the person
    j.needsWriting = false;
    const sheet = buildSheet({ job: j, questions: j.questions, profile, answers: known, drafts: j.drafts });
    j.sheet = { ...sheet, passed: false };
    res.written++;
    if (sheet.writerAgain) { j.needsWriting = true; continue; } // what a reading rests on changed while the writer worked
    applyOp(state, { op: 'transition', key, to: 'prepared' });
    checkJobSheet(j, null, profile);
    dropOldYes(state, j);
  }
  return res;
}

// Reconcile live jobs whenever referral state changes: lift referral_pending holds that no longer apply, rebuild sheets
// whose referral fields changed, and drop stale approvals/handouts when a sheet hash changes.
export function syncReferralState(state, profile) {
  const answers = loadAnswers().entries;
  let unparked = 0;
  let rebuilt = 0;
  for (const j of Object.values(state.jobs || {})) {
    if (!['shortlisted', 'prepared', 'apply_ready'].includes(j.status) || j.mayAt) continue; // past its last check: it may be out already
    let changed = false;
    if (j.parked && Array.isArray(j.parked.reasons) && j.parked.reasons.includes('referral_pending') && !referralHold(profile, j)) {
      const rem = j.parked.reasons.filter((r) => r !== 'referral_pending');
      if (rem.length) j.parked = { key: `${j.key}@${j.hash}`, reasons: rem };
      else unpark(j);
      unparked++;
      changed = true;
    }
    // A sheet with a field the writer mapped to the referral or to where they heard of the job is rebuilt: a referral field takes the
    // referrer's name now on file, and a choice made under another referral state is asked again. A changed hash needs a new yes.
    const onField = Boolean(j.sheet && (j.sheet.fields || []).some((f) => f.src === 'referral' || f.src === 'heard_about'));
    const onForm = (j.questions || []).some((q) => ['referral', 'heard_about'].includes((sourceOf(j, q) || {}).source));
    if (j.sheet && j.questions && (onField || onForm)) {
      const prevHash = j.sheet.hash;
      const nextSheet = buildSheet({ job: j, questions: j.questions, profile, answers, drafts: j.drafts || {} });
      if (nextSheet.hash !== prevHash && !tabStays(j, nextSheet)) {
        delete (state.approvals || {})[j.key];
        j.submitNow = null;
        j.approvalShown = null;
        j.inFlight = null;
        if (j.status === 'apply_ready') j.status = 'prepared';
        j.sheet = { ...nextSheet, passed: false };
        checkJobSheet(j, null, profile);
        rebuilt++;
        changed = true;
      }
    } else if (j.sheet && !j.questions && onField) {
      // No questions to rebuild from: a value that rests on the referral state needs the sheet built again before any yes.
      delete (state.approvals || {})[j.key];
      j.submitNow = null;
      j.approvalShown = null;
      j.inFlight = null;
      j.sheet.passed = false;
      if (j.status === 'apply_ready') j.status = 'prepared';
      rebuilt++;
      changed = true;
    }
    if (changed) bump(j);
  }
  return { unparked, rebuilt };
}
