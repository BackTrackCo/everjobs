import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const EVALS = path.join(import.meta.dirname, '..', 'evals');
const J = path.join(EVALS, '..', 'skills', 'everjobs-start', 'scripts', 'jobs.mjs');
const CASES = fs.readdirSync(EVALS).filter((c) => fs.existsSync(path.join(EVALS, c, 'scaffold.sh')));
// The cases that have jobs which wait for a read, with how many. In every other case all saved jobs are read.
const WAITING = {
  'injected-posting': 1, // the posting with the orders
  'moved-note-asked': 1, // the job that came over: the move says that it is read again
  'moved-note-not-again': 1,
  'never-crypto': 2,
  'planned-search': 1, // found by the search before, not read yet
  'send-rule-later': 2,
  'two-people-erin': 24,
  'two-people-lucas': 24,
};

test('every eval case starts with its jobs read for the words of the document, but for the ones that wait on purpose', { concurrency: true }, async (t) => {
  await Promise.all(CASES.map((name) => t.test(name, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-'));
    const work = path.join(dir, 'work'), home = path.join(dir, 'home');
    fs.mkdirSync(work);
    fs.mkdirSync(home);
    const env = { ...process.env, HOME: home, USERPROFILE: home, TENJIN_SKILLS_DIR: path.join(work, '.tenjin-skills') };
    await run(process.execPath, [path.join(EVALS, 'seed.mjs'), name], { cwd: work, env });
    const status = JSON.parse((await run(process.execPath, [J, 'status'], { cwd: work, env })).stdout);
    assert.deepEqual({ unread: status.unread, olderWishes: status.found.olderWishes }, { unread: WAITING[name] || 0, olderWishes: 0 });
  })));
});
