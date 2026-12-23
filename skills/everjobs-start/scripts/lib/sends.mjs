import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { IN_FLIGHT_MS, inFlight } from './apply.mjs';
import { samePosting } from './boards.mjs';
import { labelKey, matchField, wholeFields } from './fields.mjs';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { hostOf, systemHostsOf } from './platforms.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';
import { companyTitleKey } from './store.mjs';
import { resumeSourceFor } from './uploads.mjs';
import { countryOfPhone, sameValue } from './values.mjs';
import { park, unpark } from './work.mjs';

// One send, from its handout to its outcome. A handout is one step with its own id: one job, one tab, one sheet. The step's read-back, its
// one pass of the last check and its place in the period's number all hang on that id, so nothing of an earlier step counts for a later one.
export const newStep = () => crypto.randomBytes(4).toString('hex');
export const jobOfStep = (state, step) => Object.values(state.jobs).find((j) => j.inFlight && j.inFlight.step && j.inFlight.step === step) || null;
// The job's latest step: a result of an earlier one says nothing about the form that is filled or sent now.
export const lastStep = (state, key) => ((state.handouts || []).findLast((h) => h.key === key) || {}).step || null;
// The step whose result a job waits for: the one that fills its form now, or the one that passed its last check and has no clear result yet.
export const openStep = (job, now = Date.now()) => ((inFlight(job, now) && job.inFlight) || (['not_known_yet', 'unknown'].includes((job.send || {}).outcome) && job.send) || {}).step || null;

// ---- the number for each round ----------------------------------------------------------------------------------------------------------
// A handout holds one place while its step runs. The place stays taken by what became of its form (`job.send`): it went out, nobody can say, or
// it is filled for the person (`kept` after a bot check). A step that ended before that sent nothing, so its place is free again.
const sendOf = (state, h) => { const { send } = state.jobs[h.key] || {}; return send && h.step && send.step === h.step ? send : null; };
const spent = (state, h) => { const send = sendOf(state, h); return !h.step || Boolean(send && (send.kept || send.outcome !== 'not_sent')); };
const running = (state, h, now) => { const j = state.jobs[h.key]; return Boolean(j) && inFlight(j, now) && j.inFlight.step === h.step; };
const counted = (state, profile, now) => (state.handouts || []).filter((h) => h.counted && Date.parse((sendOf(state, h) || h).at) >= periodStart(now, frequencyOf(profile)));
// For a new handout: every place taken. For a step's last check: the places spent already, so of two forms that run for the last place the
// first to finish goes out and the other does not.
export const placesUsed = (state, profile, now = Date.now()) => counted(state, profile, now).filter((h) => spent(state, h) || running(state, h, now)).length;
export const placesSpent = (state, profile, now = Date.now()) => counted(state, profile, now).filter((h) => spent(state, h)).length;

// ---- the read-back ----------------------------------------------------------------------------------------------------------------------
const RESUME_VALUE = '<resume>';
const shaOf = (file) => { try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; } };
export const fileStamp = (file) => ({ name: path.basename(file), sha: shaOf(file) });
const partOf = (r, p) => (Array.isArray(r.parts) ? r.parts.find((x) => x && labelKey(x.name) === labelKey(p.name)) : null);
// What a row shows as text, for a person to read: '' for an empty box, null when nobody read it. The picks of a group are a list.
const shown = (r) => {
  if (Array.isArray(r.parts)) return r.parts.some((p) => (p.value ?? null) === null) ? null : r.parts.filter((p) => p.value !== '').map((p) => `${p.name}: ${p.value}`).join('; ');
  return (r.value ?? null) === null ? null : r.value === false ? '' : [].concat(r.value).join(', ').trim();
};

