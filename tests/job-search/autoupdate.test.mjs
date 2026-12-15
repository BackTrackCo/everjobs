import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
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

test('a plugin from eververb with updates off is asked about, in an attended turn only', () => {
  reset(); install(); reported();
  const r = runJobs(home, ['start', 'status']);
  assert.ok(todo(r), 'listed');
  assert.match(todo(r).do, /J ask auto-update/);
  assert.match(todo(r).do, /J auto-update answer yes or J auto-update answer no/);
  assert.doesNotMatch(todo(r).do, /node |settings\.json/);
  const q = runJobs(home, ['ask', 'auto-update']);
  assert.equal(q.code, 0);
  assert.equal(q.json.questions[0].header, 'Updates');
  assert.deepEqual(q.json.questions[0].options.map((o) => o.label), ['Yes, turn on updates', 'No, keep them off']);
  assert.equal(runJobs(home, ['ask', 'auto-update', '--unattended']).code, 4);
  assert.equal(runJobs(home, ['auto-update', 'answer', 'yes', '--unattended']).code, 4);
  assert.equal(todo(runJobs(home, ['start', 'status', '--unattended'])), undefined);
});

test('yes prints one command, which merges the entry and keeps every other key, with 2-space indent', () => {
  reset(); install(); reported();
  put(settingsFile, { theme: 'dark', permissions: { allow: ['Bash(ls)'] }, extraKnownMarketplaces: { other: { source: { source: 'github', repo: 'a/b' } } } });
  const r = runJobs(home, ['auto-update', 'answer', 'yes']);
  assert.equal(r.code, 0);
  assert.match(r.json.command, /^node '.*autoupdate\.mjs' enable '.*'$/);
  assert.doesNotMatch(r.json.command, /&&|;|\|/);
  assert.match(r.json.next, /as printed, in its own Bash call, with no other command added/);
  assert.match(r.json.next, /after your first message in a session/);
  assert.match(r.json.next, /checks again every few hours while it runs/);
  assert.match(r.json.next, /takes over in the running session by itself/);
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

test('an entry that already says true or false, and a known_marketplaces.json that says on, mean no ask and no write', () => {
  for (const [entry, label] of [[{ source: SRC, autoUpdate: true }, 'true'], [{ source: SRC, autoUpdate: false }, 'false']]) {
    reset(); install(); reported();
    const text = JSON.stringify({ extraKnownMarketplaces: { eververb: entry } });
    put(settingsFile, text);
    assert.equal(todo(runJobs(home, ['start', 'status'])), undefined, label);
    const r = runJobs(home, ['auto-update', 'answer', 'yes']);
    assert.equal(r.json.command, undefined, label);
    assert.equal(run(au.enableCommand(cfg)).stdout.includes('updates on'), false, label);
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), text, `${label}: untouched`);
  }
  reset(); install(); reported();
  put(path.join(cfg, 'plugins', 'known_marketplaces.json'), { eververb: { source: SRC, autoUpdate: true } });
  assert.equal(todo(runJobs(home, ['start', 'status'])), undefined, 'known_marketplaces.json on');
  assert.equal(fs.existsSync(settingsFile), false);
  assert.match(run(au.enableCommand(cfg)).stdout, /already on/);
  assert.equal(fs.existsSync(settingsFile), false, 'nothing written');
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
  assert.match(r.json.next, /say one line: you can turn updates on later in `\/plugin`, on the Marketplaces tab, under eververb/);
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

test('a dev plugin id, or a run that is not the eververb plugin, gets no ask', () => {
  reset(); install('everjobs@everjobs-dev'); reported();
  assert.equal(todo(runJobs(home, ['start', 'status'])), undefined);
  assert.equal(au.check({ configDir: cfg, scriptDir: ROOT }).why, 'dev');
  reset();
  assert.equal(todo(runJobs(home, ['start', 'status'])), undefined, 'no installed_plugins.json');
  install();
  assert.equal(au.check({ configDir: cfg, scriptDir: ROOT }).due, true);
  assert.equal(au.check({ configDir: cfg, scriptDir: os.tmpdir() }).why, 'dev');
});

test('the entry that the install writes (the same source, no autoUpdate, other keys kept) gets autoUpdate: true, in any repo case', () => {
  reset(); install(); reported();
  put(settingsFile, { extraKnownMarketplaces: { eververb: { source: { source: 'github', repo: 'backtrackco/EVERVERB' }, note: 'kept' } }, enabledPlugins: { 'everjobs@eververb': true } });
  assert.ok(todo(runJobs(home, ['start', 'status'])), 'asked: the install left it with no autoUpdate');
  const r = runJobs(home, ['auto-update', 'answer', 'yes']);
  assert.equal(run(r.json.command).status, 0);
  assert.deepEqual(readSettings(), { extraKnownMarketplaces: { eververb: { source: { source: 'github', repo: 'backtrackco/EVERVERB' }, note: 'kept', autoUpdate: true } }, enabledPlugins: { 'everjobs@eververb': true } }, "the person's own spelling stays");
  put(settingsFile, { extraKnownMarketplaces: { eververb: { source: { ...SRC, ref: 'stable' } } } });
  assert.equal(run(r.json.command).status, 0);
  assert.deepEqual(readSettings().extraKnownMarketplaces.eververb, { source: { ...SRC, ref: 'stable' }, autoUpdate: true }, 'a ref stays');
});

test('a yes whose command does not run is not asked again at once: an hour of rest, then it comes back', () => {
  reset(); install(); reported();
  assert.ok(todo(runJobs(home, ['start', 'status'])));
  const r = runJobs(home, ['auto-update', 'answer', 'yes']);
  assert.ok(r.json.command);
  // the command is not run
  for (const sub of [['start', 'status'], ['tenjin']]) assert.equal(todo(runJobs(home, sub)), undefined, `${sub.join(' ')} within the hour`);
  assert.equal(runJobs(home, ['report']).stdout.includes('J ask auto-update'), false, 'the report does not ask again either');
  const f = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'auto-update.json');
  fs.writeFileSync(f, JSON.stringify({ answeredAt: new Date(Date.now() - 2 * 3600000).toISOString() }));
  assert.ok(todo(runJobs(home, ['start', 'status'])), 'asked again after the hour');
});

test('the question comes after the first report: not before it, printed under the first report, and at the next attended start for an existing install', () => {
  reset(); install();
  assert.equal(todo(runJobs(home, ['start', 'status'])), undefined, 'not at the first start');
  assert.equal(todo(runJobs(home, ['tenjin'])), undefined);
  const r = runJobs(home, ['report']);
  assert.match(r.stdout, /J ask auto-update/);
  assert.equal(runJobs(home, ['report', '--unattended']).stdout.includes('J ask auto-update'), false, 'an unattended report asks nothing');
  assert.ok(todo(runJobs(home, ['start', 'status'])), 'listed at the next attended start');
});

test('the file mode of settings.json stays (0600), and the file is read once: a file that does not parse is never replaced', () => {
  reset(); install(); reported();
  put(settingsFile, { theme: 'dark' });
  fs.chmodSync(settingsFile, 0o600);
  assert.equal(run(au.enableCommand(cfg)).status, 0);
  assert.equal(fs.statSync(settingsFile).mode & 0o777, 0o600);
  assert.equal(readSettings().extraKnownMarketplaces.eververb.autoUpdate, true);
  const bad = '{ not json';
  put(settingsFile, bad);
  assert.deepEqual(au.enable({ configDir: cfg }), { ok: false, manual: true, why: 'unparsable' });
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), bad);
});

