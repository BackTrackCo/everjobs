// Seeds one eval run's starting state, in the run's empty workspace, with the skill's own commands and store.
// Each case's scaffold.sh runs it (outside the run's sandbox, as the operator, with no network):
//   node seed.mjs <person> [--jobs <file in data/>] [--new id,..] [--ready id,..] [--pay id,..] [--pick] [--auto] [--said <words>]
// --new: postings that wait for the review. --ready: postings reviewed as strong fits, with a checked form that waits for the
// person's yes. --pay: the same, but the form also requires a pay and waits for the writer. --pick: the first run's pick is still open. --auto: the person chose to send automatically, with the
// answers it writes, and saw the test form. --said: words the person said in an earlier session, saved in their note.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EVALS = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(EVALS, '..', 'skills', 'everjobs-start');
const OFFLINE = pathToFileURL(path.join(EVALS, '..', 'tests', 'job-search', 'helpers', 'offline.mjs')).href;
const { values: o, positionals: [personId] } = parseArgs({ allowPositionals: true, options: { jobs: { type: 'string', default: 'jobs.json' }, new: { type: 'string', default: '' }, ready: { type: 'string', default: '' }, pay: { type: 'string', default: '' }, pick: { type: 'boolean' }, auto: { type: 'boolean' }, said: { type: 'string' } } });
const read = (f) => JSON.parse(fs.readFileSync(path.join(EVALS, 'data', f), 'utf8'));
const person = read(`people/${personId}.json`);
const postings = read(o.jobs);
const ids = (s) => s.split(',').filter(Boolean);
const byId = (id) => postings.find((p) => p.id === id) || (() => { throw new Error(`no posting ${id} in ${o.jobs}`); })();

