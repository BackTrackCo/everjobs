import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const config = path.join(home, '.claude');
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const lease = await import(`${S}lease.mjs`);
const watcher = await import(`${S}watcher.mjs`);
const ho = await import(`${S}handover.mjs`);
const up = await import(`${S}updates.mjs`);
const batch = await import(`${S}batch.mjs`);

const cache = path.join(config, 'plugins', 'cache', 'eververb', 'everjobs');
const plugin = (version, files = {}) => {
  const root = path.join(cache, version);
  fs.mkdirSync(path.join(root, 'skills', 'everjobs-start', 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'skills', 'everjobs-start', 'scripts', 'jobs.mjs'), '// a plugin copy\n');
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); }
  return root;
};
const skillOf = (root) => path.join(root, 'skills', 'everjobs-start');
const install = (...roots) => fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'everjobs@eververb': roots.map((r) => ({ scope: 'user', installPath: r, version: path.basename(r) })) } }));
const reset = () => { store.updateState((s) => { Object.assign(s, store.emptyState()); delete s.release; }); };
const NOW = Date.parse('2026-12-11T10:00:00Z');
const tickAt = async (skillDir, extra = {}) => {
  await lease.claimLease({ holder: 'w', now: NOW });
  return watcher.tick({ holder: 'w', now: NOW + 1000, seen: { sig: null }, skillDir: skillOf(skillDir), configDir: config, ...extra });
};

test('handover: current, replaced, removed and reload are told apart by files alone', () => {
  const a = plugin('1.0.0');
  const b = plugin('1.1.0');
  install(b);
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config }).state, 'current');
  fs.writeFileSync(path.join(a, '.orphaned_at'), String(NOW));
  const r = ho.handover({ skillDir: skillOf(a), configDir: config, now: NOW + 1000 });
  assert.equal(r.state, 'replaced');
  assert.equal(r.target.script, fs.realpathSync(path.join(skillOf(b), 'scripts', 'jobs.mjs')));
  // a target that is itself marked, or has no code, is not a target
  fs.writeFileSync(path.join(b, '.orphaned_at'), String(NOW));
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config, now: NOW }).state, 'removed');
  fs.rmSync(path.join(b, '.orphaned_at'));
  install(path.join(cache, 'missing'));
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config, now: NOW }).state, 'removed');
  fs.rmSync(path.join(config, 'plugins', 'installed_plugins.json'));
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config, now: NOW }).state, 'unknown', 'no installed_plugins.json: the old version stays, and the next tick looks again');
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), '{ not json');
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config, now: NOW }).state, 'unknown');
  install(b);
  // a new hook or agent file needs a reload; the same file does not
  fs.mkdirSync(path.join(b, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(b, 'agents', 'review.md'), 'x');
  assert.deepEqual([ho.handover({ skillDir: skillOf(a), configDir: config, now: NOW }).state, ho.handover({ skillDir: skillOf(a), configDir: config, now: NOW }).why], ['reload', 'hooks_or_agents']);
  fs.mkdirSync(path.join(a, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(a, 'agents', 'review.md'), 'x');
  assert.equal(ho.handover({ skillDir: skillOf(a), configDir: config, now: NOW }).state, 'replaced');
  // the old folder is near its removal
  const old = ho.handover({ skillDir: skillOf(a), configDir: config, now: NOW + 13 * 86400000 });
  assert.deepEqual([old.state, old.why], ['reload', 'near_removal']);
  assert.equal(ho.passes(old), true, 'near the removal the calls still pass to the new version');
  assert.equal(ho.passes({ state: 'reload', why: 'hooks_or_agents' }), false);
});

test('only the everjobs@eververb entry of this user or project, inside the plugin cache, and the newest one, is a target', () => {
  const a = plugin('7.0.0');
  const newer = plugin('7.2.0');
  const older = plugin('7.1.0');
  const outside = fs.mkdtempSync(path.join(home, 'outside-'));
  fs.mkdirSync(path.join(outside, 'skills', 'everjobs-start', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'skills', 'everjobs-start', 'scripts', 'jobs.mjs'), '//');
  const entry = (root, extra = {}) => ({ scope: 'user', installPath: root, version: path.basename(root), ...extra });
  const write = (plugins) => fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }));
  const target = () => (ho.installedTarget({ skillDir: skillOf(a), configDir: config, cwd: '/work/mine' }) || {}).version;
  write({ 'everjobs@eververb': [entry(older, { lastUpdated: '2026-12-01T00:00:00Z' }), entry(newer, { lastUpdated: '2026-12-10T00:00:00Z' })] });
  assert.equal(target(), '7.2.0', 'the newest');
  write({ 'everjobs@eververb': [entry(newer, { scope: 'project', projectPath: '/work/other' }), entry(older)] });
  assert.equal(target(), '7.1.0', 'another project\'s copy is not a target');
  write({ 'everjobs@eververb': [entry(newer, { scope: 'project', projectPath: '/work', lastUpdated: '2026-12-10T00:00:00Z' }), entry(older, { lastUpdated: '2026-12-01T00:00:00Z' })] });
  assert.equal(target(), '7.2.0', 'a copy of this project is');
  write({ 'everjobs@everjobs-dev': [entry(newer)] });
  assert.equal(target(), undefined, 'a dev-catalog copy is not');
  write({ 'everjobs@eververb': [entry(outside)] });
  assert.equal(target(), undefined, 'a path outside the plugin cache is not');
});

