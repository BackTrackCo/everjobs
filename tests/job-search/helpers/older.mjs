// A setup of the earlier version in a fresh home, and the commands of this version over it. All people, companies and states are invented.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { look, mayGo } from '../../../skills/everjobs-start/scripts/lib/gates.mjs';
import { moveOlder } from '../../../skills/everjobs-start/scripts/lib/older.mjs';
import { loadState, sends } from '../../../skills/everjobs-start/scripts/lib/store.mjs';
import { ANSWERS, doc, FIELDS, runJ, seen, tmp, within } from './env.mjs';

const RESUME = 'Robin Vale\nrobin.vale@example.org\nBackend engineer. Built billing services in Go.';
export const PROFILE = {
  search: { role: 'Backend Engineer', roleWords: ['platform'], remote: true },
  places: ['Toronto'], applyMode: 'auto_no_new', autoAllow: ['terms', 'answers'], frequency: 'daily',
  facts: { first_name: 'Robin', phone: '416 555 0100' }, resumeText: RESUME,
};
export const YES = { unattended: { at: '2026-01-01T00:00:00Z' }, dryRun: { records: [], confirmedAt: '2026-01-02T00:00:00Z' } };
export const AT = '2026-03-01T10:00:00.000Z';
export const now = () => new Date().toISOString();

export const url = (n) => `https://jobs.ashbyhq.com/co${n}/11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;
export const job = (n, more = {}) => ({ key: url(n), url: url(n), company: `Company ${n}`, title: 'Backend Engineer', desc: `Company ${n} hires for Go services.`, ats: 'ashby', board: `co${n}`, openConfirmed: true, status: 'reviewed', fit: 80, mark: 'fit', fitLine: 'Go services', action: 'send', wantsFor: 'w1', ...more });
export const jobs = (...list) => Object.fromEntries(list.map((j) => [j.key, j]));
export const state = (more = {}) => ({ schemaVersion: 1, jobs: {}, applications: [], consent: YES, start: { pick: { status: 'done', shownAt: AT } }, ...more });
// A document as the model would write it from the old setup.
const page = ({ text = 'Go work.', ...lines } = {}) => doc({ send: 'show you first', most: '5 a day', ...lines, text: `## What fits me\n\n${text}` });

// `wallet` is what the wallet's command answers, under the name `bin`.
export function old({ profile = PROFILE, st = state(), rules = [], lessons = [], note = 'No ad tech.', answers = [], files = {}, wallet = null, bin = 'eververb' } = {}) {
  const root = tmp('everjobs-older-');
  const own = { TENJIN_SKILLS_DIR: path.join(root, 'skills'), CLAUDE_PROJECT_DIR: path.join(root, 'project'), HOME: path.join(root, 'home'), PATH: path.join(root, 'bin'), CLAUDE_CONFIG_DIR: undefined };
  for (const d of Object.values(own).filter(Boolean)) fs.mkdirSync(d, { recursive: true });
  if (wallet !== null) fs.writeFileSync(path.join(own.PATH, bin), `#!/bin/sh\necho called >> '${root}/calls'\necho '${wallet}'\n`, { mode: 0o755 });
  const dir = path.join(own.TENJIN_SKILLS_DIR, 'job-search'), mine = path.join(own.TENJIN_SKILLS_DIR, 'everjobs');
  const put = (name, v) => { if (v === null) return; const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); };
  for (const [name, v] of Object.entries({ 'profile.json': profile, 'state.json': st, 'rules.json': { rules, lessons }, 'prefs.json': { note, wantsRev: 1 }, 'answers.json': { entries: answers }, ...files })) put(name, v);
  let n = 0;
  const file = (v, ext = 'json') => { const f = path.join(root, `in-${++n}.${ext}`); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); return f; };
  const j = (...args) => runJ(own, args);
  const must = (...args) => { const r = j(...args); assert.equal(r.ok, true, `J ${args.join(' ')} => ${JSON.stringify(r)}`); return r; };
  const stored = () => within(own, loadState);
  const document = path.join(mine, 'how-i-apply.md');
  const h = {
    root, own, dir, mine, document, put, file, j, must, stored,
    // a real process
    run: (args, more = {}) => spawnSync(process.execPath, args, { env: { ...own, ...more }, cwd: own.CLAUDE_PROJECT_DIR, encoding: 'utf8' }),
    move: () => within(own, moveOlder),
    write(lines) { fs.mkdirSync(mine, { recursive: true }); fs.writeFileSync(document, page(lines)); return h; },
    check: (lines) => h.write(lines).j('older', '--done'),
    widest: () => stored().older,
    log: () => within(own, sends),
    job: (n) => within(own, () => { const x = loadState().jobs[url(n)]; return x && { ...x, desc: x.desc }; }),
    // the gates as they stand once the document is checked: only the sends and the holds of the move decide
    why: (x) => within(own, () => {
      if (!fs.existsSync(document)) fs.writeFileSync(document, page({ send: 'on my own', most: 'no number' }));
      const s = loadState();
      delete s.older;
      return mayGo(s, x, look(s)).why;
    }),
    called: () => fs.existsSync(path.join(root, 'calls')),
    old: () => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort().map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')])),
    mtimes: () => fs.readdirSync(own.TENJIN_SKILLS_DIR, { recursive: true }).sort().map((f) => `${f} ${fs.statSync(path.join(own.TENJIN_SKILLS_DIR, f)).mtimeMs}`),
    // a job with a form and answers, so that only the gates stand between it and a send
    ready(key, more = {}) {
      const at = more.url || `https://jobs.ashbyhq.com/${key}co/11111111-2222-4333-8444-999999999999`;
      must('add', file([{ key, company: `Company ${key}`, title: 'Backend Engineer', url: at, desc: 'Go services.', place: 'Toronto', fit: 90, mark: 'fit', line: 'x', ...more }]));
      must('resume', file('%PDF invented', 'pdf'), '--text', file(RESUME, 'txt'));
      must('form', key, file(seen(FIELDS)), '--url', at);
      must('answers', key, file(ANSWERS), '--wishes', must('show', key).wishes);
      return h;
    },
    start: (key) => j('start', key, '--tab', 't1'),
  };
  return h;
}
