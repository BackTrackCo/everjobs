import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { IN_FLIGHT_MS, inFlight } from './apply.mjs';
import { samePosting } from './boards.mjs';
import { labelKey, matchField, wholeFields } from './fields.mjs';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { hostOf, systemHostsOf } from './platforms.mjs';
import { companyTitleKey, normLabel } from './store.mjs';
import { ruleValue } from './overlay.mjs';
import { resumeSourceFor } from './uploads.mjs';
import { park, unpark } from './work.mjs';

// One send, from its handout to its outcome. A handout is one step with its own id: one job, one tab, one sheet. The step's read-back, its
// one pass of the last check and its place in the counts all hang on that id, so nothing of an earlier step counts for a later one.
export const newStep = () => crypto.randomBytes(4).toString('hex');
export const jobOfStep = (state, step) => Object.values(state.jobs).find((j) => j.inFlight && j.inFlight.step && j.inFlight.step === step) || null;
// The job's latest step: a result of an earlier one says nothing about the form that is filled or sent now.
export const lastStep = (state, key) => ((state.handouts || []).findLast((h) => h.key === key) || {}).step || null;
// The step whose result a job waits for: the one that fills its form now, or the one that passed its last check and has no clear result yet.
export const openStep = (job, now = Date.now()) => ((inFlight(job, now) && job.inFlight) || (['not_known_yet', 'unknown'].includes((job.send || {}).outcome) && job.send) || {}).step || null;

// ---- the places taken -------------------------------------------------------------------------------------------------------------------
// A handout holds one place while its step runs. The place stays taken by what became of its form (`job.send`): it went out, nobody can say, or
// it is filled for the person (`kept` after a bot check). A step that ended before that sent nothing, so its place is free again.
const sendOf = (state, h) => { const { send } = state.jobs[h.key] || {}; return send && h.step && send.step === h.step ? send : null; };
const spent = (state, h) => { const send = sendOf(state, h); return !h.step || Boolean(send && (send.kept || send.outcome !== 'not_sent')); };
const running = (state, h, now) => { const j = state.jobs[h.key]; return Boolean(j) && inFlight(j, now) && j.inFlight.step === h.step; };
const counted = (state, since) => (state.handouts || []).filter((h) => h.counted && Date.parse((sendOf(state, h) || h).at) >= since);
// For a new handout: every place taken. For a step's last check: the places spent already, so of two forms that run for the last place the
// first to finish goes out and the other does not.
export const placesUsed = (state, since, now = Date.now(), skip = () => false) => counted(state, since).filter((h) => !skip(h.key) && (spent(state, h) || running(state, h, now))).length;
export const placesSpent = (state, since, skip = () => false) => counted(state, since).filter((h) => !skip(h.key) && spent(state, h)).length;

// ---- the last check ---------------------------------------------------------------------------------------------------------------------
const RESUME_VALUE = '<resume>';
const shaOf = (file) => { try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; } };
export const fileStamp = (file) => ({ name: path.basename(file), sha: shaOf(file) });
// What a field holds on the page, as text: '' for a blank one (no pick, an unticked box, a date with a part left out), null when nobody read it.
const shown = (r) => {
  if (Array.isArray(r.parts)) { const v = r.parts.map((p) => p.value ?? null); return v.includes(null) ? null : v.every(Boolean) ? v.join(' ') : ''; }
  return (r.value ?? null) === null ? null : r.value === true ? 'checked' : r.value === false ? '' : [].concat(r.value).join(', ').trim();
};
// The page script (references/read-form.js) gives each part of a date as a row of its own: they go back together under their question.
function rowsOf(known, read) {
  let rows = wholeFields(read);
  for (const f of known.filter((x) => (x.parts || []).length)) {
    const mine = f.parts.map((p) => rows.find((r) => labelKey(r.label) === labelKey(p.name)));
    if (mine.every(Boolean)) rows = [...rows.filter((r) => !mine.includes(r)), { id: f.id, label: f.label, parts: mine }];
  }
  return rows;
}
// The filled form (`form`, kept for the send record), and its required fields that are blank or that nobody read (`blank`). A field is required
// when the sheet or the page says so, and when it came up after this step's live check (`live`) with no mark that anyone could see. Code does not compare the values with the sheet: the helper has the answers, looks at the page and puts right
// what is wrong. The page and the list both come from that helper, so a compare here would only repeat its own look.
export function readBack(sheet, read, live = []) {
  const known = [...sheet.fields, ...live.filter((x) => !sheet.fields.some((f) => f.id === x.id))];
  const rows = rowsOf(known, read);
  const row = (f, r) => ({ id: (f || r).id || null, label: String((f || r).label ?? ''), value: r ? shown(r) : null, required: Boolean((f && f.required) || (r && (r.required === true || (!f && r.required !== false)))), asked: sheet.fields.includes(f) });
  const form = rows.map((r) => row(known.find((f) => f.id === r.id) || matchField(r, known, rows), r));
  const gone = sheet.fields.filter((f) => f.required && !form.some((x) => x.id === f.id)).map((f) => row(f, null));
  return { form, blank: [...gone, ...form.filter((x) => x.required && !x.value)].map((x) => ({ id: x.id, label: x.label, why: x.value === null ? 'not read' : x.asked ? 'blank' : 'blank, and nobody was asked' })) };
}

