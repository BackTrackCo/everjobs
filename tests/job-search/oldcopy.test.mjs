import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const oc = await import('../../skills/everjobs-start/scripts/lib/oldcopy.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');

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

test('a lock entry is the branch\'s only for tenjin-skills at the branch ref, in any case', () => {
  assert.equal(oc.isBranchEntry({ source: 'backtrackco/TENJIN-skills', ref: 'A1igator/job-search-v0' }), true);
  assert.equal(oc.isBranchEntry({ source: 'BackTrackCo/tenjin-skills', ref: 'main' }), false);
  assert.equal(oc.isBranchEntry({ source: 'someone/else', ref: 'A1igator/job-search-v0' }), false);
  assert.equal(oc.isBranchEntry(undefined), false);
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

test('a lock that cannot be saved is not due: a read-only file, and a read-only folder', () => {
  const h = tmp('oc-home-');
  const lock = globalLock(h);
  put(lock, lockOf({ 'job-search': ENTRY }));
  assert.equal(oc.lockWritable(lock), true);
  fs.chmodSync(lock, 0o444);
  assert.equal(oc.lockWritable(lock), false);
  assert.equal(oc.findOldCopies({ ...args(h), cwd: tmp('oc-cwd-') })[0].writable, false);
  fs.chmodSync(lock, 0o644);
  fs.chmodSync(path.dirname(lock), 0o555);
  assert.equal(oc.lockWritable(lock), false);
  fs.chmodSync(path.dirname(lock), 0o755);
});

test('the cooldown starts only with a real try, and listing writes nothing', () => {
  const h = tmp('oc-home-'); const sd = tmp('oc-state-'); const cwd = tmp('oc-cwd-');
  put(globalLock(h), lockOf({ 'job-search': ENTRY }));
  const now = Date.parse('2026-12-11T10:00:00Z');
  const due = (at) => oc.oldCopiesDue({ stateDir: sd, ...args(h), cwd, now: at });
  assert.equal(due(now).length, 1);
  assert.equal(due(now).length, 1, 'listing it again is the same');
  assert.deepEqual(fs.readdirSync(sd), [], 'listing wrote nothing');
  oc.markTried(sd, now);
  assert.equal(due(now + 59 * 60000).length, 0);
  assert.equal(due(now + 61 * 60000).length, 1);
  // a try that the branch copy recorded in move.json counts too, and names the project root
  fs.rmSync(path.join(sd, 'old-copy.json'));
  fs.writeFileSync(path.join(sd, 'move.json'), JSON.stringify({ triedAt: new Date(now).toISOString(), scope: 'project', root: '/somewhere' }));
  assert.equal(due(now + 60000).length, 0);
  assert.equal(oc.moveRoot(sd), '/somewhere');
});

test('J start status and J tenjin list the old copy in an attended turn, with words that ask first and hold no command', () => {
  reset();
  put(globalLock(home), lockOf({ 'job-search': ENTRY, writing: ENTRY }));
  for (const sub of [['start', 'status'], ['tenjin']]) {
    const r = runJobs(home, sub);
    assert.equal(r.code, 0, r.stderr);
    const item = oldCopy(r);
    assert.ok(item, sub.join(' '));
    assert.match(item.do, /only in a turn that the person's own message started/);
    assert.match(item.do, /J ask old-copy/);
    assert.match(item.do, /J old-copy answer yes or J old-copy answer no/);
    assert.doesNotMatch(item.do, /npx skills remove/, 'the command is printed only after a yes');
    assert.doesNotMatch(item.do, /writing/);
    assert.match(r.json.upkeep.next, /own words name a condition or a question/);
    assert.doesNotMatch(r.json.upkeep.next, /was updated for the new version/);
  }
  assert.equal(fs.existsSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'old-copy.json')), false, 'listing wrote no time');
  assert.notEqual(runJobs(home, ['old-copy']).code, 0);
  assert.notEqual(runJobs(home, ['old-copy', 'tried']).code, 0, 'the old record command is gone');
});

test('J ask old-copy is one yes-or-not-now question with no command', () => {
  reset();
  const r = runJobs(home, ['ask', 'old-copy']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.questions.length, 1);
  assert.deepEqual(r.json.questions[0].options.map((o) => o.label), ['Yes, remove the old copy', 'Not now']);
  assert.match(r.json.questions[0].question, /May I remove the old copy\?/);
  assert.doesNotMatch(r.stdout, /npx|skills remove/);
  assert.equal(runJobs(home, ['ask', 'old-copy', '--unattended']).code, 4);
});

test('a yes prints the removal commands and starts the hour; the agent is told to say "removed" only after an exit 0, and a blocked command leaves the copy and its question for later', () => {
  reset();
  put(globalLock(home), lockOf({ 'job-search': ENTRY, writing: ENTRY }));
  const r = runJobs(home, ['old-copy', 'answer', 'yes']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.commands, ['npx skills remove job-search -g -y']);
  assert.match(r.json.next, /one per Bash call, with no other command added/);
  assert.match(r.json.next, /When it ran and exited 0, say one line: the old Job Search copy is removed/);
  assert.match(r.json.next, /If it was blocked, refused or failed, say one line: the old copy of Job Search is still installed and I will ask again later/);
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

test('a no is recorded: no command is printed, and the question stays away for 7 days', () => {
  reset();
  put(globalLock(home), lockOf({ 'job-search': ENTRY }));
  const r = runJobs(home, ['old-copy', 'answer', 'no']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.commands, undefined);
  assert.doesNotMatch(r.stdout, /npx|skills remove/);
  assert.match(r.json.next, /comes back in 7 days/);
  const sd = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
  assert.ok(fs.existsSync(path.join(sd, 'old-copy-declined.json')));
  const day = 86400000;
  fs.writeFileSync(path.join(sd, 'old-copy.json'), JSON.stringify({ triedAt: new Date(Date.now() - 2 * day).toISOString() }));
  fs.writeFileSync(path.join(sd, 'old-copy-declined.json'), JSON.stringify({ declinedAt: new Date(Date.now() - 6 * day).toISOString() }));
  assert.equal(oldCopy(runJobs(home, ['start', 'status'])), undefined, 'day 6');
  fs.writeFileSync(path.join(sd, 'old-copy-declined.json'), JSON.stringify({ declinedAt: new Date(Date.now() - 8 * day).toISOString() }));
  assert.ok(oldCopy(runJobs(home, ['start', 'status'])), 'day 8');
  // a later yes clears the decline
  runJobs(home, ['old-copy', 'answer', 'yes']);
  assert.equal(fs.existsSync(path.join(sd, 'old-copy-declined.json')), false);
  assert.notEqual(runJobs(home, ['old-copy', 'answer', 'maybe']).code, 0);
});

test('no old copy is listed under --unattended, from a subagent, for another source, for a read-only lock, or when nothing is left', () => {
  reset();
  put(globalLock(home), lockOf({ 'job-search': ENTRY }));
  assert.equal(oldCopy(runJobs(home, ['start', 'status', '--unattended'])), undefined);
  assert.equal(oldCopy(runJobs(home, ['tenjin', '--unattended'])), undefined);
  assert.notEqual(runJobs(home, ['old-copy', 'answer', 'yes', '--unattended']).code, 0, 'a record from a woken turn is refused');
  assert.equal(fs.existsSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'old-copy.json')), false);
  process.env.JOB_SEARCH_FROM_BOARD = '1';
  try { assert.notEqual(runJobs(home, ['old-copy', 'answer', 'yes']).code, 0, 'a record from a subagent command is refused'); } finally { delete process.env.JOB_SEARCH_FROM_BOARD; }
  put(globalLock(home), lockOf({ 'job-search': { source: 'someone/else', ref: 'main' } }));
  assert.equal(oldCopy(runJobs(home, ['start', 'status'])), undefined);
  put(globalLock(home), lockOf({ 'job-search': ENTRY }));
  fs.chmodSync(globalLock(home), 0o444);
  assert.equal(oldCopy(runJobs(home, ['start', 'status'])), undefined, 'a read-only lock');
  fs.chmodSync(globalLock(home), 0o644);
  fs.rmSync(globalLock(home));
  assert.equal(oldCopy(runJobs(home, ['start', 'status'])), undefined, 'nothing old is left');
});

test('a project old copy is found from the current folder, and the item never holds the update stamp nor reaches the watcher\'s check', async () => {
  reset();
  const root = tmp('oc-proj-');
  put(oc.projectLockPath(root), lockOf({ 'job-search': ENTRY }));
  const r = runJobs(home, ['start', 'status'], { cwd: root });
  assert.ok(oldCopy(r), 'the project copy is listed');
  const st = store.loadState();
  assert.ok(st.upkeepStamp, 'the stamp is saved while the old copy is still listed');
  const upkeep = await import('../../skills/everjobs-start/scripts/lib/upkeep.mjs');
  const cwd = process.cwd();
  process.chdir(root);
  try {
    assert.equal(upkeep.upkeep(), null, 'the watcher\'s check lists no old copy');
    assert.equal(upkeep.upkeep({ attended: true }).todo[0].id, 'old_copy');
  } finally { process.chdir(cwd); }
});

test('the rest after a yes whose command did not finish is 1 hour, then 1 day, then 7 days; a try of the move counts too', () => {
  const h = tmp('oc-home-'); const sd = tmp('oc-state-'); const cwd = tmp('oc-cwd-');
  put(globalLock(h), lockOf({ 'job-search': ENTRY }));
  const t0 = Date.parse('2026-12-11T10:00:00Z');
  const MIN = 60000; const HR = 60 * MIN; const DAYS = 24 * HR;
  const due = (at) => oc.oldCopiesDue({ stateDir: sd, ...args(h), cwd, now: at }).length;
  assert.deepEqual([1, 2, 3, 9].map(oc.restMs), [HR, DAYS, 7 * DAYS, 7 * DAYS]);
  oc.markTried(sd, t0); // the first try
  assert.deepEqual([due(t0 + 59 * MIN), due(t0 + 61 * MIN)], [0, 1]);
  oc.markTried(sd, t0 + 2 * HR); // the second try
  assert.deepEqual([due(t0 + 2 * HR + 23 * HR), due(t0 + 2 * HR + 25 * HR)], [0, 1]);
  oc.markTried(sd, t0 + 3 * DAYS); // the third try
  assert.deepEqual([due(t0 + 3 * DAYS + 6 * DAYS), due(t0 + 3 * DAYS + 8 * DAYS)], [0, 1]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(sd, 'old-copy.json'), 'utf8')).tries, 3);
  // the branch's try (move.json, with its own count) rests the same way
  fs.rmSync(path.join(sd, 'old-copy.json'));
  fs.writeFileSync(path.join(sd, 'move.json'), JSON.stringify({ triedAt: new Date(t0).toISOString(), tries: 2 }));
  assert.deepEqual([due(t0 + 23 * HR), due(t0 + 25 * HR)], [0, 1]);
});

test('a no on the old copy is not a try: it writes no old-copy.json, and has its own 7 days', () => {
  reset();
  put(globalLock(home), lockOf({ 'job-search': ENTRY }));
  const sd = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
  assert.equal(runJobs(home, ['old-copy', 'answer', 'no']).code, 0);
  assert.equal(fs.existsSync(path.join(sd, 'old-copy.json')), false, 'a no is not a try');
  assert.ok(fs.existsSync(path.join(sd, 'old-copy-declined.json')));
  assert.equal(oldCopy(runJobs(home, ['start', 'status'])), undefined);
  assert.equal(runJobs(home, ['old-copy', 'answer', 'yes']).code, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(sd, 'old-copy.json'), 'utf8')).tries, 1, 'a yes is the first try');
});
