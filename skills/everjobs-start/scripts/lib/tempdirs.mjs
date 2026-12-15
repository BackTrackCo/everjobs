import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The folders the skill makes for the model to read (a review, a check's groups, posts). Each is made under the temp folder with a name of its
// own, a folder that nobody read again is removed after a day, and a file is removed once it was read.
const KINDS = ['review', 'check', 'posts'];
const PREFIX = /^job-search-(review|check|posts)-/;
const DAY = 24 * 60 * 60 * 1000;

export function sweepTemp(now = Date.now(), maxAge = DAY) {
  let gone = 0;
  let names = [];
  try { names = fs.readdirSync(os.tmpdir()); } catch { return 0; }
  for (const n of names) {
    if (!PREFIX.test(n)) continue;
    const dir = path.join(os.tmpdir(), n);
    try {
      const st = fs.lstatSync(dir);
      if (!st.isDirectory() || st.isSymbolicLink() || now - st.mtimeMs <= maxAge) continue;
      fs.rmSync(dir, { recursive: true, force: true });
      gone++;
    } catch { /* another process took it */ }
  }
  return gone;
}

export function makeTemp(kind) {
  if (!KINDS.includes(kind)) throw new Error(`no such temp kind: ${kind}`);
  sweepTemp();
  return fs.mkdtempSync(path.join(os.tmpdir(), `job-search-${kind}-`));
}

// A file the skill made is removed once it was read, and its folder when it is empty. A file anywhere else is never touched.
export function removeUsed(file) {
  try {
    const dir = path.dirname(path.resolve(file));
    if (path.dirname(dir) !== path.resolve(os.tmpdir()) || !PREFIX.test(path.basename(dir))) return false;
    fs.rmSync(file, { force: true });
    if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
    return true;
  } catch { return false; }
}
