import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fieldsOf } from '../../../skills/everjobs-start/scripts/lib/fields.mjs';
import { heardPhrase, referrerOf, restsOn } from '../../../skills/everjobs-start/scripts/lib/sheet.mjs';
import { wantsVersion } from '../../../skills/everjobs-start/scripts/lib/wants.mjs';
import { hintLedger, takeHints } from '../../../skills/everjobs-start/scripts/lib/work.mjs';
import { commands, main } from '../../../skills/everjobs-start/scripts/jobs.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const SKILL = path.join(ROOT, 'skills', 'everjobs-start');
export const JOBS = path.join(SKILL, 'scripts', 'jobs.mjs');
export const FIX = path.join(ROOT, 'tests', 'job-search', 'fixtures');
export const fixture = (n) => JSON.parse(fs.readFileSync(path.join(FIX, n), 'utf8'));

// Every test that touches settings or state runs in a temporary HOME. Never the real one.
export function tmpHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobsearch-test-'));
  process.env.HOME = dir;
  process.env.TENJIN_SKILLS_DIR = path.join(dir, '.tenjin-skills');
  process.env.CLAUDE_PROJECT_DIR = dir; // where a resume is staged: test files that run side by side must not share it
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  return dir;
}

export const OFFLINE = `--import=${new URL('./offline.mjs', import.meta.url).href}`;
// Only `J` records which hints it showed. A test that calls the library records none.
hintLedger.on = false;

// Runs `J` as the agent does. A command that has nothing to wait for runs in this process, which takes a few milliseconds. One that may wait
// for the network, or that a test gives another folder, starts the real process.
export function runJobs(home, args, { input, cwd, offline = false } = {}) {
  // A form a test writes by label reads as a page that gives each control an id, so its field map and drafts can name the fields.
  const at = args.indexOf('--questions') + 1;
  if (at && fs.existsSync(args[at])) {
    let q = null;
    try { q = JSON.parse(fs.readFileSync(args[at], 'utf8')); } catch {}
    if (Array.isArray(q) && q.every((f) => f && f.label)) fs.writeFileSync(args[at], JSON.stringify(withFieldIds(q)));
  }
  const env = { HOME: home, TENJIN_SKILLS_DIR: path.join(home, '.tenjin-skills'), PATH: '/usr/bin:/bin' };
  const waits = commands[args[0]]?.constructor.name === 'AsyncFunction';
  const r = waits || cwd ? spawnSync(process.execPath, [JOBS, ...args], { encoding: 'utf8', input, cwd, env: { ...process.env, ...env, ...(offline ? { NODE_OPTIONS: OFFLINE } : {}) } }) : runHere(args, env, input);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

function runHere(args, env, input = '') {
  if (!env.HOME.startsWith(os.tmpdir())) throw new Error(`a test may only use a temporary HOME, not ${env.HOME}`);
  // The variables are set one by one on the real process.env: os.homedir() does not follow a replaced object.
  const envBefore = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const { argv, exitCode } = process;
  const { write } = process.stdout;
  const { readFileSync } = fs;
  let stdout = '';
  try {
    Object.assign(process.env, env);
    process.argv = [process.execPath, JOBS, ...args];
    process.exitCode = undefined;
    process.stdout.write = (text) => { stdout += text; return true; };
    fs.readFileSync = (file, ...rest) => (file === 0 ? input : readFileSync(file, ...rest));
    hintLedger.on = true;
    main();
    return { status: process.exitCode ?? 0, stdout, stderr: '' };
  } finally {
    for (const [k, v] of Object.entries(envBefore)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    process.argv = argv;
    process.exitCode = exitCode;
    process.stdout.write = write;
    fs.readFileSync = readFileSync;
    hintLedger.on = false;
    takeHints();
  }
}

export function fakeFetch(map) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const hit = Object.entries(map).filter(([k]) => url.startsWith(k)).sort((a, b) => b[0].length - a[0].length)[0];
    if (!hit) return { ok: false, status: 404, url, text: async () => '', json: async () => ({}) };
    const v = hit[1];
    if (typeof v === 'number') return { ok: v < 400, status: v, url, text: async () => '', json: async () => ({}) };
    if (typeof v === 'string') return { ok: true, status: 200, url, text: async () => v, json: async () => JSON.parse(v) };
    if (v && v.__page) return { ok: v.status < 400, status: v.status, url: v.url || url, text: async () => v.text, json: async () => ({}) };
    return { ok: true, status: 200, url, text: async () => JSON.stringify(v), json: async () => v };
  };
  f.calls = calls;
  return f;
}

