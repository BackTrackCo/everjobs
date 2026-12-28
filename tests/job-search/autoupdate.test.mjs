import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const cfg = path.join(home, '.claude');
const au = await import('../../skills/everjobs-start/scripts/lib/autoupdate.mjs');
const settingsFile = path.join(cfg, 'settings.json');
const put = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const readSettings = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));

// This repo stands in for the installed plugin: installed_plugins.json says everjobs@<catalog> lives here.
// The question comes after the first report: `J report` has run once, so the state carries lastReportAt.
const reported = () => assert.equal(runJobs(home, ['report']).code, 0);
const install = (id = 'everjobs@eververb') => put(path.join(cfg, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { [id]: [{ scope: 'user', installPath: ROOT }] } });
const reset = () => { fs.rmSync(cfg, { recursive: true, force: true }); fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true }); fs.mkdirSync(cfg, { recursive: true }); };
const SRC = { source: 'github', repo: 'BackTrackCo/eververb' };
const todo = (r) => (((r.json || {}).upkeep || {}).todo || []).find((t) => t.id === 'auto_update');
const run = (cmd) => spawnSync('/bin/sh', ['-c', cmd], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });

test('yes prints one command, which merges the entry and keeps every other key, with 2-space indent', () => {
  reset(); install(); reported();
  put(settingsFile, { theme: 'dark', permissions: { allow: ['Bash(ls)'] }, extraKnownMarketplaces: { other: { source: { source: 'github', repo: 'a/b' } } } });
  const r = runJobs(home, ['auto-update', 'answer', 'yes']);
  assert.equal(r.code, 0);
  assert.match(r.json.command, /^node '.*autoupdate\.mjs' enable '.*'$/);
  assert.doesNotMatch(r.json.command, /&&|;|\|/);
  assert.equal(fs.readFileSync(settingsFile, 'utf8').includes('eververb'), false, 'nothing is written before the command runs');
  const c = run(r.json.command);
  assert.equal(c.status, 0, c.stderr);
  assert.match(c.stdout, /updates on/);
  const s = readSettings();
  assert.equal(s.theme, 'dark');
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  assert.deepEqual(s.extraKnownMarketplaces.other, { source: { source: 'github', repo: 'a/b' } });
  assert.deepEqual(s.extraKnownMarketplaces.eververb, { source: SRC, autoUpdate: true });
  assert.match(fs.readFileSync(settingsFile, 'utf8'), /^\{\n  "theme": "dark",/);
  assert.deepEqual(fs.readdirSync(cfg).filter((f) => f.endsWith('.tmp')), [], 'the temp file is renamed away');
  assert.equal(todo(runJobs(home, ['start', 'status'])), undefined, 'not asked again');
  // a missing settings.json is created
  fs.rmSync(settingsFile);
  assert.equal(run(r.json.command).status, 0);
  assert.deepEqual(readSettings(), { extraKnownMarketplaces: { eververb: { source: SRC, autoUpdate: true } } });
});

test('an entry with a different source is left alone', () => {
  reset(); install(); reported();
  const text = JSON.stringify({ extraKnownMarketplaces: { eververb: { source: { source: 'github', repo: 'someone/else' } } } });
  put(settingsFile, text);
  assert.equal(todo(runJobs(home, ['start', 'status'])), undefined);
  assert.equal(run(au.enableCommand(cfg)).status, 4);
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), text);
});

test('a settings.json that does not parse is never touched, and the manual way prints', () => {
  reset(); install(); reported();
  const text = '{ "theme": "dark", // a comment\n';
  put(settingsFile, text);
  assert.ok(todo(runJobs(home, ['start', 'status'])));
  const r = runJobs(home, ['auto-update', 'answer', 'yes']);
  assert.equal(r.json.command, undefined);
  assert.match(r.json.manual, /\/plugin/);
  assert.match(r.json.manual, /Marketplaces tab/);
  assert.match(r.json.manual, /eververb/);
  const c = run(au.enableCommand(cfg));
  assert.equal(c.status, 3);
  assert.match(c.stdout, /\/plugin, open the Marketplaces tab, choose eververb, and turn on auto-update/);
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), text);
});

test('a no is final: kept in Job Search\'s own state, never listed again, nothing written to settings, and the agent says where to turn updates on', () => {
  reset(); install(); reported();
  put(settingsFile, { theme: 'dark' });
  const before = fs.readFileSync(settingsFile, 'utf8');
  const r = runJobs(home, ['auto-update', 'answer', 'no']);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.json.next, /days/);
  const dir = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
  assert.ok(fs.existsSync(path.join(dir, 'auto-update-declined.json')));
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), before, 'a no writes nothing to settings.json');
  assert.equal(fs.existsSync(path.join(cfg, 'plugins', 'known_marketplaces.json')), false);
  // long after: the hour of rest and any date are gone, and still no ask, at the start, in `J tenjin` and under the report
  fs.rmSync(path.join(dir, 'auto-update.json'), { force: true });
  fs.writeFileSync(path.join(dir, 'auto-update-declined.json'), JSON.stringify({ declinedAt: new Date(Date.now() - 400 * 86400000).toISOString() }));
  for (const sub of [['start', 'status'], ['tenjin']]) assert.equal(todo(runJobs(home, sub)), undefined, sub.join(' '));
  assert.equal(runJobs(home, ['report']).stdout.includes('J ask auto-update'), false);
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), before);
  assert.notEqual(runJobs(home, ['auto-update', 'answer', 'maybe']).code, 0);
});
