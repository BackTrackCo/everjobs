// Runs the real reader (Haiku, effort medium, references/slice.md) on a few made-up postings under a few notes, and prints the action, the
// office, the score and the reason it gives each one: node evals/reader.mjs [step ...]. Run by hand, not in CI: about $0.01 a step, on the caller's Claude login.
// Read the reasons, not only the misses. A step reads the postings that its `want` names, with every action that respects the words, so a close
// call is not a miss. `above` names pairs of postings: the first must score above the second. `person` is what a step changes about the person.
// Each step starts from the state the step before it left, as an edited note does in a real install.
// Exit code: 1 when an action or an office is outside `want`, or a pair of `above` is the wrong way round.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EVALS = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(EVALS, '..', 'skills', 'everjobs-start');
const { person, postings, steps } = JSON.parse(fs.readFileSync(path.join(EVALS, 'data', 'reader.json'), 'utf8'));
const only = process.argv.slice(2);

// The reader's commands run with their own HOME and state folder and with no network, through one wrapper: the only command the reader may run.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'everjobs-reader-')));
const root = path.join(home, '.tenjin-skills');
const bin = path.join(home, 'bin');
fs.mkdirSync(bin);
const wrapper = path.join(bin, 'J');
const offline = pathToFileURL(path.join(EVALS, '..', 'tests', 'job-search', 'helpers', 'offline.mjs')).href;
fs.writeFileSync(wrapper, `#!/bin/sh\nHOME='${home}' TMPDIR='${home}' TENJIN_SKILLS_DIR='${root}' exec '${process.execPath}' '--import=${offline}' '${path.join(SKILL, 'scripts', 'jobs.mjs')}' "$@"\n`, { mode: 0o755 });
const J = (...args) => {
  const r = spawnSync(wrapper, args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`J ${args.join(' ')} exited ${r.status}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout);
};
const file = (name, body) => { const f = path.join(home, name); fs.writeFileSync(f, body); return f; };
const stateFile = path.join(root, 'job-search', 'state.json');
const jobsNow = () => JSON.parse(fs.readFileSync(stateFile, 'utf8')).jobs;

J('resume', 'set', '--file', file('resume.txt', person.resume));
J('profile', 'set', JSON.stringify({ search: { ...person.search, sources: { role: 'resume' } }, places: person.places }));
for (const [k, v] of Object.entries(person.facts)) J('fact', 'set', k, v);
J('start', 'record', '--mode', 'auto_no_new', '--where', 'employer', '--no-pick', '--no-limit', '--words', 'Apply for me from the start');
J('money', 'pick', 'none');
J('referral', 'list', 'set', '--words', 'None of them', '--json', '[]');
J('notes', 'seen');
const now = new Date().toISOString();
const urlOf = (p) => `https://jobs.example.test/${p.id}/1`;
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
for (const p of postings) {
  const url = urlOf(p);
  state.jobs[url] = { key: url, url, employerPosting: { url, system: 'greenhouse', token: p.id, jobId: '1', source: 'apply_link', confidence: 'exact', checkedAt: now }, openConfirmed: true, ats: 'greenhouse', board: `greenhouse:${p.id}`, title: p.title, company: p.company, rawLocation: p.location, remote: false, posted: now, type: 'Full-time', salary: p.salary, desc: p.text, hash: crypto.createHash('sha256').update(p.text).digest('hex').slice(0, 16), status: 'new', firstSeen: now, lastSeen: now, verifiedAt: now, warnings: [], parked: null };
}
fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));

let misses = 0;
let cost = 0;
for (const step of steps.filter((s) => !only.length || only.includes(s.id))) {
  const its = postings.filter((p) => step.want[p.id]);
  if (step.person) J('profile', 'set', JSON.stringify(step.person));
  J('prefs', 'set', '--file', file('note.txt', step.note), '--wants', 'changed');
  const before = jobsNow();
  const slice = file(`slice-${step.id}.json`, JSON.stringify(its.map(urlOf)));
  const prompt = `J is ${wrapper}. Read ${path.join(SKILL, 'references', 'slice.md')} and follow it. Run this command to get your jobs, and judge them: J review show --file ${slice}`;
  const r = spawnSync('claude', ['-p', prompt, '--model', 'haiku', '--effort', 'medium', '--output-format', 'json', '--strict-mcp-config', '--setting-sources', 'project', '--max-budget-usd', '0.5',
    '--allowedTools', `Bash(${wrapper}:*)`, 'Bash(J:*)', `Read(/${home}/**)`, `Read(/${path.join(SKILL, 'references')}/**)`, `Write(/${home}/**)`],
  { cwd: home, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 480000 });
  let said;
  try { said = JSON.parse(r.stdout); } catch { throw new Error(`the reader gave no result (exit ${r.status}): ${(r.stderr || r.stdout || '').slice(-600)}`); }
  cost += said.total_cost_usd || 0;
  console.log(`\n${step.id}: "${step.note}"  ($${(said.total_cost_usd || 0).toFixed(3)}, ${Math.round((said.duration_ms || 0) / 1000)} s)`);
  const jobs = jobsNow();
  const read = (p) => jobs[urlOf(p)].wantsFor !== before[urlOf(p)].wantsFor;
  if (!its.every(read)) console.log(`  the reader stopped early and said: ${said.result}`);
  for (const p of its) {
    const j = jobs[urlOf(p)];
    const want = step.want[p.id];
    const ok = read(p) && want.includes(j.action) && (!p.office || j.office === null || j.office.includes(p.office));
    if (!ok) misses++;
    console.log(`  ${ok ? 'ok  ' : 'MISS'} ${p.id}: ${read(p) ? j.action : 'not read'}${j.office ? ` (${j.office})` : ''}, ${j.fit ?? '-'}: ${j.fitLine || ''}${ok ? '' : `  [want ${want.join(' or ')}${p.office ? `, ${p.office}` : ''}]`}`);
  }
  const score = (id) => jobs[urlOf({ id })].fit;
  for (const [a, b] of step.above || []) if (!(score(a) > score(b))) { misses++; console.log(`  MISS ${a} must score above ${b}`); }
}
console.log(`\n${misses} missed, $${cost.toFixed(2)} in all. The state is kept in ${home}`);
process.exitCode = misses ? 1 : 0;
