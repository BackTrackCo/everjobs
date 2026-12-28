// The search commands with a fresh home in the system's temp folder, a kit like the one of the entry script, and a fake network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCommands } from '../../skills/everjobs-thin/scripts/lib/find.mjs';
import { loadState, Refused, updateState } from '../../skills/everjobs-thin/scripts/lib/store.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SAVED = path.join(HERE, '../job-search/fixtures');
export const FILES = path.join(HERE, 'fixtures/boards-index');
export const saved = (name) => fs.readFileSync(path.join(SAVED, name), 'utf8');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'everjobs-find-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
export const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'everjobs');
let n = 0;
export function home({ document } = {}) {
  process.env.TENJIN_SKILLS_DIR = fs.mkdtempSync(path.join(root, 'h-'));
  process.env.CLAUDE_PROJECT_DIR = process.env.TENJIN_SKILLS_DIR;
  if (document !== undefined) { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(path.join(dir(), 'how-i-apply.md'), document); }
}
export const file = (value) => { const f = path.join(root, `in-${++n}.json`); fs.writeFileSync(f, JSON.stringify(value)); return f; };

const kit = {
  input: (where) => JSON.parse(fs.readFileSync(where, 'utf8')),
  usage: (say) => new Refused('usage', say),
  sticky: () => {},
  jobOf: (state, key) => { if (!Object.hasOwn(state.jobs, key || '')) throw new Refused('no_such_job', key); return state.jobs[key]; },
  write: (fn) => updateState((s) => fn(s, Date.now(), {})),
};
const commands = findCommands(kit);
export const J = async (name, ...words) => {
  const o = { _: [] };
  for (let i = 0; i < words.length; i++) {
    if (!words[i].startsWith('--')) o._.push(words[i]);
    else if (words[i + 1] === undefined || words[i + 1].startsWith('--')) o[words[i].slice(2)] = true;
    else o[words[i].slice(2)] = words[++i];
  }
  return commands[name](o);
};
export const state = () => loadState();
export const jobs = () => Object.values(loadState().jobs);
export const change = (fn) => updateState(fn);

// The network of a test: `routes` is a list of [start of a link, body or status or function]. Anything else is not found.
export function network(routes) {
  const calls = [];
  const fake = async (url, opts = {}) => {
    calls.push(String(url));
    const hit = routes.find(([start]) => String(url).startsWith(start));
    if (!hit) return new Response('', { status: 404 });
    const body = typeof hit[1] === 'function' ? hit[1](new URL(url), opts) : hit[1];
    if (body instanceof Response) return body;
    if (typeof body === 'number') return new Response('', { status: body });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  };
  fake.calls = calls;
  globalThis.fetch = fake;
  return fake;
}

// The daily job files with range reads, the list of systems and the board lists.
export function dailyFiles({ versions = { workday: 'w1', personio: 'p1' }, codec = 'uncompressed', dirs = [FILES, path.join(SAVED, 'boards-index')] } = {}) {
  return [['https://storage.stapply.ai/jobs/v1/', (u, opts) => {
    if (u.pathname === '/jobs/v1/manifest.json') return new Response(JSON.stringify({ by_ats: Object.fromEntries(Object.entries(versions).map(([k, v]) => [k, { parquet_sha256: v }])) }));
    const host = u.pathname.split('/')[3];
    const at = dirs.map((d) => path.join(d, `${host}.${codec}.parquet`)).find((f) => fs.existsSync(f));
    if (!at) return new Response('', { status: 404 });
    const buf = fs.readFileSync(at);
    const etag = `"${host}-${versions[host]}"`;
    if (opts.method === 'HEAD') return new Response(null, { headers: { etag, 'content-length': String(buf.length) } });
    const m = /^bytes=(\d+)-(\d*)$/.exec((opts.headers || {}).range || '');
    return new Response(new Uint8Array(buf.subarray(Number(m[1]), m[2] === '' ? buf.length : Number(m[2]) + 1)), { status: 206, headers: { etag } });
  }], ['https://raw.githubusercontent.com/', (u) => { const f = path.join(SAVED, 'boards-index/lists', path.basename(u.pathname)); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : 404; }]];
}
