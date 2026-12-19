import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, runJobs, tmpHome } from './helpers/env.mjs';
import { NOTES } from '../../skills/everjobs-start/scripts/lib/notes.mjs';

const LATEST = Math.max(...NOTES.map((n) => n.id));

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const json = (...p) => JSON.parse(read(...p));
const walk = (d, skip = new Set(['.git', 'node_modules'])) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (skip.has(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name), skip) : [path.join(d, e.name)]));

test('the manifests: marketplace everjobs-dev with one plugin everjobs at ./, and a plugin with no version, hooks, agents or servers', () => {
  const m = json('.claude-plugin', 'marketplace.json');
  assert.equal(m.name, 'everjobs-dev');
  assert.match(m.metadata.description, /public catalog is BackTrackCo\/eververb/);
  assert.ok(m.owner && m.owner.name);
  assert.equal(m.plugins.length, 1);
  assert.equal(m.plugins[0].name, 'everjobs');
  assert.equal(m.plugins[0].source, './');
  const p = json('.claude-plugin', 'plugin.json');
  assert.equal(p.name, 'everjobs');
  assert.equal(p.license, 'MIT');
  assert.ok(p.description);
  for (const k of ['version', 'hooks', 'agents', 'mcpServers']) assert.equal(p[k], undefined, k);
  assert.equal(json('package.json').name, 'everjobs');
  assert.match(read('LICENSE'), /^MIT License\n\nCopyright \(c\) 2026 BackTrack PBC\n/);
});

test('the skill is skills/everjobs-start with name: everjobs-start, and it is the only skill; no hooks, no agents, no tag workflow', () => {
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'skills')), ['everjobs-start']);
  assert.match(read('skills', 'everjobs-start', 'SKILL.md'), /^---\nname: everjobs-start\n/);
  for (const d of ['hooks', 'agents', '.mcp.json']) assert.equal(fs.existsSync(path.join(ROOT, d)), false, d);
  assert.equal(fs.existsSync(path.join(ROOT, '.github', 'workflows', 'tag.yml')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'skills', 'writing')), false);
});