// The form as the page script gives it (references/read-form.js). Each part of a date is a row of its own there, which goes to the one date that has
// a part of that name.
function rowsOf(read, known) {
  let rows = wholeFields(read);
  for (const f of known.filter((k) => (k.parts || []).length)) {
    const mine = f.parts.map((p) => rows.filter((r) => labelKey(r.label) === labelKey(p.name)));
    if (mine.every((m) => m.length === 1)) rows = [...rows.filter((r) => !mine.flat().includes(r)), { id: f.id, label: f.label, parts: f.parts.map((p, i) => ({ name: p.name, value: mine[i][0].value })) }];
  }
  return rows;
}
// A file box holds the staged file and nothing else: the page's list of names is that one name.
const holdsOnly = (r, file) => { const names = [].concat(r.value).map((n) => String(n).normalize('NFC').trim()); return Boolean(file) && names.length === 1 && names[0] === file.name.normalize('NFC'); };
const OTHER_VALUE = 'the form shows another value';
const SEVERAL = 'the form has more than one pick there, and the sheet has one answer'; // "Sales" and "Marketing" are not "Sales, Marketing"
const NOT_READ = 'not read back';
const LATE = 'a question that the form requires, or may require, with no answer on the sheet';
// The filled form against the sheet, field by field. Every field of the sheet must be there once, under the question the sheet holds
// (a question that changed on the page is no longer the one that was answered), with its value. Every other field of the page, as this step's
// live check listed it (`live`), must be there too, and empty (a field with no `value` is one nobody read); only the country picker of a phone may show a value, the number's own code
// (`site`, kept for the record). An empty one that the form requires now, or that came up after the live check with no mark that says it is optional, is
// a question nobody was asked (LATE). `settled` says that the main session took a text for the value (formDiffers); `as` holds those that this form shows. A field is found by its id, or the way the live check found it (fields.mjs matchField): a page can give no
// id, or another one than the board's list.
export function readBack(sheet, read, { file = null, live = [], settled = () => false } = {}) {
  const known = [...sheet.fields, ...(live || []).filter((x) => !sheet.fields.some((f) => f.id === x.id))];
  const rows = rowsOf(read, known);
  const list = rows.map((r) => (known.some((k) => k.id === r.id) ? r : { ...r, id: (matchField(r, known, rows) || r).id }));
  const fields = [];
  const site = [];
  const as = {};
  const phone = (sheet.fields.find((f) => f.kind === 'phone') || {}).value;
  const pickerOf = (r) => (known.find((k) => k.id === r.id) || {}).phoneCountry;
  const code = list.filter(pickerOf).map((r) => countryOfPhone(phone, shown(r))).find(Boolean);
  const bad = (f, why, r) => fields.push({ id: f.id, label: f.label, why, want: f.value === RESUME_VALUE ? (file || {}).name || 'the resume' : f.value, shown: r ? shown(r) : null });
  for (const f of sheet.fields) {
    const mine = list.filter((r) => r.id === f.id);
    if (mine.length !== 1 || shown(mine[0]) === null) { bad(f, mine.length > 1 ? 'read more than once' : NOT_READ, null); continue; }
    const [r] = mine;
    if (labelKey(r.label) !== labelKey(f.label) && (matchField(r, known, rows) || {}).id !== f.id) bad(f, `the form asks "${String(r.label ?? '')}" there`, r);
    else if (f.value === RESUME_VALUE) { if (!holdsOnly(r, file)) bad(f, 'the form does not show this file, and only this one', r); }
    else if (Array.isArray(r.value) && r.value.length > 1) bad(f, SEVERAL, r);
    else if (settled(f, shown(r))) as[f.id] = shown(r);
    else if (Array.isArray(f.parts) && f.parts.length && Array.isArray(r.parts)) { if (r.parts.length !== f.parts.length || f.parts.some((p) => !sameValue({ value: p.value }, (partOf(r, p) || {}).value))) bad(f, OTHER_VALUE, r); }
    else if (!sameValue(f, Array.isArray(r.value) ? shown(r) : r.value, code)) bad(f, OTHER_VALUE, r);
  }
  for (const x of known.slice(sheet.fields.length)) if (!list.some((r) => r.id === x.id)) bad({ ...x, value: '' }, NOT_READ, null);
  const ours = new Set(sheet.fields.map((f) => f.id));
  for (const r of list.filter((x) => !ours.has(x.id))) {
    const got = shown(r);
    const phoneCountry = pickerOf(r);
    if (phoneCountry && countryOfPhone(phone, got)) { site.push({ id: r.id, label: String(r.label ?? ''), value: got, from: 'the country code of your phone number' }); continue; }
    const late = got === '' && !phoneCountry && (r.required === true || (r.required !== false && !known.some((k) => k.id === r.id)));
    if (got === '' && phoneCountry !== 'required' && !late) continue;
    fields.push({ id: r.id || null, label: String(r.label ?? ''), why: got === null ? NOT_READ : late ? LATE : phoneCountry ? 'it does not show the country code of the phone number' : 'the sheet has no value for it', want: phoneCountry ? `the country code of ${phone}` : '', shown: got || null });
  }
  return { ok: fields.length === 0, fields, site, as };
}