test('the watcher exits with "updated" and not with the stop line when a new version is installed; a removed plugin still stops it', async () => {
  reset();
  const a = plugin('2.0.0');
  const b = plugin('2.1.0');
  install(b);
  fs.writeFileSync(path.join(a, '.orphaned_at'), String(NOW));
  const r = await tickAt(a);
  assert.deepEqual(r, { lines: [ho.UPDATED_LINE], stop: true });
  assert.match(ho.UPDATED_LINE, /^updated: .*Run J start status, follow its `instructions` from now on, then start J watch again$/);
  assert.doesNotMatch(ho.UPDATED_LINE, /new Claude Code session/);
  install();
  const gone = await tickAt(a);
  assert.deepEqual(gone, { lines: [watcher.ORPHANED_LINE], stop: true });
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

test('when the handover cannot work, the loop keeps running, the person is told once, and the report says it once more', async () => {
  reset();
  const a = plugin('4.0.0');
  const b = plugin('4.1.0', { 'hooks/hooks.json': '{}' });
  install(b);
  fs.writeFileSync(path.join(a, '.orphaned_at'), String(NOW));
  const first = await tickAt(a);
  assert.equal(first.stop, false);
  assert.equal(first.lines.length, 1);
  assert.match(first.lines[0], /^reload: .*\/reload-plugins/);
  assert.match(first.lines[0], /hooks or agents/);
  assert.match(first.lines[0], /keeps running on the version that is loaded/);
  const second = await tickAt(a);
  assert.deepEqual([second.stop, second.lines], [false, []], 'said once');
  // the report repeats it once
  assert.equal(up.reloadForReport(), 'hooks_or_agents');
  assert.equal(up.reloadForReport(), null);
  // a version that loaded the new plugin clears it
  const here = path.join(config, 'plugins', 'cache', 'eververb', 'everjobs', '4.1.0');
  await tickAt(here);
  assert.equal(store.loadState().release.reload, null);
});

test('J report says the update once: the notes, what upkeep did, and the reload line', () => {
  const h = tmpHome();
  const dir = path.join(h, '.tenjin-skills', 'job-search');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ ...store.emptyState(), notesSeen: 4, release: { did: ['I moved saved job records from an older version to the current fields.'], reload: { why: 'near_removal', said: true, reported: false } } }));
  const first = runJobs(h, ['report']).stdout;
  assert.match(first, /What changed in this update/);
  assert.match(first, /What I did for the update:\n- I moved saved job records/);
  assert.match(first, /\/reload-plugins/);
  const second = runJobs(h, ['report']).stdout;
  assert.doesNotMatch(second, /What changed in this update|What I did for the update|reload-plugins/);
  process.env.HOME = home;
  process.env.TENJIN_SKILLS_DIR = path.join(home, '.tenjin-skills');
});

// ---- the update check from the loop ----------------------------------------------------------------------------------------
const eververb = (root) => {
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ extraKnownMarketplaces: { eververb: { source: { source: 'github', repo: 'BackTrackCo/eververb' }, autoUpdate: true } } }));
  install(root);
};
const scriptDirOf = (root) => path.join(skillOf(root), 'scripts', 'lib');

test('the loop checks for updates only after the yes, at a quiet moment, once in a while, and never with DISABLE_AUTOUPDATER', () => {
  reset();
  const a = plugin('5.0.0');
  const base = { now: NOW, configDir: config, scriptDir: scriptDirOf(a), env: {} };
  fs.rmSync(path.join(config, 'settings.json'), { force: true });
  install(a);
  assert.equal(up.checkDue(base).why, 'not_on', 'no yes, no check');
  eververb(a);
  assert.deepEqual(up.checkDue(base), { due: true, why: 'due' });
  assert.equal(up.checkDue({ ...base, env: { DISABLE_AUTOUPDATER: '1' } }).why, 'disabled');
  assert.equal(up.checkDue({ ...base, env: { DISABLE_AUTOUPDATER: '0' } }).due, true, 'a zero is not a switch');
  assert.equal(up.checkDue({ ...base, scriptDir: scriptDirOf(plugin('dev-copy')) }).why, 'dev', 'a copy that is not the installed plugin never checks');
  store.updateState((s) => { s.release = { ...(s.release || {}), check: { lastAt: new Date(NOW - 3600000).toISOString(), ok: true } }; });
  assert.equal(up.checkDue(base).why, 'rest');
  assert.equal(up.checkDue({ ...base, now: NOW + up.CHECK_EVERY_MS }).due, true);
  assert.equal(up.checkDue({ ...base, env: { DISABLE_AUTOUPDATER: 'true' }, now: NOW + up.CHECK_EVERY_MS }).due, false);
});