test('a release holds only what the plugin needs, and the skill runs from it', () => {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' };
  const commit = execFileSync('sh', ['scripts/release.sh', 'HEAD'], { cwd: ROOT, encoding: 'utf8', env }).trim();
  assert.deepEqual(git('ls-tree', '-r', '--name-only', commit).trim().split('\n').filter((f) => !f.startsWith('skills/')), ['.claude-plugin/plugin.json', 'LICENSE', 'package.json']);
  assert.equal(git('rev-parse', `${commit}:skills`), git('rev-parse', 'HEAD:skills'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  execFileSync('tar', ['-x', '-C', dir], { input: execFileSync('git', ['archive', commit], { cwd: ROOT, maxBuffer: 1 << 26 }) });
  const home = tmpHome();
  const out = execFileSync(process.execPath, [path.join(dir, 'skills', 'everjobs-start', 'scripts', 'jobs.mjs'), 'start', 'status'], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.ok(JSON.parse(out));
  fs.rmSync(dir, { recursive: true });
});

test('no path of the old skill folder is left, except in oldcopy.mjs and its tests', () => {
  const allowed = new Set(['oldcopy.mjs', 'oldcopy.test.mjs', 'plugin.test.mjs']);
  const bad = [];
  for (const f of walk(ROOT).filter((x) => /\.(mjs|md|json|yml|sh)$/.test(x) && !allowed.has(path.basename(x)))) {
    const t = fs.readFileSync(f, 'utf8');
    if (/skills\/job-search|'skills', 'job-search'|"skills", "job-search"|(^|[\s`])\/job-search\b/m.test(t.replace(/\.tenjin-skills\/job-search/g, ''))) bad.push(path.relative(ROOT, f));
  }
  assert.deepEqual(bad, []);
  assert.match(read('skills', 'everjobs-start', 'scripts', 'lib', 'watcher.mjs'), /run \/everjobs-start again to re-arm/);
});

test('what everjobs has: no move code and no plugin install, but oldcopy, old-copy answer and the orphaned stop', () => {
  const lib = path.join(ROOT, 'skills', 'everjobs-start', 'scripts');
  assert.equal(fs.existsSync(path.join(lib, 'lib', 'move.mjs')), false);
  assert.equal(fs.existsSync(path.join(lib, 'lib', 'oldcopy.mjs')), true);
  const code = walk(lib).filter((f) => /\.mjs$/.test(f) && !/oldcopy\.mjs$/.test(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const text = [read('skills', 'everjobs-start', 'SKILL.md'), ...fs.readdirSync(path.join(ROOT, 'skills', 'everjobs-start', 'references')).map((f) => read('skills', 'everjobs-start', 'references', f))].join('\n');
  for (const absent of [/move_due/, /J move tried/, /J ask move/, /claude plugin install/, /scopeOf/]) { assert.doesNotMatch(code, absent); assert.doesNotMatch(text, absent); }
  assert.match(code, /old-copy/);
  const h = tmpHome();
  for (const args of [['tenjin'], ['start', 'status'], ['work']]) assert.doesNotMatch(runJobs(h, args).stdout, /"move"|move_due|plugin install/, args.join(' '));
});

test('the upkeep next text says "updated" only on an update: not on a fresh state, yes on a changed stamp or an old state with no stamp', () => {
  const h = tmpHome();
  const dir = path.join(h, '.tenjin-skills', 'job-search');
  const seed = (state) => {
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify({ resumeText: 'Ana Rivera\nProduct manager' }));
    if (state) fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state));
    return runJobs(h, ['start', 'status']).json.upkeep;
  };
  const SENTENCE = /their setup was updated for the new version/;
  const fresh = seed(null);
  assert.ok(fresh.todo.find((t) => t.id === 'name'));
  assert.doesNotMatch(fresh.next, SENTENCE);
  assert.match(seed({ schemaVersion: 1, upkeepStamp: 'older', notesSeen: LATEST }).next, SENTENCE, 'a changed stamp');
  assert.match(seed({ schemaVersion: 1, notesSeen: 3 }).next, SENTENCE, 'no stamp and notes unseen');
  assert.doesNotMatch(seed({ schemaVersion: 1, notesSeen: LATEST }).next, SENTENCE, 'no stamp and every note seen');
});

test('note 5 says where Job Search lives, once, with no command, and a new state has seen it', () => {
  const h = tmpHome();
  const dir = path.join(h, '.tenjin-skills', 'job-search');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ schemaVersion: 1, notesSeen: 4, upkeepStamp: 'x' }));
  const first = runJobs(h, ['start', 'status']).json;
  assert.match(first.upkeep.notes, /BackTrackCo\/everjobs, as a Claude Code plugin/);
  assert.doesNotMatch(first.upkeep.notes, /claude plugin|npx|`/);
  assert.equal(runJobs(h, ['notes', 'seen']).code, 0);
  assert.equal((runJobs(h, ['start', 'status']).json.upkeep || {}).notes, undefined);
  const fresh = tmpHome();
  assert.equal((runJobs(fresh, ['start', 'status']).json.upkeep || {}).notes, undefined);
});

test('the watcher stops with its restart line when its plugin folder holds .orphaned_at', async () => {
  const watcher = await import('../../skills/everjobs-start/scripts/lib/watcher.mjs');
  tmpHome();
  const lease = await import('../../skills/everjobs-start/scripts/lib/lease.mjs');
  const now = Date.parse('2026-12-11T10:00:00Z');
  await lease.claimLease({ holder: 'w', now });
  const plugin = fs.mkdtempSync(path.join(os.tmpdir(), 'orphan-'));
  const skillDir = path.join(plugin, 'skills', 'everjobs-start');
  fs.mkdirSync(skillDir, { recursive: true });
  assert.equal(watcher.orphaned(skillDir), false);
  const live = await watcher.tick({ holder: 'w', now: now + 1000, seen: { sig: null }, skillDir });
  assert.notEqual(live.stop, true, 'a live plugin folder does not stop it');
  fs.writeFileSync(path.join(plugin, '.orphaned_at'), String(now));
  fs.mkdirSync(path.join(os.homedir(), '.claude', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {} })); // nothing is installed: removed
  assert.equal(watcher.orphaned(skillDir), true);
  const stopped = await watcher.tick({ holder: 'w', now: now + 2000, seen: { sig: null }, skillDir });
  assert.deepEqual(stopped, { lines: [watcher.ORPHANED_LINE], stop: true });
  // the lease-lost line names the plugin's command
  const lost = await watcher.tick({ holder: 'other', now: now + 3000, seen: { sig: null }, skillDir: path.join(plugin, 'none') });
  assert.deepEqual(lost, { lines: ['lease lost: run /everjobs-start again to re-arm'], stop: true });
});

test('writing rules: remove and replace one saved rule by its words; a rule that is not there changes nothing and exits 2; --default still works', () => {
  const h = tmpHome();
  const J = (...a) => runJobs(h, ['writing', 'rules', ...a]);
  const file = path.join(h, '.tenjin-skills', 'writing', 'rules.md');
  const text = () => fs.readFileSync(file, 'utf8');
  assert.equal(J('add', '--words', 'make cover letters shorter').json.added, true);
  assert.equal(J('add', '--words', 'never use the word passionate').json.added, true);
  // replace puts the new rule in the old one's place
  const rep = J('add', '--words', 'make cover letters longer', '--replace', 'make cover letters shorter');
  assert.equal(rep.code, 0);
  assert.equal(text(), '- make cover letters longer\n- never use the word passionate\n');
  // an old rule that is not there: exit 2, nothing changed
  const before = text();
  const miss = J('add', '--words', 'x', '--replace', 'not a rule');
  assert.equal(miss.code, 2);
  assert.equal(text(), before);
  // remove by words, with spacing ignored
  assert.equal(J('remove', '--words', 'never  use the word passionate').code, 0);
  assert.equal(text(), '- make cover letters longer\n');
  const gone = J('remove', '--words', 'never use the word passionate');
  assert.equal(gone.code, 2);
  assert.match(gone.json.error, /nothing was changed/);
  assert.equal(text(), '- make cover letters longer\n');
  assert.equal(J('remove', '--words', '').code, 2);
  // a default is still removed by its id
  assert.equal(J('remove', '--default', 'nope').code, 2);
  const id = J().json.defaults[0].id;
  assert.equal(J('remove', '--default', id).json.removed, id);
});