// What the round's writer call would say each field of the test forms is (lib/writing.mjs FORM_RULE), or `none` for a field that is nothing on
// its list. A test job carries it unless it sets its own `form`.
export const TEST_SOURCES = {
  'First Name': 'first_name', 'First name': 'first_name', 'Last Name': 'last_name', Email: 'email', Phone: 'phone', 'Phone?': 'phone',
  'Resume/CV': 'resume', Resume: 'resume', 'Location (City)': 'location', LinkedIn: 'linkedin', GitHub: 'github', 'Cover letter': 'none',
  'Are you currently a student?': 'student_status',
  'I agree to the arbitration agreement': 'legal', 'I confirm the information is accurate and complete': 'attest', 'I certify the information in this application is true and complete': { is: 'attest', agree: 'Yes' },
  'When can you start?': 'start_date', 'When can you start a new role?': 'start_date', 'Preferred start date': 'start_date', 'Available from': 'start_date',
  'Expected salary in euros': 'wanted_pay',
  'Referred by': 'referral', 'How did you hear about this role?': 'heard_about', 'How did you hear about this job?': 'heard_about',
  'Why us?': 'none', 'Why do you want to work here?': 'none', 'Tell us': 'none', 'Anything else?': 'none', 'Pick one': 'none', 'Status?': 'none',
  'Current company': 'current_company', 'Current employer': 'current_company', School: 'school', 'Earliest start date': 'start_date', 'Notice period': 'notice_period',
  'Export control?': 'none', 'Favourite colour': 'none',
};
const normLabel = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// The writer's reading of a form, keyed by the normalized label: what a field is, or the whole entry, `{is, from, answer}`.
export const formRead = (sources = TEST_SOURCES) => Object.fromEntries(Object.entries(sources).map(([k, v]) => [normLabel(k), typeof v !== 'string' ? v : v === 'none' ? { from: 'ask' } : { is: v }]));

// The fields of a test form with an id on each, as a page gives them: here the normalized label, which is what `formRead` is keyed by.
export const withFieldIds = (list) => (list || []).map((f) => (f.id ? f : { id: normLabel(f.label), ...f }));

// What `buildSheet` takes, for a form a test writes by label: each field's id is its normalized label. `drafts` are the writer's answers by label.
const byLabel = (map) => Object.fromEntries(Object.entries(map || {}).map(([l, v]) => [/^[\w-]+$/.test(l) ? l : normLabel(l), v]));
export const byLabelSheet = (lib) => ({ ...lib, buildSheet: ({ drafts, ...o }) => {
  const questions = (o.questions || []).map((f) => ({ ...f, id: normLabel(f.label) }));
  return lib.buildSheet({ ...o, questions, job: readNow({ ...o.job, questions }, o.profile, byLabel(drafts)) });
} });
// The writer read the job's form from what the profile says now: a choice, and any field it named, from what the person said; other text is ours.
// A field it has not answered yet is left out while the job is being prepared.
function readNow(job, profile, drafts = {}) {
  const onFile = { referral: referrerOf(job, profile), heard_about: heardPhrase(job) };
  const options = (id) => ((job.questions || []).find((q) => q.id === id) || {}).options || [];
  const form = { ...job.form };
  for (const [id, w] of Object.entries(form)) if (w.answer === undefined && onFile[w.is]) form[id] = { ...w, from: 'said', answer: options(id).length ? options(id).find((o) => o === onFile[w.is]) : onFile[w.is] };
  for (const [id, text] of Object.entries(drafts)) form[id] = { ...form[id], ...(text === null ? { from: 'ask' } : { from: options(id).length || form[id]?.is ? 'said' : 'wrote', answer: text }) };
  if (['new', 'reviewed', 'shortlisted'].includes(job.status)) for (const [id, w] of Object.entries(form)) if (w.from === 'ask' && w.is === undefined && drafts[id] === undefined) delete form[id];
  return { ...job, form };
}

