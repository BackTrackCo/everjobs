import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { OFFLINE, SKILL, tmpHome } from './helpers/env.mjs';

// A real update in throwaway folders: an old plugin folder (marked as replaced) and a new one in a fake plugin cache, a fake
// installed_plugins.json, and one saved state that both versions read. Nothing here touches the real plugin folders or settings.
const home = tmpHome();
const config = path.join(home, '.claude');
const cache = path.join(config, 'plugins', 'cache', 'eververb', 'everjobs');
const stateDirOf = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ap = await import(`${S}apply.mjs`);
const ov = await import(`${S}overlay.mjs`);
const batch = await import(`${S}batch.mjs`);

const copyPlugin = (version) => {
  const root = path.join(cache, version);
  fs.mkdirSync(path.join(root, 'skills'), { recursive: true });
  fs.cpSync(SKILL, path.join(root, 'skills', 'everjobs-start'), { recursive: true });
  return root;
};
const oldRoot = copyPlugin('0.1.0');
const newRoot = copyPlugin('0.2.0');
const jobsOf = (root) => path.join(root, 'skills', 'everjobs-start', 'scripts', 'jobs.mjs');
// The new version's instructions carry a mark, so the test can tell which version answered.
fs.appendFileSync(path.join(newRoot, 'skills', 'everjobs-start', 'SKILL.md'), '\nNEW-VERSION-MARK ${CLAUDE_SKILL_DIR}/references\n');
fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'everjobs@eververb': [{ scope: 'user', installPath: newRoot, version: '0.2.0' }] } }));

const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: OFFLINE, JOB_SEARCH_TICK_MS: '40', PATH: '/usr/bin:/bin' };
const J = (root, args, opts = {}) => {
  const r = spawnSync(process.execPath, [jobsOf(root), ...args], { encoding: 'utf8', env, timeout: 30000, ...opts });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
};

const profileFile = path.join(stateDirOf(), 'profile.json');
const readProfile = () => JSON.parse(fs.readFileSync(profileFile, 'utf8'));
const consentOk = () => ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay());

// The person's setup before the update: sending automatically is on (consent given), one old rule is still saved, and four things wait for the update.
function setup() {
  fs.rmSync(stateDirOf(), { recursive: true, force: true });
  fs.mkdirSync(stateDirOf(), { recursive: true });
  fs.writeFileSync(profileFile, JSON.stringify({
    resumeText: 'Product manager. Ten years of work in logistics.', // no name: an item that cannot finish
    eeo: 'I prefer not to say.', // an old field: an item for the agent
    applyMode: 'auto_no_new', autoAllow: ['terms'],
    search: { role: 'product manager', place: 'Berlin', remote: false },
    unattended: { minScore: 90, hosts: ['greenhouse'] },
  }));
  fs.writeFileSync(ov.rulesFile(), JSON.stringify({ rules: [{ id: 'r1', effect: 'exclude_term', value: 'crypto', words: 'no crypto', date: '2026-11-20' }], lessons: [] }));
  store.updateState((s) => {
    Object.assign(s, store.emptyState());
    s.found = ['an old field']; // an item that code does by itself
    s.routed = { ...(s.routed || {}), lastSearchAt: new Date().toISOString() }; // today's search ran: no search round is due
    s.notesSeen = 3; // a note the person has not read
    s.upkeepStamp = 'the-version-before';
    ap.recordConsent(s, readProfile(), ov.loadOverlay(), Date.now(), 'skip');
  });
}
const rules = () => ({ mode: readProfile().applyMode, allow: readProfile().autoAllow, unattended: readProfile().unattended, limits: store.loadState().consent.unattended.limits });

