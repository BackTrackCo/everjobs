import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JOBS, runJobs } from './helpers/env.mjs';

// Every command of `J` is named by the module's own table, so a new command is covered without a list here.
const { commands } = await import(JOBS);
const NAMES = Object.keys(commands);

const freshHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jobsearch-help-'));
const SEED = JSON.stringify({ schemaVersion: 1, seeded: 'a setup a person saved' });
const seededHome = () => {
  const home = freshHome();
  fs.mkdirSync(path.join(home, '.tenjin-skills', 'job-search'), { recursive: true });
  fs.writeFileSync(path.join(home, '.tenjin-skills', 'job-search', 'state.json'), SEED);
  return home;
};
// Every file and folder under a folder, relative and sorted, with the bytes of each file.
const tree = (dir) => {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p);
      if (e.isDirectory()) { out[rel + '/'] = null; walk(p); } else out[rel] = fs.readFileSync(p, 'utf8');
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
};
const stateOf = (home) => JSON.stringify(tree(home));

const helpCases = NAMES.flatMap((name) => [[name, '--help'], [name, '-h']]);

test('--help and -h on every command print help, exit 0 and create nothing in an empty state folder', () => {
  for (const args of helpCases) {
    const home = freshHome();
    const r = runJobs(home, args);
    assert.equal(r.code, 0, `${args.join(' ')} exits 0`);
    assert.ok(r.json && (r.json.usage || r.json[args[0]]), `${args.join(' ')} prints its usage`);
    assert.deepEqual(tree(home), {}, `${args.join(' ')} makes no file or folder`);
  }
});

test('--help and -h on every command leave a seeded state byte for byte the same', () => {
  for (const args of helpCases) {
    const home = seededHome();
    const before = stateOf(home);
    const r = runJobs(home, args);
    assert.equal(r.code, 0, `${args.join(' ')} exits 0`);
    assert.equal(stateOf(home), before, `${args.join(' ')} changes no byte of the seeded state`);
  }
});

test('start record --help records no setup, and a bare call prints the general usage without state', () => {
  const home = seededHome();
  const before = stateOf(home);
  assert.equal(runJobs(home, ['start', 'record', '--help']).code, 0);
  assert.equal(runJobs(home, ['start', 'record', '--mode', 'attended', '--frequency', 'daily', '--help']).code, 0);
  assert.equal(stateOf(home), before, 'no setup is recorded');
  const empty = freshHome();
  const r = runJobs(empty, []);
  assert.equal(r.code, 0);
  assert.ok(r.json.usage, 'the general usage');
  assert.deepEqual(tree(empty), {}, 'the bare call makes no file');
});

test('a -h that is the value of a free-text flag is an argument, not a request for help', () => {
  const home = freshHome();
  const r = runJobs(home, ['money', '--words', '-h']);
  assert.equal(r.code, 0);
  assert.equal(r.json.usage, undefined, 'money runs; the value is not help');
  assert.ok(r.json.money, 'the money answer is printed');
  assert.equal(runJobs(freshHome(), ['work', '--commit', '-h']).json.work !== undefined, true, 'a -h after a flag that is not free text is help');
});
