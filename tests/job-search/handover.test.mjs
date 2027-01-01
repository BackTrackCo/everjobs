import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OFFLINE, SKILL, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const config = path.join(home, '.claude');
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const lease = await import(`${S}lease.mjs`);
const watcher = await import(`${S}watcher.mjs`);
const ho = await import(`${S}handover.mjs`);
const batch = await import(`${S}batch.mjs`);
const cache = path.join(config, 'plugins', 'cache', 'eververb', 'everjobs');
const plugin = (version) => {
  const root = path.join(cache, version);
  fs.mkdirSync(path.join(root, 'skills', 'everjobs-start', 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'skills', 'everjobs-start', 'scripts', 'jobs.mjs'), '// a plugin copy\n');
  return root;
};
const skillOf = (root) => path.join(root, 'skills', 'everjobs-start');
const install = (...roots) => fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'everjobs@eververb': roots.map((r) => ({ scope: 'user', installPath: r, version: path.basename(r) })) } }));
const reset = () => { fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'run'), { recursive: true, force: true }); store.updateState((s) => { Object.assign(s, store.emptyState()); delete s.release; }); };
const NOW = Date.parse('2026-12-11T10:00:00Z');
const tickAt = async (skillDir, extra = {}) => {
  await lease.claimLease({ holder: 'w' });
  return watcher.tick({ holder: 'w', now: NOW + 1000, seen: { sig: null }, skillDir: skillOf(skillDir), configDir: config, ...extra });
};

test('handover: current, replaced and removed are told apart by files alone', () => {
  const a = plugin('1.0.0');
  const b = plugin('1.1.0');
  install(b);
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config }).state, 'current');
  fs.writeFileSync(path.join(a, '.orphaned_at'), String(NOW));
  const r = ho.handover({ skillDir: skillOf(a), configDir: config });
  assert.equal(r.state, 'replaced');
  assert.equal(r.target.script, fs.realpathSync(path.join(skillOf(b), 'scripts', 'jobs.mjs')));
  // a target that is itself marked, or has no code, is not a target
  fs.writeFileSync(path.join(b, '.orphaned_at'), String(NOW));
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config }).state, 'removed');
  fs.rmSync(path.join(b, '.orphaned_at'));
  install(path.join(cache, 'missing'));
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config }).state, 'removed');
  fs.rmSync(path.join(config, 'plugins', 'installed_plugins.json'));
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config }).state, 'removed', 'no installed_plugins.json: nothing is installed to take over');
  install(b);
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config }).state, 'replaced');
});

test('an open batch keeps the old watcher running, and it hands over when the batch closes', async () => {
  reset();
  const a = plugin('3.0.0');
  const b = plugin('3.1.0');
  install(b);
  fs.writeFileSync(path.join(a, '.orphaned_at'), String(NOW));
  batch.openBatch({ mode: 'unattended' });
  store.updateState((s) => { s.batch.opener = fs.realpathSync(skillOf(a)); });
  const during = await tickAt(a);
  assert.equal(during.stop, false, 'the batch finishes on the old version');
  assert.deepEqual(during.lines, []);
  store.updateState((s) => { s.batch.opener = fs.realpathSync(skillOf(b)); });
  assert.equal((await tickAt(a)).stop, true, 'a batch that the new version opened does not hold the old one');
  batch.closeBatch();
  assert.equal((await tickAt(a)).stop, true);
});

// ---- the update check from the loop ----------------------------------------------------------------------------------------
const eververb = (root) => {
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ extraKnownMarketplaces: { eververb: { source: { source: 'github', repo: 'BackTrackCo/eververb' }, autoUpdate: true } } }));
  install(root);
};

test('J work --commit looks for a new version once in a rest, not while a batch is open', async () => {
  const { spawnSync } = await import('node:child_process');
  reset();
  const root = path.join(cache, '9.0.0');
  fs.cpSync(SKILL, path.join(root, 'skills', 'everjobs-start'), { recursive: true });
  eververb(root);
  const bin = fs.mkdtempSync(path.join(home, 'bin-'));
  const log = path.join(bin, 'calls');
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "$*" >> '${log}'\n`, { mode: 0o755 });
  const work = (...args) => spawnSync(process.execPath, [path.join(skillOf(root), 'scripts', 'jobs.mjs'), 'work', ...args],
    { encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: OFFLINE, PATH: `${bin}:/usr/bin:/bin`, DISABLE_AUTOUPDATER: '' } });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);
  batch.openBatch({ mode: 'unattended' });
  assert.equal(work('--commit').status, 0);
  assert.deepEqual(calls(), [], 'an open batch: no look');
  batch.closeBatch();
  assert.equal(work().status, 0);
  assert.deepEqual(calls(), [], 'a list that takes nothing: no look');
  const r = work('--commit');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(calls(), ['plugin marketplace update eververb', 'plugin update everjobs@eververb']);
  assert.equal(store.loadState().release.check.ok, true);
  assert.equal(work('--commit').status, 0);
  assert.equal(calls().length, 2, 'rested');
});