// The filled form of one step, read from its own tab. `job.inFlight` holds what the step did: the tab it checked the live form in and the file it
// staged. A form nobody read, another tab or page, a resume that changed since, or a required field left blank is a no.
export function checkFilled(job, { tab, url, read }, profile = {}) {
  const h = job.inFlight || {};
  const no = (why, next) => ({ ok: false, why, next });
  if (!Array.isArray(read) || !read.length) return no('no_read_back', 'read every field back from the form in this step\'s tab and hand it in on stdin');
  if (!h.tab) return no('live_form_not_checked', `check the live form first: J sheet check ${job.key} --live <file> --step ${h.step} --tab <tab id>`);
  if (!tab || String(tab) !== h.tab) return no('other_tab', `this step fills tab ${h.tab}: read that tab back. For a new tab, check its live form again (J sheet check ${job.key} --live <file> --step ${h.step} --tab <tab id>) and fill it whole`);
  if (!url || !systemHostsOf(job.employerPosting.url).includes(hostOf(url)) || samePosting(job.employerPosting, url) === false) return no('other_page', `this page is not the form of this job (${job.employerPosting.url}): open that one, or stop with --kind no_apply`);
  if (job.sheet.fields.some((f) => f.value === RESUME_VALUE)) {
    if (!h.file) return no('file_not_staged', `stage and upload the file in this step: J uploads stage ${job.key}`);
    if (h.file.sha === null || h.file.sha !== shaOf(resumeSourceFor(job, profile))) return no('file_changed', `the resume changed after it was uploaded: stage it again (J uploads stage ${job.key}), upload it and read the form back`);
  }
  const { form, blank } = readBack(job.sheet, read, h.live);
  if (blank.length) return { ok: false, why: 'required_blank', fields: blank };
  h.form = form;
  return { ok: true };
}
// Required fields left blank: the helper fills them once more. The second time the job holds for the person, and nothing is sent.
export function fillAgain(job, filled) {
  const again = job.fillTries === job.sheet.hash;
  job.fillTries = again ? null : job.sheet.hash;
  if (!again) return { ...filled, next: `fill each of these ("not read": look at it on the page and give what it shows as its \`value\`), read the whole form back and run this again. For one that nobody was asked, or one that is no longer on the page, check the live form again first (J sheet check ${job.key} --live - --step ${(job.inFlight || {}).step} --tab <tab id>) and follow what it says` };
  job.inFlight = null;
  park(job, ['fill_problem']);
  return { ...filled, held: 'fill_problem', next: 'nothing is sent: show the person which required fields are still blank' };
}

// ---- the send record --------------------------------------------------------------------------------------------------------------------
// What went to the employer, kept for each send in a file of its own: every field with what the form showed and where it came from, the file and
// who said yes. `approved` is there when the form showed another text than the sheet has, `notRead` when nobody read the field. `mine` marks a value the skill chose or wrote. What became of it is kept once, on the job (`job.send`): the report and the count read it there.
const sentDir = () => path.join(stateDir(), 'sent');
const recordFile = (step) => path.join(sentDir(), `${step}.json`);
export const readRecord = (step) => (step ? readJson(recordFile(step), null) : null);
const ACK_FROM = { legal: 'your yes to this', attest: 'your yes to the application', ai_use: 'your choice on AI boxes' };
function sourceWords(f) {
  if (f.from) return f.from;
  if (f.tag === 'upload') return 'your resume file';
  if (f.tag === 'new_writing') return 'written for this job';
  if (f.tag === 'answer') return f.how === 'approved' ? 'written for this job, with your yes' : 'your answer';
  if (f.tag === 'record') return f.src === 'referral' ? 'your referral' : 'where I found the job';
  if (f.tag === 'ack') return ACK_FROM[f.src] || 'your yes';
  return f.src === 'referral' ? 'your referral' : f.src === 'resume' ? 'your resume' : 'your profile';
}
const chosen = (f) => f.tag === 'new_writing' || f.tag === 'record' || f.how === 'approved' || f.src === 'wanted_pay';

