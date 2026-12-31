import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, tmpHome } from './helpers/env.mjs';
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const json = (...p) => JSON.parse(read(...p));

test('the manifests: marketplace everjobs-dev with one plugin everjobs at ./, and a plugin with no version, settings hooks, agents or servers', () => {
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

test('the skill is skills/everjobs-start with name: everjobs-start, and it is the only skill; one hooks module that only draws, no agents', () => {
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'skills')), ['everjobs-start']);
  assert.match(read('skills', 'everjobs-start', 'SKILL.md'), /^---\nname: everjobs-start\n/);
  for (const d of ['agents', '.mcp.json']) assert.equal(fs.existsSync(path.join(ROOT, d)), false, d);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'hooks')).sort(), ['hooks.json', 'register.js', 'state.d.ts']);
  assert.deepEqual(json('hooks', 'hooks.json'), { modules: ['./register.js'] });
});

test('a release holds only what the plugin needs, and the skill runs from it', () => {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' };
  const commit = execFileSync('sh', ['scripts/release.sh', 'HEAD'], { cwd: ROOT, encoding: 'utf8', env }).trim();
  assert.deepEqual(git('ls-tree', '-r', '--name-only', commit).trim().split('\n').filter((f) => !f.startsWith('skills/')), ['.claude-plugin/plugin.json', 'LICENSE', 'hooks/hooks.json', 'hooks/register.js', 'hooks/state.d.ts', 'package.json']);
  assert.equal(git('rev-parse', `${commit}:skills`), git('rev-parse', 'HEAD:skills'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  execFileSync('tar', ['-x', '-C', dir], { input: execFileSync('git', ['archive', commit], { cwd: ROOT, maxBuffer: 1 << 26 }) });
  const home = tmpHome();
  const out = execFileSync(process.execPath, [path.join(dir, 'skills', 'everjobs-start', 'scripts', 'jobs.mjs'), 'start', 'status'], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.ok(JSON.parse(out));
  fs.rmSync(dir, { recursive: true });
});