// The writer read these jobs' forms from what the person has said so far.
export const readFromNow = (store, ...jobs) => store.updateState((s) => { for (const { key } of jobs) s.jobs[key].readFrom = restsOn(s.jobs[key], savedProfile()); });

// The profile saved in this test's state folder: a job the test ranks carries the wants version a review of it would name.
function savedProfile() {
  try { return JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), 'utf8')); } catch { return {}; }
}

// The wants version a review would name now, for a test that sets a job's verdict by hand.
export const wantsNow = () => wantsVersion(savedProfile());

export function mkJob(over = {}) {
  const ats = over.ats === undefined ? 'greenhouse' : over.ats;
  const key = over.key || `https://boards.greenhouse.io/acme/jobs/${Math.floor(Math.random() * 1e9)}`;
  const epUrl = { greenhouse: /^https:/.test(key) ? key : 'https://boards.greenhouse.io/acme/jobs/1', lever: 'https://jobs.lever.co/acme/abc-1', ashby: 'https://jobs.ashbyhq.com/acme/abc-1' }[ats] || key;
  const [, token = null, jobId = null] = ['greenhouse', 'lever', 'ashby'].includes(ats) ? new URL(epUrl).pathname.match(/^\/([^/]+)\/(?:jobs\/)?([^/]+)/) || [] : [];
  const employerPosting = ats ? { url: epUrl, system: ats, token, jobId, source: 'apply_link', confidence: 'exact', checkedAt: new Date().toISOString() } : null;
  const { questions, sheet, drafts, ...rest } = over;
  const form = { ...(questions === undefined ? {} : { questions: questions && withFieldIds(questions) }), ...(sheet === undefined ? {} : { sheet: sheet && { unanswered: [], forbidden: [], aiUseNever: [], unmapped: [], ...sheet, ...Object.fromEntries(['fields', 'unanswered', 'unmapped'].filter((k) => sheet[k]).map((k) => [k, withFieldIds(sheet[k])])) } }) };
  const job = { key, url: key, employerPosting, openConfirmed: true, ats: 'greenhouse', board: 'greenhouse:acme', title: 'Software Engineer', company: 'Acme', city: 'Berlin', region: '', country: '', remote: false, posted: new Date().toISOString(), type: 'Full-time', salary: null, desc: 'build things', place: 'Berlin|', hash: 'h1', status: 'new', firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString(), verifiedAt: new Date().toISOString(), warnings: [], parked: null, form: formRead(), contactTitles: ['Engineering Manager', 'Head of Engineering'], ...(over.fit !== undefined && over.mark === undefined ? { mark: 'fit' } : {}), ...(over.fit !== undefined || over.mark !== undefined ? { wantsFor: wantsVersion(savedProfile()) } : {}), ...rest, ...form };
  return readNow(job, savedProfile(), byLabel(drafts));
}

// The JSON a writer hands in. For each field of each job: a whole entry, or `[what the field is, its answer, why]`. With no answer a named field is left to
// code and any other one is "ask them"; a text in a field that is nothing on the list is the writer's own.
const entryOf = ([is, answer = null, why]) => ({ ...(is ? { is } : {}), ...(answer !== null ? { from: is ? 'said' : 'wrote', answer } : is && !why ? {} : { from: 'ask' }), ...(why ? { why } : {}) });
export const writerSays = (forms) => ({ forms: Object.fromEntries(Object.entries(forms).map(([key, form]) => [key, Object.fromEntries(Object.entries(form).map(([id, w]) => [id, Array.isArray(w) ? entryOf(w) : w]))])) });

// What the Opus writer reads: the file that its printed prompt names.
export const writerReads = (printed) => fs.readFileSync(/^Your task is in (.+?) \(\d+ lines\)/.exec(printed.prompt)[1], 'utf8');

// The id of the field of a job that has this label.
export const idOf = (job, label) => { const f = fieldsOf(job).find((x) => normLabel(x.label) === normLabel(label)); return f && f.id; };

// A job as an install from before fields had ids stored it: every field, answer and map entry named by the form's label only.
export function oldJob(over = {}) {
  const j = mkJob(over);
  const bare = (list) => (list || []).map(({ id, ...f }) => f);
  if (j.questions) j.questions = bare(j.questions);
  if (j.sheet) for (const k of ['fields', 'unanswered']) if (j.sheet[k]) j.sheet[k] = bare(j.sheet[k]);
  // what filled each field, and our texts, were kept apart
  j.fieldMap = Object.fromEntries(Object.entries(j.form).map(([k, w]) => [k, { source: w.is || 'none' }]));
  delete j.form;
  delete j.readFrom;
  if (over.drafts) j.drafts = over.drafts;
  return j;
}

