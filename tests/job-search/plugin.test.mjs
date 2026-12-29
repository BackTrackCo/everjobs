import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const json = (...p) => JSON.parse(read(...p));

test('the manifests: marketplace everjobs-dev with one plugin everjobs at ./, and a plugin with no version, hooks, agents or servers', () => {
  const m = json('.claude-plugin', 'marketplace.json');
  assert.equal(m.name, 'everjobs-dev');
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

test('the skill is skills/everjobs-start with name: everjobs-start, and it is the only skill; no hooks, no agents', () => {
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'skills')), ['everjobs-start']);
  assert.match(read('skills', 'everjobs-start', 'SKILL.md'), /^---\nname: everjobs-start\n/);
  for (const d of ['hooks', 'agents', '.mcp.json']) assert.equal(fs.existsSync(path.join(ROOT, d)), false, d);
});

test('a release holds only what the plugin needs, and the skill runs from it', () => {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' };
  const commit = execFileSync('sh', ['scripts/release.sh', 'HEAD'], { cwd: ROOT, encoding: 'utf8', env }).trim();
  assert.deepEqual(git('ls-tree', '-r', '--name-only', commit).trim().split('\n').filter((f) => !f.startsWith('skills/')), ['.claude-plugin/plugin.json', 'LICENSE', 'package.json']);
  assert.equal(git('rev-parse', `${commit}:skills`), git('rev-parse', 'HEAD:skills'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  execFileSync('tar', ['-x', '-C', dir], { input: execFileSync('git', ['archive', commit], { cwd: ROOT, maxBuffer: 1 << 26 }) });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'release-home-'));
  const out = execFileSync(process.execPath, [path.join(dir, 'skills', 'everjobs-start', 'scripts', 'jobs.mjs'), 'status'], { cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home, TENJIN_SKILLS_DIR: path.join(home, 'skills') } });
  assert.equal(JSON.parse(out).ok, true);
  for (const d of [dir, home]) fs.rmSync(d, { recursive: true });
});

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
// Written in parts, so that this file does not match itself.
const PRIVATE = new RegExp([['tenjin', 'notes'].join('-'), ['tenjin', 'workspace'].join('-'), ['BackTrackCo', 'tenjin(?![-\\w])'].join('/'), 'tenjin#\\d', ['tenjin', 'agent#\\d'].join('-')].join('|'));

test('the skill ships no private repo or issue link, no home path and no em dash', () => {
  for (const f of walk(path.join(ROOT, 'skills', 'everjobs-start')).filter((x) => /\.(md|json|m?js)$/.test(x))) {
    const t = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(t, PRIVATE, f);
    assert.doesNotMatch(t, /\/Users\/|\/home\/[a-z]/, f);
    assert.doesNotMatch(t, /\u2014/, f);
  }
});
