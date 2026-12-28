// The memory: one state file with a lock and a check value, and one file for each send. Lock and atomic write are copied from everjobs-start.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const home = () => path.join(process.env.TENJIN_SKILLS_DIR || path.join(os.homedir(), '.tenjin-skills'), 'everjobs');
const at = (name) => path.join(home(), name);
export const documentFile = () => at('how-i-apply.md');
export const resumeText = () => at('resume.txt');
export const toolsDir = () => at('tools');
export const historyFile = (when) => at(path.join('history', `how-i-apply ${when.replace(/:/g, '.')}.md`));
export const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
export const hashOf = (v) => sha(JSON.stringify(v)).slice(0, 12);
export const newId = () => crypto.randomBytes(4).toString('hex');
export class Refused extends Error { constructor(why, say, more = {}) { super(say); this.out = { ok: false, why, say, ...more }; } }

export const readOr = (file, fallback = null) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } };
export function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${newId()}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// ---- the check value ----
// Each write of the state and of a send record carries a check value made with a key of this machine. A write that did not come through a
// command has none, so it is thrown away. This stops a slip or an order on a page. It does not stop a program that reads this file and the key.
function key(make) {
  const have = readOr(at('.key'));
  if (have || !make) return have || '';
  writeAtomic(at('.key'), crypto.randomBytes(32).toString('hex'));
  return readOr(at('.key'));
}
const mac = (text, make = false) => crypto.createHmac('sha256', key(make)).update(text).digest('hex');

const EMPTY = () => ({ v: 1, jobs: {}, halt: null, spend: [], resume: null });
// The order copy, check value, state means that a crash at any point leaves one file that fits the check value.
function save(state) {
  const text = JSON.stringify(state);
  writeAtomic(at('state.copy.json'), text);
  writeAtomic(at('state.seal'), mac(text, true));
  writeAtomic(at('state.json'), text);
}
export function loadState({ locked = false } = {}) {
  const [text, copy, seal] = ['state.json', 'state.copy.json', 'state.seal'].map((f) => readOr(at(f)));
  if (text === null && copy === null && seal === null && !key() && !fs.existsSync(at('sent'))) return EMPTY();
  if (seal !== null && text !== null && mac(text) === seal) return JSON.parse(text);
  if (seal !== null && copy !== null && mac(copy) === seal) {
    if (locked && text !== null) fs.renameSync(at('state.json'), at(`state.refused-${Date.now()}.json`));
    return JSON.parse(copy);
  }
  if (!locked) return withLock(() => loadState({ locked: true })); // a reader that met a write half-way looks again
  throw new Refused('state_changed_outside', 'My record of your jobs was changed by something other than my own commands, and the copy too. I stopped everything that writes to it, sending included.');
}
export function updateState(fn) {
  return withLock(() => {
    const state = loadState({ locked: true });
    const out = fn(state);
    save(state);
    return out;
  });
}

// ---- the send records ----
// One file for each send, written before the click: the one home of what went out. A record that no command wrote, or that was changed, still
// counts as a send that nobody can tell about.
const recordFile = (step) => at(path.join('sent', `${step}.json`));
export function writeRecord(r) { const body = JSON.stringify(r); writeAtomic(recordFile(r.step), JSON.stringify({ seal: mac(body, true), body: r }, null, 1)); }
function readRecord(file) {
  let r = null;
  try { r = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const body = (r && r.body) || {};
  return r && r.seal === mac(JSON.stringify(body)) ? body : { ...body, step: path.basename(file, '.json'), key: String(body.key || ''), company: String(body.company || ''), title: String(body.title || ''), at: Date.parse(body.at) ? body.at : fs.statSync(file).mtime.toISOString(), outcome: 'unknown', changedOutside: true };
}
export function sends() {
  let names = [];
  try { names = fs.readdirSync(at('sent')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return names.filter((n) => n.endsWith('.json')).map((n) => readRecord(at(path.join('sent', n)))).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// ---- the lock ----
const cell = new Int32Array(new SharedArrayBuffer(4));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export function withLock(fn, timeoutMs = 60_000) {
  const file = at('state.lock');
  fs.mkdirSync(home(), { recursive: true, mode: 0o700 });
  const start = Date.now();
  for (let pause = 5; ; pause = Math.min(pause * 2, 100)) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const text = readOr(file);
      if (text === null) continue;
      const pid = Number(text);
      let stale = false;
      if (text.trim() && Number.isInteger(pid) && pid > 0) stale = !alive(pid);
      else try { stale = Date.now() - fs.statSync(file).mtimeMs > 2000; } catch {} // empty: its holder may be about to write its number
      if (stale) { try { if (readOr(file) === text) fs.unlinkSync(file); } catch {} continue; }
      if (Date.now() - start > timeoutMs) throw new Refused('busy', 'Another command holds the record. Run this again.');
      Atomics.wait(cell, 0, 0, pause * (0.5 + Math.random() / 2));
    }
  }
  try { return fn(); } finally { try { fs.unlinkSync(file); } catch {} }
}