test('the rest after a yes whose command did not finish is 1 hour, then 1 day, then 7 days (the tries counter), and a yes counts one try', () => {
  reset(); install(); reported();
  const f = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'auto-update.json');
  runJobs(home, ['auto-update', 'answer', 'yes']);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).tries, 1);
  runJobs(home, ['auto-update', 'answer', 'yes']);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).tries, 2);
  const HR = 3600000;
  const listedAfter = (tries, ms) => { fs.writeFileSync(f, JSON.stringify({ answeredAt: new Date(Date.now() - ms).toISOString(), tries })); return Boolean(todo(runJobs(home, ['start', 'status']))); };
  assert.deepEqual([listedAfter(1, 59 * 60000), listedAfter(1, 61 * 60000)], [false, true]);
  assert.deepEqual([listedAfter(2, 23 * HR), listedAfter(2, 25 * HR)], [false, true]);
  assert.deepEqual([listedAfter(3, 6 * 24 * HR), listedAfter(3, 8 * 24 * HR)], [false, true]);
  assert.deepEqual([listedAfter(7, 6 * 24 * HR), listedAfter(7, 8 * 24 * HR)], [false, true], 'never longer than 7 days');
});

test('a moved install gets the update question at its next attended start: the install wrote the entry with no autoUpdate, and the move is recorded', () => {
  reset(); install();
  put(settingsFile, { extraKnownMarketplaces: { eververb: { source: SRC } }, enabledPlugins: { 'everjobs@eververb': true } });
  const sd = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
  reported();
  fs.writeFileSync(path.join(sd, 'move.json'), JSON.stringify({ triedAt: new Date(Date.now() - 3 * 3600000).toISOString(), tries: 1, scope: 'global', confirmedAt: new Date().toISOString() }));
  const r = runJobs(home, ['start', 'status']);
  assert.ok(todo(r), 'asked at the next attended start');
  assert.match(todo(r).do, /J ask auto-update/);
  assert.equal(((r.json.upkeep || {}).todo || []).find((t) => t.id === 'old_copy'), undefined, 'the removed old copy is not asked about');
  assert.equal(runJobs(home, ['ask', 'auto-update']).json.questions[0].header, 'Updates');
  assert.equal(todo(runJobs(home, ['start', 'status', '--unattended'])), undefined);
});