function record(job, { by, at, outcome }) {
  const { step, file = null, form = [] } = job.inFlight;
  job.send = { step, at, outcome };
  const parent = new Map((job.questions || []).map((q) => [q.id, q.parent]));
  writeJsonAtomic(recordFile(step), {
    step, key: job.key, company: job.company, title: job.title, url: job.employerPosting.url, checkedAt: at, yes: by, sheetHash: job.sheet.hash, file,
    fields: [...job.sheet.fields.map((f) => {
      const want = f.value === RESUME_VALUE ? (file || {}).name || null : f.value;
      const got = (form.find((x) => x.id === f.id) || {}).value ?? null;
      return { id: f.id, label: f.label, ...(parent.get(f.id) ? { parent: parent.get(f.id) } : {}), value: got ?? want, ...(got === null ? { notRead: true } : got === want ? {} : { approved: want }), from: sourceWords(f), ...(chosen(f) ? { mine: true } : {}) };
    }), ...form.filter((x) => !x.asked && x.value).map(({ id, label, value }) => ({ id, label, value, from: 'on the form, not from your answers' }))],
  });
}
// The one pass: the step's own place becomes its one attempt, and the record is written before the click.
export function authorize(job, { by, now = Date.now() }) {
  const at = new Date(now).toISOString();
  job.mayAt = at;
  job.fillTries = null;
  record(job, { by, at, outcome: 'not_known_yet' });
}
// The outcome of a send: `sent` (with the employer's confirmation when one was seen), `unknown`, or `not_sent`. A
// form that is filled for the person to submit is `filled` until they say it went out.
function setOutcome(job, outcome, { confirmation = null, told = false, now = Date.now() } = {}) {
  if (!job.send) return;
  Object.assign(job.send, { outcome, outcomeAt: new Date(now).toISOString(), ...(confirmation ? { confirmation } : {}), ...(told ? { told: true } : {}) });
}
// A bot check stopped a filled form: the skill did not send it, and it stays open for the person to submit. With no passed last check it has no record.
export function leaveFilled(job, now = Date.now()) {
  const { step } = job.inFlight || {};
  if (!step) return;
  if ((job.send || {}).step !== step) job.send = { step, at: new Date(now).toISOString() };
  setOutcome(job, 'not_sent', { now });
  job.send.kept = true;
}

// Every send that has a record, newest first, or everything one sent form held.
export const sentList = (state) => Object.values(state.jobs).filter((j) => j.send && j.send.outcome !== 'filled' && readRecord(j.send.step)).sort((a, b) => b.send.at.localeCompare(a.send.at)).map((j) => ({ key: j.key, company: j.company, title: j.title, at: j.send.at, outcome: j.send.outcome }));
// What the report says of a job that went out, and of one that nobody can tell about.
export const sentWords = (j) => (!j.send || j.send.outcome !== 'sent' || j.send.told ? 'submitted' : j.send.confirmation ? 'submitted, and the employer\'s page confirmed it' : 'submitted; I saw no confirmation from the employer');
export const UNKNOWN_WORDS = 'I can\'t tell if this application went out. Look for the employer\'s confirmation email or the tab in Chrome, then tell me. I won\'t send it again on my own';

// ---- an outcome nobody saw --------------------------------------------------------------------------------------------------------------
const LIVE = ['prepared', 'apply_ready'];
// The step passed its last check and no result came: it may have gone out. It keeps its pass (`mayAt`), so no later round sends it again,
// and waits for the person's word: `J submitted` (it went out) or `J unpark` (it did not).
export function markUnknown(job, now = Date.now()) {
  job.unknownSend = new Date(now).toISOString();
  job.inFlight = null;
  job.fillReady = null;
  job.submitNow = null;
  park(job, [...new Set([...((job.parked && job.parked.reasons) || []), 'sent_unknown'])]);
  setOutcome(job, 'unknown', { now });
}
const overdue = (state, now) => Object.values(state.jobs).filter((j) => j.mayAt && !j.unknownSend && LIVE.includes(j.status) && now - Date.parse(j.mayAt) >= IN_FLIGHT_MS);
export const sendsToSettle = (state, now = Date.now()) => overdue(state, now).length > 0;
export const settleSends = (state, now = Date.now()) => overdue(state, now).forEach((j) => markUnknown(j, now));
// Past its last check with no result yet: it may be going out now, so nothing takes the job back.
export const sendingNow = (job) => Boolean(job.mayAt) && !job.unknownSend && LIVE.includes(job.status);
const liftUnknown = (job) => {
  if (!job.unknownSend) return;
  delete job.unknownSend;
  const rest = ((job.parked && job.parked.reasons) || []).filter((r) => r !== 'sent_unknown');
  if (rest.length) park(job, rest);
  else unpark(job);
};
// It surely did not go out (the page showed why, or the person says so): the pass and the place are given back.
export function markNotSent(job, now = Date.now()) {
  if (!job.mayAt) return;
  setOutcome(job, 'not_sent', { now });
  job.mayAt = null;
  liftUnknown(job);
}
// It went out. The person's word settles the form they had last, also when its last check was given back (a bot check they finished). When the
// skill sent it with no passed check on file, code never saw that form: all sending stops until the person looks.
export function markSent(state, job, { confirmation = null, by = 'skill', now = Date.now() } = {}) {
  if (job.mayAt || by === 'person') setOutcome(job, 'sent', { confirmation, told: by === 'person', now });
  else pauseSends(state, { why: 'unchecked_send', key: job.key, company: job.company }, now);
  liftUnknown(job);
}

