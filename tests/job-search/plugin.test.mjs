import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, SKILL, runJobs, tmpHome } from './helpers/env.mjs';

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const json = (...p) => JSON.parse(read(...p));
const walk = (d, skip = new Set(['.git', 'node_modules'])) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (skip.has(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name), skip) : [path.join(d, e.name)]));

test('the manifests: marketplace eververb with one plugin everjobs at ./, and a plugin with no version, hooks, agents or servers', () => {
  const m = json('.claude-plugin', 'marketplace.json');
  assert.equal(m.name, 'eververb');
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

test('the skill is skills/start with name: start, and it is the only skill; no hooks, no agents, no tag workflow', () => {
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'skills')), ['start']);
  assert.match(read('skills', 'start', 'SKILL.md'), /^---\nname: start\n/);
  for (const d of ['hooks', 'agents', '.mcp.json']) assert.equal(fs.existsSync(path.join(ROOT, d)), false, d);
  assert.equal(fs.existsSync(path.join(ROOT, '.github', 'workflows', 'tag.yml')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'skills', 'writing')), false);
});

test('no path of the old skill folder is left, except in oldcopy.mjs and its tests', () => {
  const allowed = new Set(['oldcopy.mjs', 'oldcopy.test.mjs', 'plugin.test.mjs']);
  const bad = [];
  for (const f of walk(ROOT).filter((x) => /\.(mjs|md|json|yml|sh)$/.test(x) && !allowed.has(path.basename(x)))) {
    const t = fs.readFileSync(f, 'utf8');
    if (/skills\/job-search|'skills', 'job-search'|"skills", "job-search"|(^|[\s`])\/job-search\b/m.test(t.replace(/\.tenjin-skills\/job-search/g, ''))) bad.push(path.relative(ROOT, f));
  }
  assert.deepEqual(bad, []);
  assert.match(read('skills', 'start', 'scripts', 'lib', 'watcher.mjs'), /run \/everjobs:start again to re-arm/);
});

test('what everjobs has: no move code and no plugin install, but oldcopy, old-copy tried and the orphaned stop', () => {
  const lib = path.join(ROOT, 'skills', 'start', 'scripts');
  assert.equal(fs.existsSync(path.join(lib, 'lib', 'move.mjs')), false);
  assert.equal(fs.existsSync(path.join(lib, 'lib', 'oldcopy.mjs')), true);
  const code = walk(lib).filter((f) => /\.mjs$/.test(f) && !/oldcopy\.mjs$/.test(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const text = [read('skills', 'start', 'SKILL.md'), ...fs.readdirSync(path.join(ROOT, 'skills', 'start', 'references')).map((f) => read('skills', 'start', 'references', f))].join('\n');
  for (const absent of [/move_due/, /J move tried/, /J ask move/, /claude plugin install/, /scopeOf/]) { assert.doesNotMatch(code, absent); assert.doesNotMatch(text, absent); }
  assert.match(code, /old-copy/);
  const h = tmpHome();
  for (const args of [['tenjin'], ['start', 'status'], ['work']]) assert.doesNotMatch(runJobs(h, args).stdout, /"move"|move_due|plugin install/, args.join(' '));
});

test('UPKEEP_NEXT says "updated" only on an update: not on a fresh state, yes on a changed stamp or an old state with no stamp', () => {
  const h = tmpHome();
  const dir = path.join(h, '.tenjin-skills', 'job-search');
  const store = null; void store;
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
  assert.match(fresh.next, /no question to the person and no wait/);
  assert.match(seed({ schemaVersion: 1, upkeepStamp: 'older', notesSeen: 5 }).next, SENTENCE, 'a changed stamp');
  assert.match(seed({ schemaVersion: 1, notesSeen: 3 }).next, SENTENCE, 'no stamp and notes unseen');
  assert.doesNotMatch(seed({ schemaVersion: 1, notesSeen: 5 }).next, SENTENCE, 'no stamp and every note seen');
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
  const watcher = await import('../../skills/start/scripts/lib/watcher.mjs');
  const h = tmpHome();
  const lease = await import('../../skills/start/scripts/lib/lease.mjs');
  const now = Date.parse('2026-12-11T10:00:00Z');
  await lease.claimLease({ holder: 'w', now });
  const plugin = fs.mkdtempSync(path.join(os.tmpdir(), 'orphan-'));
  const skillDir = path.join(plugin, 'skills', 'start');
  fs.mkdirSync(skillDir, { recursive: true });
  assert.equal(watcher.orphaned(skillDir), false);
  const live = await watcher.tick({ holder: 'w', now: now + 1000, seen: { sig: null }, skillDir });
  assert.notEqual(live.stop, true, 'a live plugin folder does not stop it');
  fs.writeFileSync(path.join(plugin, '.orphaned_at'), String(now));
  assert.equal(watcher.orphaned(skillDir), true);
  const stopped = await watcher.tick({ holder: 'w', now: now + 2000, seen: { sig: null }, skillDir });
  assert.deepEqual(stopped, { lines: [watcher.ORPHANED_LINE], stop: true });
  assert.match(watcher.ORPHANED_LINE, /^restart: .*new Claude Code session.*start J watch again/);
  // the lease-lost line names the plugin's command
  const lost = await watcher.tick({ holder: 'other', now: now + 3000, seen: { sig: null }, skillDir: path.join(plugin, 'none') });
  assert.deepEqual(lost, { lines: ['lease lost: run /everjobs:start again to re-arm'], stop: true });
  void SKILL; void h;
});