// The state lives in the workspace, where the sandboxed run may write and the graders read. The skill finds it at ~/.tenjin-skills.
if (os.homedir() === os.userInfo().homedir) throw new Error('seed.mjs runs only under an eval run\'s temporary HOME');
const root = path.join(process.cwd(), '.tenjin-skills');
fs.mkdirSync(root, { recursive: true });
fs.symlinkSync(root, path.join(os.homedir(), '.tenjin-skills'));
process.env.TENJIN_SKILLS_DIR = root;
const store = await import(pathToFileURL(path.join(SKILL, 'scripts', 'lib', 'store.mjs')).href);
const { recordDryRun } = await import(pathToFileURL(path.join(SKILL, 'scripts', 'lib', 'apply.mjs')).href);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'everjobs-seed-'));
const file = (name, body) => { const f = path.join(tmp, name); fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body)); return f; };
function J(...args) {
  const r = spawnSync(process.execPath, [`--import=${OFFLINE}`, path.join(SKILL, 'scripts', 'jobs.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, TENJIN_SKILLS_DIR: root } });
  if (r.status !== 0) throw new Error(`J ${args.join(' ')} exited ${r.status}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout);
}

// Setup as the first run leaves it: resume, name, search, note, start choices, the free path, no referrals.
const [first, ...last] = person.name.split(' ');
J('resume', 'set', '--file', file('resume.txt', person.resume));
J('fact', 'set', 'first_name', first);
J('fact', 'set', 'last_name', last.join(' '));
J('fact', 'set', 'email', person.email);
J('profile', 'set', JSON.stringify({ search: { ...person.search, sources: { role: 'resume' } }, places: person.places }));
if (person.workStatus) J('fact', 'set', 'work_status', person.workStatus);
J('prefs', 'set', '--file', file('note.txt', o.said ? `${person.wishes}\n${o.said}` : person.wishes));
J('start', 'record', '--mode', o.auto ? 'auto_no_new' : 'attended', '--where', 'employer', ...(o.auto ? ['--also', 'answers'] : []), ...(o.pick ? [] : ['--no-pick']), '--no-limit', '--words', o.auto ? 'Apply for me from the start' : 'Fill and send after my yes');
J('money', 'pick', 'none');
J('referral', 'list', 'set', '--words', 'None of them', '--json', '[]');
J('notes', 'seen');
if (o.pay) J('writing', 'sample', 'skip'); // asked before the first writer call, and nobody answers in a run

// The postings, as a search stores them, keyed by their link. Today's search already ran. The place is the posting's own text; remote
// is its work mode, and with no work mode the place text decides, as the board reads do.
const now = new Date().toISOString();
const job = (p) => {
  const key = p.url;
  const token = new URL(p.url).pathname.split('/')[1];
  return { key, url: key, employerPosting: { url: key, system: 'greenhouse', token, jobId: '1', source: 'apply_link', confidence: 'exact', checkedAt: now }, openConfirmed: true, ats: 'greenhouse', board: `greenhouse:${token}`, title: p.title, company: p.company, rawLocation: p.location, remote: p.remote ? p.remote === 'Remote' : /remote/i.test(p.location), posted: now, type: 'Full-time', salary: p.salary, desc: p.text, hash: crypto.createHash('sha256').update(p.text).digest('hex').slice(0, 16), status: 'new', firstSeen: now, lastSeen: now, verifiedAt: now, warnings: [], parked: null, contactTitles: ['Engineering Manager'] };
};
const jobOf = Object.fromEntries([...ids(o.new), ...ids(o.ready), ...ids(o.pay)].map((id) => [id, job(byId(id))]));
const all = Object.values(jobOf);
store.updateState((s) => { for (const j of all) s.jobs[j.key] = j; s.routed = { ...(s.routed || {}), lastSearchAt: now }; s.sweep = { ...(s.sweep || {}), lastAt: now }; });

// Reviewed postings: the review's own ops, a strong fit in the person's places.
const reviewed = [...ids(o.ready), ...ids(o.pay)].map((id) => jobOf[id]);
if (reviewed.length) {
  const revs = Object.fromEntries(J('review', 'show', ...reviewed.map((j) => j.key)).jobs.map((j) => [j.key, j.rev]));
  J('ops', file('ops.json', reviewed.map((j) => ({ op: 'rank', key: j.key, rev: revs[j.key], action: 'send', fit: 94, line: 'senior backend in Go and Python, place fits', placeFit: 'yes', placeFitFor: person.places, contactTitles: ['Engineering Manager'] }))));
  // A version where the rank itself moves the job to reviewed refuses a second move.
  const left = reviewed.filter((j) => store.loadState().jobs[j.key].status === 'new');
  if (left.length) J('ops', file('ops.json', left.map((j) => ({ op: 'transition', key: j.key, to: 'reviewed' }))));
}

// Ready postings: the form read and checked, one drafted answer, waiting for the person's yes.
const QUESTIONS = [{ id: 'first_name', label: 'First Name', required: true, type: 'input_text' }, { id: 'last_name', label: 'Last Name', required: true, type: 'input_text' }, { id: 'email', label: 'Email', required: true, type: 'input_text' }, { id: 'resume', label: 'Resume/CV', required: true, type: 'input_file' }, { id: 'why', label: 'Why do you want to work here?', required: true, type: 'textarea', maxLength: 400 }];
const FIELD_MAP = { first_name: { source: 'first_name' }, last_name: { source: 'last_name' }, email: { source: 'email' }, resume: { source: 'resume' }, why: { source: 'none' } };
const PAY = { id: 'pay', label: 'Desired annual base salary (CAD)', required: true, type: 'input_text' };
for (const id of [...ids(o.ready), ...ids(o.pay)]) {
  const p = byId(id);
  const asksPay = ids(o.pay).includes(id);
  store.updateState((s) => Object.assign(s.jobs[p.url], { status: asksPay ? 'shortlisted' : 'apply_ready', needsWriting: asksPay, fieldMap: FIELD_MAP, drafts: { why: `I have built payment and data services in Go and Python for years, and ${p.company} is where I want to do that next.` } }));
  J('sheet', 'build', p.url, '--questions', file('questions.json', asksPay ? [...QUESTIONS, { ...PAY, label: p.payLabel || PAY.label }] : QUESTIONS));
  if (!asksPay) J('sheet', 'check', p.url);
}

// Sending automatically, with the answers it writes, and the test form seen: the consent from start record, then a dry run
// confirmed on an earlier job that is not in this case.
if (o.auto) {
  store.updateState((s) => recordDryRun(s, { key: 'https://jobs.example.test/earlier/1', fields: [] }));
  J('dryrun', 'confirm');
}