// ---- a filled form that the person submits -----------------------------------------------------------------------------------------------
// The step's form is filled and checked, and only the person submits it. The tab and the file it got stay known, so "Submit it now" can use
// the same tab. `testFill` (apply.mjs isTestFill, read before the handout is cleared) keeps that the fill came from a test fill, so a bot
// check stop after it still makes this form the test form. Without a bot check, a filled fill-only form is not the test form.
export function markFillReady(state, key, now = Date.now(), { testFill = false } = {}) {
  const j = state.jobs[key];
  const { tab, file } = j.inFlight;
  const at = new Date(now).toISOString();
  record(j, { by: 'you submit it yourself', at, outcome: 'filled' });
  j.fillReady = { at, tab, ...(file ? { file } : {}), ...(testFill ? { testFill: true } : {}) };
  j.inFlight = null;
  return j.fillReady;
}

// Applied already: submitted, or the skill's own entry in the ledger.
export const alreadyApplied = (state, j) => j.status === 'submitted' || (state.applications || []).some((a) => a.source !== 'import' && a.key === j.key);

// "I submitted it": the job becomes applied. Said again for a job already applied, it changes nothing and returns 'already'. A job past
// its last submit check may be going out in Chrome now: nothing is recorded ('sending'), so Chrome's result can still be. When no result
// ever came (`unknownSend`), the person's word is the result.
export function markSubmitted(state, key, applyOp, now = Date.now()) {
  const j = state.jobs[key];
  if (j && alreadyApplied(state, j)) return 'already';
  if (j && sendingNow(j)) return 'sending';
  if (!j || !(j.fillReady || j.openedAt || j.unknownSend)) throw new Error('the job is not filled and waiting, and its page was not opened for you');
  const at = new Date(now).toISOString();
  j.inFlight = null;
  if (j.fillReady || j.unknownSend) {
    applyOp(state, { op: 'transition', key, to: 'submitted', at });
    j.fillReady = null;
    markSent(state, j, { by: 'person', now });
    return;
  }
  // A page the skill opened for the person: applied is recorded on their word, whatever the job's status was.
  j.status = 'submitted';
  j.statusAt = at;
  j.applied = { source: 'person', via: 'open', at };
  state.applications.push({ key: j.key, companyKey: companyTitleKey(j), at, source: 'person' });
}

// ---- the pause --------------------------------------------------------------------------------------------------------------------------
// While it is set, no form and no email is handed out and no step passes its last check. The person sets it ("pause"), and so does an application that
// went out with no passed check. Only the person ends it. After such a send the person may have only its company held (`unchecked_pause`).
const unchecked = (p) => p.companies || (p.why === 'unchecked_send' ? [p.company] : []);
export function pauseSends(state, p, now = Date.now()) {
  const was = state.sendPause || {};
  const companies = [...unchecked(was), ...unchecked(p)]; // every such company stays held until "go on"
  const asked = p.why !== 'person' && (was.why === 'person' || was.asked); // and so does the person's own pause
  state.sendPause = { at: new Date(now).toISOString(), ...p, ...(companies.length ? { companies } : {}), ...(asked ? { asked } : {}) };
  return state.sendPause;
}
// Is sending held for this company? With none named: is all of it held?
export function sendHeld(state, overlay, company) {
  const p = state.sendPause;
  if (!p) return false;
  if (p.why !== 'unchecked_send' || p.asked || ruleValue(overlay, 'unchecked_pause') !== 'company') return true;
  return company !== undefined && unchecked(p).some((c) => normLabel(c) === normLabel(company));
}
export function pauseLine(state, overlay) {
  const p = state.sendPause;
  if (!p) return null;
  if (p.why !== 'unchecked_send') return 'Sending is paused, as you asked. Nothing goes out until you tell me to go on.';
  const all = sendHeld(state, overlay);
  const first = all ? 'Sending is paused.' : `Applications to ${unchecked(p).join(', ')} are on hold, and other forms go on.`;
  const change = all ? 'Or tell me to hold only that company and go on with the others.' : 'You can also have me stop all sending instead.';
  return `${first} The application to ${p.company} went out, and I have no record that its form passed the last check. Look at what it got (your confirmation email, or the tab in Chrome), then tell me to go on. ${change}`;
}