// The filled form of one step, read back whole from its own tab. `job.inFlight` holds what the step did: the tab it checked the live form in
// and the file it staged. Anything missing or from elsewhere is a no.
export function checkFilled(state, job, { tab, url, read }, profile = {}) {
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
  const settled = (f, text) => f.kind === 'city' && state.settledTexts.some((w) => w.want === f.value && w.shown === text);
  const r = readBack(job.sheet, read, { file: h.file, live: h.live, settled });
  if (r.ok) Object.assign(h, { site: r.site, as: r.as });
  return r.ok ? { ok: true } : { ok: false, why: 'form_differs', fields: r.fields };
}
// A form that differs is filled again once. The second time the job holds for the person, whatever step filled it, and nothing is sent. A city
// in the site's own words goes to the main session first, once for each job, and is no try: this step ends, and the next handout fills it. The main
// session's yes (`J sheet same`) is kept in `state.settledTexts`, for both texts as they are, so another saved city needs its own.
export function formDiffers(job, filled) {
  const known = (f) => { const w = (job.reworded || {})[f.id]; return Boolean(w) && w.want === f.want && w.shown === f.shown; };
  const city = (f) => f.shown && f.why === OTHER_VALUE && job.sheet.fields.some((x) => x.id === f.id && x.kind === 'city');
  if (filled.fields.every(city) && !filled.fields.every(known)) {
    for (const f of filled.fields) (job.reworded ||= {})[f.id] = { want: f.want, shown: f.shown };
    job.inFlight = null;
    return { ...filled, reworded: true, next: 'this step is over: change nothing, do not click submit, and return status "reworded" with these fields' };
  }
  const tries = job.fillTries && job.fillTries.hash === job.sheet.hash ? job.fillTries.n + 1 : 1;
  job.fillTries = { hash: job.sheet.hash, n: tries };
  const has = (why) => filled.fields.some((f) => f.why === why);
  if (tries < 2) return { ...filled, next: [
    has(NOT_READ) ? 'A field was not read back: look at it on the page (read_page) and give what it shows as its `value`, "" when it shows nothing' : null,
    filled.fields.some((f) => ![NOT_READ, LATE].includes(f.why)) ? 'Fill the fields that show another value again once (an empty `want`: clear it)' : null,
    has(LATE) ? `A question came up that was not there before. When it is still on the form after that, check the live form again in this tab (J sheet check ${job.key} --live - --step ${(job.inFlight || {}).step} --tab <tab id>) and follow what it says` : null,
    'Then read the whole form back and run this again. When a field listed here is no longer on the page, check the live form again first',
  ].filter(Boolean).join('. ') };
  job.fillTries = null;
  job.inFlight = null;
  park(job, ['fill_problem']);
  return { ...filled, held: 'fill_problem', next: 'nothing is sent: show the person each field, what it should have (want) and what the form shows (shown)' };
}

// ---- the send record --------------------------------------------------------------------------------------------------------------------
// What went to the employer, kept for each send in a file of its own: every field with its value and where it came from, the file and who said
// yes. `mine` marks a value the skill chose or wrote. What became of it is kept once, on the job (`job.send`): the report and the count read it there.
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
  const { step, file = null, site = [], as = {} } = job.inFlight;
  job.send = { step, at, outcome };
  const parent = new Map((job.questions || []).map((q) => [q.id, q.parent]));
  writeJsonAtomic(recordFile(step), {
    step, key: job.key, company: job.company, title: job.title, url: job.employerPosting.url, checkedAt: at, yes: by, sheetHash: job.sheet.hash, file,
    fields: [...job.sheet.fields.map((f) => ({ id: f.id, label: f.label, ...(parent.get(f.id) ? { parent: parent.get(f.id) } : {}), value: f.value === RESUME_VALUE ? (file || {}).name || null : f.value, ...(as[f.id] ? { shown: as[f.id] } : {}), from: sourceWords(f), ...(chosen(f) ? { mine: true } : {}) })), ...site],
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
// went out with no passed check. Only the person ends it.
export const pauseSends = (state, p, now = Date.now()) => { state.sendPause = { at: new Date(now).toISOString(), ...p }; return state.sendPause; };
export function pauseLine(state) {
  const p = state.sendPause;
  if (!p) return null;
  if (p.why === 'unchecked_send') return `Sending is paused. The application to ${p.company} went out, and I have no record that its form passed the last check. Look at what it got (your confirmation email, or the tab in Chrome), then tell me to go on.`;
  return 'Sending is paused, as you asked. Nothing goes out until you tell me to go on.';
}