// ---- one browser helper's turn on a handed-out form -----------------------------------------------------------------------------------
const stateNow = () => JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'state.json'), 'utf8'));
// A job handed out to a helper, as `J apply next` leaves it in the state.
export function handOut(state, key, over = {}) {
  const at = new Date().toISOString();
  const step = `step${(state.handouts ||= []).length + 1}`;
  state.handouts.push({ key, step, at, counted: true });
  state.jobs[key].inFlight = { step, at, host: 'h', mode: 'attended', submit: true, sheetHash: state.jobs[key].sheet.hash, ...over };
}
// The step of the job's handout, the last one also after it ended.
export const stepOf = (key) => { const s = stateNow(); return ((s.jobs[key] || {}).inFlight || {}).step || ((s.handouts || []).findLast((h) => h.key === key) || {}).step || 'no-step'; };
// The id that the last writer prompt printed, as its result is handed in with it. `prompt` first asks for one: a round's, or the one it names.
export const partId = (home, { prompt = false } = {}) => { if (prompt) runJobs(home, ['write-prompt', ...(Array.isArray(prompt) ? prompt : ['--round'])]); return ['--part-id', stateNow().roundParts.issued.at(-1).id]; };
// The turn up to the end of the fill, as references/fill.md has it: the live form is checked in the step's own tab, the file is staged,
// and only what is not as the sheet has it is handed in. `change` edits the filled form, as one that went wrong would show it.
function filledForm(home, key, { tab = 'tab-1', change = (r) => r } = {}) {
  const step = stepOf(key);
  const job = () => stateNow().jobs[key];
  const live = job().sheet.fields.map((f) => ({ id: f.id, label: f.label, required: Boolean(f.required), type: 'input_text' }));
  const checked = runJobs(home, ['sheet', 'check', key, '--live', '-', '--step', step, '--tab', tab], { input: JSON.stringify(live) });
  const { fields } = job().sheet;
  const staged = fields.some((f) => f.value === '<resume>') ? runJobs(home, ['uploads', 'stage', key]).json : null;
  const filled = [...fields.map((f) => ({ id: f.id, label: f.label, value: f.value === '<resume>' ? (staged || {}).name || '' : f.value, ...(f.parts ? { parts: f.parts } : {}) })), { id: 'comments', label: 'Comments', required: false, value: '' }];
  const read = change(filled).filter((r) => !filled.some((f) => JSON.stringify(f) === JSON.stringify(r)));
  return { step, checked, args: ['--tab', tab, '--url', job().employerPosting.url, '--read', '-'], input: JSON.stringify(read) };
}
// The turn's end: the last check before a submit, or the end of a fill that is not submitted (`['fill', 'done']`, `['dryrun', 'record']`).
export function lastCheck(home, key, hash, opts) {
  const f = filledForm(home, key, opts);
  return runJobs(home, ['may-submit', f.step, hash, ...f.args], { input: f.input });
}
export function endFill(home, cmd, key, opts) {
  const f = filledForm(home, key, opts);
  return runJobs(home, [...cmd, f.step, ...f.args], { input: f.input });
}
// The person saw one test form and said yes to it, for a test about what comes after.
export const testFormSeen = (store) => store.updateState((s) => { s.consent.dryRun = { records: [{ key: 'seen', submitted: false }], confirmedAt: new Date().toISOString() }; });

// A person who answered the referral question with "none": an answered, empty list, so no company waits for a referral.
export function noReferrals() {
  const file = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
  let p = {};
  try { p = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...p, referrals: {}, referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } }));
}

// The one generic reader of routed answers: the ingest shape for a need, or a thrown reason, as the old per-seller readers did.
export async function reader() {
  const { readResult } = await import('../../../skills/everjobs-start/scripts/lib/reader.mjs');
  const read = (kind, result, fields = {}) => { const r = readResult(kind, result, fields); if (!r.ok) throw new Error(r.reason); return r.ingest; };
  return { read, readResult };
}
