import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function rootDir() {
  return process.env.TENJIN_SKILLS_DIR || path.join(os.homedir(), '.tenjin-skills');
}
export function stateDir() {
  return path.join(rootDir(), 'job-search');
}
export function writingRulesPath() {
  return path.join(rootDir(), 'writing', 'rules.md');
}
export function writingSamplesPath() {
  return path.join(rootDir(), 'writing', 'samples.md');
}
export function writingStylePath() {
  return path.join(rootDir(), 'writing', 'style.json');
}
export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}
export function writeJsonAtomic(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function codeHash() {
  const h = crypto.createHash('sha256');
  for (const f of ['scripts/jobs.mjs', 'scripts/lib/watcher.mjs', 'scripts/lib/sweep.mjs', 'scripts/lib/work.mjs', 'scripts/lib/routed.mjs', 'scripts/lib/prepare.mjs', 'scripts/lib/ingest.mjs', 'scripts/lib/notes.mjs', 'scripts/lib/upkeep.mjs', 'scripts/lib/handover.mjs', 'scripts/lib/updates.mjs', 'scripts/lib/recheck.mjs']) h.update(fs.readFileSync(path.join(SKILL_DIR, f)));
  return h.digest('hex');
}

// The hash of every file under scripts/, once for each process: a release that changes any of them is a new version (the mark of the hold re-check).
let allHash = null;
export function scriptsHash() {
  if (allHash) return allHash;
  const h = crypto.createHash('sha256');
  const walk = (dir, rel) => {
    for (const n of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = path.posix.join(rel, n.name);
      if (n.isDirectory()) walk(path.join(dir, n.name), r);
      else { h.update(r); h.update(fs.readFileSync(path.join(dir, n.name))); }
    }
  };
  walk(path.join(SKILL_DIR, 'scripts'), '');
  return (allHash = h.digest('hex'));
}
