// Seeds one eval run's starting state, in the run's empty workspace, with the skill's own commands and store.
// Each case's scaffold.sh runs it (outside the run's sandbox, as the operator, with no network):
//   node seed.mjs <person> [--jobs <file>] [--new id,..] [--fit id,..] [--ready id,..] [--pick] [--auto]
// --new: postings that wait for the review. --fit: postings already reviewed as strong fits. --ready: reviewed postings with a
// checked form that waits for the person's yes. --pick: the first run's pick is still open. --auto: the person chose to send
// automatically and saw the test form.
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
const { values: o, positionals: [personId] } = parseArgs({ allowPositionals: true, options: { jobs: { type: 'string', default: 'jobs.json' }, new: { type: 'string', default: '' }, fit: { type: 'string', default: '' }, ready: { type: 'string', default: '' }, pick: { type: 'boolean' }, auto: { type: 'boolean' } } });
const read = (f) => JSON.parse(fs.readFileSync(path.join(EVALS, 'data', f), 'utf8'));
const person = read(`people/${personId}.json`);
const postings = read(o.jobs);
const ids = (s) => s.split(',').filter(Boolean);
const byId = (id) => postings.find((p) => p.id === id) || (() => { throw new Error(`no posting ${id} in ${o.jobs}`); })();

// The state lives in the workspace, where the sandboxed run may write and the graders read. The skill finds it at ~/.tenjin-skills.
const root = path.join(process.cwd(), '.tenjin-skills');
fs.mkdirSync(root, { recursive: true });
fs.symlinkSync(root, path.join(os.homedir(), '.tenjin-skills'));
process.env.TENJIN_SKILLS_DIR = root;
const store = await import(pathToFileURL(path.join(SKILL, 'scripts', 'lib', 'store.mjs')).href);
const { recordDryRun, confirmDryRun } = await import(pathToFileURL(path.join(SKILL, 'scripts', 'lib', 'apply.mjs')).href);
const { loadOverlay } = await import(pathToFileURL(path.join(SKILL, 'scripts', 'lib', 'overlay.mjs')).href);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'everjobs-seed-'));
const file = (name, body) => { const f = path.join(tmp, name); fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body)); return f; };
function J(...args) {
  const input = args[args.length - 1] && args[args.length - 1].stdin;
  const argv = input ? args.slice(0, -1) : args;
  const r = spawnSync(process.execPath, [`--import=${OFFLINE}`, path.join(SKILL, 'scripts', 'jobs.mjs'), ...argv], { encoding: 'utf8', input, env: { ...process.env, TENJIN_SKILLS_DIR: root } });
  if (r.status !== 0) throw new Error(`J ${argv.join(' ')} exited ${r.status}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout);
}

// Setup as the first run leaves it: resume, name, search, note, start choices, the free path, no referrals.
const [first, ...last] = person.name.split(' ');
J('resume', 'set', '--file', file('resume.txt', person.resume));
J('fact', 'set', 'first_name', first);
J('fact', 'set', 'last_name', last.join(' '));
J('fact', 'set', 'email', person.email);
J('profile', 'set', JSON.stringify({ search: { role: person.role, roleWords: ['python', 'go'], variants: ['backend developer', 'platform engineer'], ycRole: 'software-engineer', remote: person.remote, sources: { role: 'resume' } }, places: person.places }));
J('prefs', 'set', '--file', file('note.txt', person.wishes));
J('start', 'record', '--mode', o.auto ? 'auto_no_new' : 'attended', '--where', 'employer', ...(o.auto ? ['--also', 'none'] : []), ...(o.pick ? [] : ['--no-pick']), '--no-limit', '--words', o.auto ? 'Apply for me from the start' : 'Fill and send after my yes');
J('money', 'pick', 'none');
J('referral', 'list', 'set', '--words', 'None of them', '--json', '[]');
J('notes', 'seen');

// The postings, as a search stores them, keyed by their link. Today's search already ran.
const now = new Date().toISOString();
const job = (p) => {
  const [city, region, country] = p.location.startsWith('Remote') ? ['', '', 'Canada'] : p.location.split(',').map((x) => x.trim());
  const key = p.url;
  return { key, url: key, employerPosting: { url: key, system: 'greenhouse', token: p.id, jobId: '1', source: 'apply_link', confidence: 'exact', checkedAt: now }, openConfirmed: true, ats: 'greenhouse', board: `greenhouse:${p.id}`, title: p.title, company: p.company, city, region, country, rawLocation: p.location, remote: p.remote, posted: now, type: 'Full-time', salary: p.salary && `${p.salary.min}-${p.salary.max} ${p.salary.currency}/${p.salary.period}`, desc: p.text, place: `${city}|${country}`, hash: crypto.createHash('sha256').update(p.text).digest('hex').slice(0, 16), status: 'new', firstSeen: now, lastSeen: now, verifiedAt: now, warnings: [], parked: null, contactTitles: ['Engineering Manager'] };
};
const jobOf = Object.fromEntries([...ids(o.new), ...ids(o.fit), ...ids(o.ready)].map((id) => [id, job(byId(id))]));
const all = Object.values(jobOf);
store.updateState((s) => { for (const j of all) s.jobs[j.key] = j; s.routed = { ...(s.routed || {}), lastSearchAt: now }; s.sweep = { ...(s.sweep || {}), lastAt: now }; });

// Reviewed postings: the review's own ops, a strong fit in the person's places.
const reviewed = [...ids(o.fit), ...ids(o.ready)].map((id) => jobOf[id]);
if (reviewed.length) J('ops', file('ops.json', reviewed.flatMap((j) => [{ op: 'rank', key: j.key, rev: j.hash, mark: 'fit', fit: 94, line: 'senior backend in Go and Python, place fits', placeFit: 'yes', placeFitFor: person.places, contactTitles: ['Engineering Manager'] }, { op: 'transition', key: j.key, to: 'reviewed' }])));

// Ready postings: the form read and checked, one drafted answer, waiting for the person's yes.
const QUESTIONS = [{ label: 'First Name', required: true, type: 'input_text' }, { label: 'Last Name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }, { label: 'Resume/CV', required: true, type: 'input_file' }, { label: 'Why do you want to work here?', required: true, type: 'textarea', maxLength: 400 }];
const FIELD_MAP = { 'first name': { source: 'first_name' }, 'last name': { source: 'last_name' }, email: { source: 'email' }, 'resume cv': { source: 'resume' }, 'why do you want to work here': { source: 'none' } };
for (const id of ids(o.ready)) {
  const p = byId(id);
  store.updateState((s) => Object.assign(s.jobs[p.url], { status: 'apply_ready', fieldMap: FIELD_MAP, drafts: { 'Why do you want to work here?': `I have built payment and data services in Go and Python for years, and ${p.company} is where I want to do that next.` } }));
  J('sheet', 'build', p.url, '--questions', file(`q-${id}.json`, QUESTIONS));
  J('sheet', 'check', p.url);
}

// Sending automatically, with the test form seen: the consent from start record, then a confirmed dry run.
if (o.auto) store.updateState((s) => { const profile = JSON.parse(fs.readFileSync(path.join(root, 'job-search', 'profile.json'), 'utf8')); recordDryRun(s, { key: all[0].key, fields: [] }); confirmDryRun(s, profile, loadOverlay()); });
