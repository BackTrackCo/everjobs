import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const oc = await import('../../skills/everjobs-start/scripts/lib/oldcopy.mjs');
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const ENTRY = { source: 'BackTrackCo/tenjin-skills', ref: 'A1igator/job-search-v0' };
const lockOf = (skills) => JSON.stringify({ version: 3, skills });
const globalLock = (h) => path.join(h, '.agents', '.skill-lock.json');
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const reset = () => { fs.rmSync(path.join(home, '.agents'), { recursive: true, force: true }); fs.rmSync(path.join(home, '.claude', 'skills'), { recursive: true, force: true }); fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true }); };
const todoOf = (r) => ((r.json || {}).upkeep || {}).todo || [];
const oldCopy = (r) => todoOf(r).find((t) => t.id === 'old_copy');
const args = (h) => ({ home: h, configDir: path.join(h, '.claude'), xdg: undefined });

test('the removal commands: global and project, shell-quoted, with no agent flag and never the writing skill', () => {
  assert.equal(oc.removalCommand('global'), 'npx skills remove job-search -g -y');
  assert.equal(oc.removalCommand('project', '/work/app'), "cd '/work/app' && npx skills remove job-search -y");
  assert.equal(oc.removalCommand('project', "/work/it's a app"), "cd '/work/it'\\''s a app' && npx skills remove job-search -y");
  for (const c of [oc.removalCommand('global'), oc.removalCommand('project', '/x')]) { assert.doesNotMatch(c, / -a /); assert.doesNotMatch(c, /writing/); }
});

test('the lock reader: global lock, leftover folder, project lock; other sources and a writing entry are never found', () => {
  const h = tmp('oc-home-');
  const a = args(h);
  assert.deepEqual(oc.findOldCopies({ ...a, cwd: tmp('oc-cwd-') }), []);
  put(globalLock(h), lockOf({ 'job-search': ENTRY, writing: ENTRY }));
  const g = oc.findOldCopies({ ...a, cwd: tmp('oc-cwd-') });
  assert.equal(g.length, 1);
  assert.deepEqual([g[0].scope, g[0].via, g[0].command, g[0].writable], ['global', 'lock', 'npx skills remove job-search -g -y', true]);
  put(globalLock(h), lockOf({ 'job-search': { source: 'BackTrackCo/tenjin-skills', ref: 'main' }, writing: ENTRY }));
  assert.deepEqual(oc.findOldCopies({ ...a, cwd: tmp('oc-cwd-') }), [], 'another ref, and a writing entry, are not found');
  // a leftover folder that holds the branch's marker file, with no lock entry
  fs.rmSync(globalLock(h));
  put(path.join(h, '.claude', 'skills', 'job-search', 'scripts', 'lib', 'move.mjs'), '');
  assert.equal(oc.findOldCopies({ ...a, cwd: tmp('oc-cwd-') })[0].via, 'folder');
  fs.rmSync(path.join(h, '.claude', 'skills'), { recursive: true });
  put(path.join(h, '.claude', 'skills', 'job-search', 'SKILL.md'), 'x');
  assert.deepEqual(oc.findOldCopies({ ...a, cwd: tmp('oc-cwd-') }), [], 'a job-search folder with no marker is another copy');
  // a project root, from the current folder and from move.json; the home folder is never a project
  const root = tmp('oc-root-');
  put(oc.projectLockPath(root), lockOf({ 'job-search': ENTRY }));
  const p = oc.findOldCopies({ ...a, cwd: root });
  assert.deepEqual([p[0].scope, p[0].root, p[0].command], ['project', root, `cd '${root}' && npx skills remove job-search -y`]);
  assert.equal(oc.findOldCopies({ ...a, cwd: tmp('oc-cwd-'), moveRoot: root })[0].root, root);
  put(oc.projectLockPath(h), lockOf({ 'job-search': ENTRY }));
  assert.deepEqual(oc.findOldCopies({ ...a, cwd: h }), [], 'the home folder is not a project');
});

test('a yes prints the removal commands and starts the hour; the agent is told to say "removed" only after an exit 0, and a blocked command leaves the copy and its question for later', () => {
  reset();
  put(globalLock(home), lockOf({ 'job-search': ENTRY, writing: ENTRY }));
  const r = runJobs(home, ['old-copy', 'answer', 'yes']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.commands, ['npx skills remove job-search -g -y']);
  assert.ok(fs.existsSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'old-copy.json')), 'the try is recorded before the removal runs');
  // a blocked removal: the copy is still there, no question for an hour, then it comes back
  for (const sub of [['start', 'status'], ['tenjin']]) assert.equal(oldCopy(runJobs(home, sub)), undefined, `${sub.join(' ')} within the hour`);
  const f = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'old-copy.json');
  fs.writeFileSync(f, JSON.stringify({ triedAt: new Date(Date.now() - 2 * 3600000).toISOString() }));
  assert.ok(oldCopy(runJobs(home, ['start', 'status'])), 'asked again after the hour');
  // a project copy gets its own quoted command
  const root = tmp('oc-proj-');
  put(oc.projectLockPath(root), lockOf({ 'job-search': ENTRY }));
  fs.rmSync(f);
  assert.ok(runJobs(home, ['old-copy', 'answer', 'yes'], { cwd: root }).json.commands.includes(`cd '${root}' && npx skills remove job-search -y`));
});