test('the check runs the catalog refresh and then the plugin update, and a failure is recorded and never stops the loop', async () => {
  reset();
  const calls = [];
  const ok = await up.runUpdateCheck({ now: NOW, runner: async (args) => { calls.push(args.join(' ')); return { code: 0 }; } });
  assert.deepEqual(calls, ['plugin marketplace update eververb', 'plugin update everjobs@eververb']);
  assert.equal(ok.ok, true);
  const bad = await up.runUpdateCheck({ now: NOW, runner: async (args) => { calls.push(args.join(' ')); return { code: null, error: 'ENOENT' }; } });
  assert.deepEqual([bad.ok, bad.why, calls.length], [false, 'ENOENT', 3], 'it stops at the first step that fails');
  assert.deepEqual(store.loadState().release.check, { lastAt: new Date(NOW).toISOString(), ok: false, why: 'ENOENT' });
});

test('a quiet tick runs the check, a tick with work due or a batch open does not', async () => {
  reset();
  const a = plugin('6.0.0');
  eververb(a);
  const calls = [];
  const updateRunner = async (args) => { calls.push(args.join(' ')); return { code: 0 }; };
  const quiet = await tickAt(a, { updateRunner });
  assert.equal(quiet.stop, false);
  assert.equal(calls.length, 2, 'refresh, then update');
  await tickAt(a, { updateRunner });
  assert.equal(calls.length, 2, 'not again within the rest');
  store.updateState((s) => { s.release.check = null; });
  batch.openBatch({ mode: 'unattended' });
  await tickAt(a, { updateRunner });
  assert.equal(calls.length, 2, 'not while a batch is open');
  batch.closeBatch();
  // work due: an upkeep item for the agent wakes the model, and the check waits
  const profile = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
  fs.mkdirSync(path.dirname(profile), { recursive: true });
  fs.writeFileSync(profile, JSON.stringify({ resumeText: 'Someone who works.' }));
  const busy = await tickAt(a, { updateRunner });
  assert.match(busy.lines.join(' '), /Due: 1 upkeep/);
  assert.equal(calls.length, 2);
  // an item that cannot finish stays listed, but it woke the model once: it does not stop the check at the next rest
  store.updateState((s) => { s.release.check = null; });
  await tickAt(a, { updateRunner });
  assert.equal(calls.length, 4, 'the check runs again with the upkeep item still open');
  fs.rmSync(profile);
});

test('a state from a newer release is read by this code, and its unknown fields are kept', () => {
  reset();
  store.updateState((s) => { s.schemaVersion = 7; s.nextRelease = { a: 1 }; });
  assert.equal(store.loadState().nextRelease.a, 1);
  store.updateState((s) => { s.touched = true; });
  const raw = JSON.parse(fs.readFileSync(store.stateFile(), 'utf8'));
  assert.deepEqual([raw.nextRelease, raw.touched], [{ a: 1 }, true]);
  store.updateState((s) => { s.schemaVersion = 1; delete s.nextRelease; });
});

test('the skill folder of this repo is a plugin copy that hands nothing over', () => {
  assert.equal(ho.handover({ skillDir: SKILL, configDir: config }).state, 'current');
});

test('the watcher run ends with the reload line and the step to start J watch again, and J watch started again keeps running', async () => {
  reset();
  const a = plugin('8.0.0');
  const b = plugin('8.1.0', { 'agents/review.md': 'x' });
  install(b);
  fs.writeFileSync(path.join(a, '.orphaned_at'), String(Date.now()));
  const run = async (maxTicks) => { const out = []; const r = await watcher.runWatcher({ holder: 'rw', write: (l) => out.push(l), sleep: async () => {}, maxTicks, ctx: { skillDir: skillOf(a), configDir: config } }); return { r, out }; };
  const first = await run(5);
  assert.equal(first.r.reason, 'due');
  assert.match(first.out.join('\n'), /\/reload-plugins.*Then start J watch again\./s);
  const again = await run(3);
  assert.equal(again.r.reason, 'max_ticks', 'the second start keeps running on the old version');
});

test('near the removal the watcher says the reload line once and hands over', async () => {
  reset();
  const a = plugin('9.0.0');
  const b = plugin('9.1.0');
  install(b);
  fs.writeFileSync(path.join(a, '.orphaned_at'), String(NOW - 13 * 86400000));
  const first = await tickAt(a);
  assert.equal(first.stop, true);
  assert.match(first.lines[0], /^reload: .*about to be removed/);
  assert.equal(first.lines[1], ho.UPDATED_LINE);
  assert.deepEqual((await tickAt(a)).lines, [ho.UPDATED_LINE], 'the reload line is said once');
});