test('a real update: the old version hands over, the loop runs on the new one, sending stays on, and the old version reads the data', async () => {
  setup();
  assert.equal(consentOk().ok, true);
  const before = rules();
  // The update: the old folder is marked as replaced, and installed_plugins.json names the new one.
  fs.writeFileSync(path.join(oldRoot, '.orphaned_at'), String(Date.now()));

  // 1. The old `J` path passes the call on, and the open session gets the new instructions.
  const status = J(oldRoot, ['start', 'status']);
  assert.equal(status.code, 0, status.stderr);
  assert.match(status.json.instructions, /NEW-VERSION-MARK /, 'the new SKILL.md text');
  assert.ok(status.json.instructions.includes(`${path.join(newRoot, 'skills', 'everjobs-start')}/references`), 'its own folder in the text');
  assert.match(status.json.instructionsNext, /replaces the SKILL\.md you hold/);
  // the update brought a code item (done by code), an agent item, an item that cannot finish, and a note
  assert.match(status.json.upkeep.notes, /older version/);
  assert.equal(store.loadState().found, undefined, 'the code item ran');
  assert.deepEqual(status.json.upkeep.todo.map((t) => t.id).sort(), ['name', 'old_profile_eeo', 'old_rules']);
  assert.match(status.json.upkeep.notes, /What changed in this update/);
  // the copy that answers is the new one: the old copy alone has no mark
  assert.equal(J(newRoot, ['start', 'status']).json.instructions, undefined, 'the new version called directly is not a handover');

  // 2. J watch starts at once, though upkeep and a note are open, and it wakes the model once for the agent items.
  const w1 = J(oldRoot, ['watch']);
  assert.equal(w1.code, 0, w1.stderr);
  assert.match(w1.stdout, /^watching; exits when work is due$/m);
  assert.doesNotMatch(w1.stdout, /not started/);
  assert.match(w1.stdout, /Job Search round: run J work --commit --unattended .*Due: 3 upkeep/);
  assert.ok(w1.stdout.includes(jobsOf(newRoot)), 'the wake line names the new version\'s J');

  // 3. The agent does its items, in the person's session, through the old path. The item that cannot finish waits and holds nothing.
  { const e = J(oldRoot, ["eeo", "set", "I prefer not to say."]); assert.equal(e.code, 0, e.stdout + e.stderr); }
  const oldRule = ov.loadOverlay().rules.find((r) => r.effect === 'exclude_term');
  assert.equal(J(oldRoot, ['rules', 'remove', oldRule.id]).code, 0);
  assert.equal(ov.loadOverlay().rules.length, 0, 'the old rule is gone');
  assert.equal(consentOk().ok, true, 'automatic sending is still on after the old rule is removed');
  const left = J(oldRoot, ['start', 'status']).json.upkeep.todo.map((t) => t.id);
  assert.deepEqual(left, ['name'], 'only the item that needs the person is left');

  assert.equal(J(oldRoot, ['work', '--commit', '--unattended']).code, 0, 'the round hands out its work, as the wake line says');

  // 4. The loop still runs: a watcher on the new version stays up with no output, and ends with the command that started it.
  const child = spawn(process.execPath, [jobsOf(oldRoot), 'watch'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    const started = Date.now();
    while (!/watching; exits when work is due/.test(out) && Date.now() - started < 15000) await new Promise((r) => setTimeout(r, 50));
    assert.match(out, /watching; exits when work is due/);
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(child.exitCode, null, 'a quiet state keeps it running');
    assert.doesNotMatch(out, /not started|restart:/);
    const lease = store.loadState().lease;
    assert.ok(lease && Number.isInteger(lease.pid), 'the watcher holds the lease');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => (child.exitCode !== null ? r() : child.on('close', r)));
  }

  // 5. Nothing widened: the mode, the permissions, the limits and the consent are what the person gave.
  const after = rules();
  assert.deepEqual(after, before, 'an update widens nothing');
  assert.equal(consentOk().ok, true);

  // 6. The version before reads the data again (a rollback): the state keeps schema 1 and every field it had, and an older reader's rule accepts it.
  const raw = JSON.parse(fs.readFileSync(path.join(stateDirOf(), 'state.json'), 'utf8'));
  assert.equal(raw.schemaVersion, 1, 'this release writes the schema the version before reads');
  const previousReader = (s) => { if (s.schemaVersion > 1) throw new Error('newer than this code'); return s; };
  assert.doesNotThrow(() => previousReader(raw));
  const back = J(oldRoot, ['start', 'status'], { env: { ...env, JOB_SEARCH_HANDED_OVER: 'rollback' } }); // the old code itself answers, with no handover
  assert.equal(back.code, 0, back.stderr);
  assert.ok(Array.isArray(back.json.missing));
});

test('an open batch finishes on the old version: no handover until it closes', () => {
  setup();
  fs.writeFileSync(path.join(oldRoot, '.orphaned_at'), String(Date.now()));
  store.updateState((s) => { s.batch = null; });
  batch.openBatch({ mode: 'unattended' });
  const openedBy = (root) => store.updateState((s) => { s.batch.opener = root ? fs.realpathSync(path.join(root, 'skills', 'everjobs-start')) : undefined; });
  openedBy(oldRoot);
  const during = J(oldRoot, ['start', 'status']);
  assert.equal(during.code, 0, during.stderr);
  assert.equal(during.json.instructions, undefined, 'the old version answers while the batch is open');
  assert.equal((during.json.upkeep || {}).todo, undefined, 'upkeep waits for the batch');
  assert.equal((during.json.upkeep || {}).notes, undefined);
  assert.equal(store.loadState().found.length, 1, 'the code item has not run');
  openedBy(null);
  assert.equal(J(oldRoot, ['start', 'status']).json.instructions, undefined, 'a batch with no opener is the old version\'s');
  // a batch that the new version opened stays with it: the old path hands its calls over, so one batch never runs on two versions
  openedBy(newRoot);
  assert.match(J(oldRoot, ['start', 'status']).json.instructions, /NEW-VERSION-MARK/);
  batch.closeBatch();
  const after = J(oldRoot, ['start', 'status']);
  assert.match(after.json.instructions, /NEW-VERSION-MARK/);
  assert.equal(store.loadState().found, undefined);
});

test('a removed plugin hands nothing over, and the old version still answers', () => {
  setup();
  fs.writeFileSync(path.join(oldRoot, '.orphaned_at'), String(Date.now()));
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {} }));
  const r = J(oldRoot, ['start', 'status']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.instructions, undefined);
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'everjobs@eververb': [{ scope: 'user', installPath: newRoot, version: '0.2.0' }] } }));
});

test('a report in a woken turn leaves the update lines in place, and the next attended report shows them once', () => {
  setup();
  const LINE = 'Sending automatically was turned off: it only sent jobs in Berlin. Say "send automatically" to turn it back on.';
  store.updateState((s) => { s.upkeepStamp = store.loadState().upkeepStamp; s.upkeepSaid = [LINE]; s.notesSeen = 0; });
  const woken = J(newRoot, ['report', '--unattended']);
  assert.equal(woken.code, 0, woken.stderr);
  assert.ok(!woken.stdout.includes(LINE), 'the woken report does not print the line');
  assert.deepEqual(store.loadState().upkeepSaid, [LINE], 'and does not clear it');
  assert.equal(store.loadState().notesSeen, 0);
  const first = J(newRoot, ['report']);
  assert.equal(first.code, 0, first.stderr);
  assert.ok(first.stdout.includes(LINE), 'the attended report prints it');
  assert.equal(store.loadState().upkeepSaid, undefined);
  assert.ok(!J(newRoot, ['report']).stdout.includes(LINE), 'once');
});

test.after(() => { fs.rmSync(home, { recursive: true, force: true }); void os; });
