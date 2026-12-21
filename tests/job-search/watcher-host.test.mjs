import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { JOBS, SKILL, mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const lease = await import(`${S}lease.mjs`);
const watcher = await import(`${S}watcher.mjs`);
const work = await import(`${S}work.mjs`);

const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const reset = (jobs = []) => {
  fs.rmSync(path.join(dir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  fs.rmSync(path.join(dir(), 'run'), { recursive: true, force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  runJobs(home, ['profile', 'set', JSON.stringify({ updates: false })]);
};
// the watcher's lease, in its own file
const setLease = (l) => { fs.mkdirSync(path.join(dir(), 'run'), { recursive: true }); fs.writeFileSync(path.join(dir(), 'run', 'watcher.json'), JSON.stringify(l)); };
const due = (i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: `Co${i}`, employerWebsite: `co${i}.test`, v: 1 });
// the watcher with no network, no real sleep, and its lines collected
const run = async (opts = {}) => {
  const lines = [];
  const r = await watcher.runWatcher({ write: (l) => lines.push(l), sleep: async () => {}, runner: async () => ({ code: 0 }), ...opts });
  return { ...r, out: lines };
};

test('a quiet state keeps ticking with no output and never exits because of time', async () => {
  reset();
  const r = await run({ maxTicks: 60 });
  assert.equal(r.reason, 'max_ticks', 'it only stopped because the test said so');
  assert.deepEqual(r.out, ['watching; exits when work is due'], 'one start line, then nothing');
  assert.equal(lease.readLease(), null, 'the lease is released when it ends');
});

// The round's work arrives while the watcher runs, as it does in a live round: `add` runs during the first sleep.
const arriving = (add) => { let done = false; return async () => { if (!done) { done = true; add(); } }; };
const claimAll = () => work.workList({ commit: true }); // J work --commit: what the round handed out is claimed

test('it exits 0 with one line when an actionable wake is due, and that line names the work', async () => {
  reset();
  const r = await run({ maxTicks: 10, sleep: arriving(() => store.updateState((s) => { for (const j of [due(1), due(2)]) s.jobs[j.key] = j; })) });
  assert.equal(r.reason, 'due');
  assert.equal(r.exit, 0);
  assert.equal(r.out.length, 2);
  assert.match(r.out[1], /^Job Search round: run J work --commit --unattended \(J is node .*scripts\/jobs\.mjs\), handle each item, then start J watch last with run_in_background\. Due: 2 employer_page\.$/);
  assert.equal(lease.readLease(), null);
});

test('a restarted watcher reads the stored fingerprint: it does not exit again for the same due set, only for a new item or a new version', async () => {
  reset();
  assert.equal((await run({ maxTicks: 5, sleep: arriving(() => store.updateState((s) => { s.jobs[due(1).key] = due(1); })) })).reason, 'due');
  claimAll(); // the round handled its work and claimed it before the restart
  const again = await run({ maxTicks: 4 });
  assert.equal(again.reason, 'max_ticks', 'the same due set: no second exit');
  // a set that only shrinks keeps it running
  store.updateState((s) => { delete s.jobs[Object.keys(s.jobs)[0]]; });
  assert.equal((await run({ maxTicks: 3 })).reason, 'max_ticks');
  // a new item: it exits, and only once
  reset();
  await run({ maxTicks: 2 });
  const gained = await run({ maxTicks: 5, sleep: arriving(() => store.updateState((s) => { s.jobs[due(2).key] = due(2); })) });
  assert.equal(gained.reason, 'due');
  assert.match(gained.out[1], /1 employer_page/);
  claimAll();
  // a changed version of an item wakes it again, once it is no longer claimed
  store.updateState((s) => { s.jobs[Object.keys(s.jobs)[0]].fit = 41; });
  store.updateState((s) => { s.claims = {}; });
  assert.equal((await run({ maxTicks: 5, sleep: async () => {} })).reason, 'unclaimed', 'unclaimed due work blocks a restart');
});

test('a second watcher exits at once when another holds the lease; a dead one does not hold it', async () => {
  reset();
  setLease({ holder: 'other', heartbeat: new Date().toISOString(), alive: new Date().toISOString(), pid: process.pid });
  const second = await run({ maxTicks: 5 });
  assert.equal(second.reason, 'lease_held');
  assert.equal(lease.readLease().holder, 'other', 'the first one keeps it');
  // its process is gone: the lease is reclaimed at once
  setLease({ ...lease.readLease(), pid: 2147483000 });
  assert.equal((await run({ maxTicks: 2, sleep: arriving(() => store.updateState((s) => { s.jobs[due(1).key] = due(1); })) })).reason, 'due');
  // stale by time: older than twice the tick interval
  setLease({ holder: 'old', heartbeat: new Date(Date.now() - 3 * 60000).toISOString(), alive: new Date(Date.now() - 3 * 60000).toISOString(), pid: process.pid });
  assert.notEqual((await run({ maxTicks: 1 })).reason, 'lease_held');
  assert.equal(lease.STALE_MS, 2 * lease.TICK_MS);
});

test('the watcher records its process id and last tick in the lease', async () => {
  reset();
  let seen;
  await run({ maxTicks: 2, pid: process.pid, sleep: async () => { seen = seen || lease.readLease(); } });
  assert.equal(seen.pid, process.pid);
  assert.ok(Date.parse(seen.lastTick) > Date.now() - 60000);
});

test('a J command that only reads leaves state.json as it was while a watcher runs', async () => {
  reset();
  await lease.claimLease({ holder: 'w', pid: process.pid });
  runJobs(home, ['profile', 'get']); // the first command after an update saves its stamp
  const before = fs.readFileSync(path.join(dir(), 'state.json'), 'utf8');
  runJobs(home, ['profile', 'get']);
  assert.ok(fs.readFileSync(path.join(dir(), 'state.json'), 'utf8') === before, 'no write after the command');
});

test('the watcher\'s liveness beat and its tick write run/watcher.json, never state.json', async () => {
  reset();
  const t = Date.now();
  await lease.claimLease({ holder: 'w', pid: process.pid, now: t });
  const before = fs.readFileSync(path.join(dir(), 'state.json'), 'utf8');
  assert.equal(lease.beat('w', t + 30000), true);
  assert.equal(lease.heartbeat('w', t + 60000), true);
  assert.equal(lease.beat('someone-else', t + 61000), false, 'only the holder refreshes it');
  assert.ok(fs.readFileSync(path.join(dir(), 'state.json'), 'utf8') === before, 'state.json is not rewritten');
  const file = JSON.parse(fs.readFileSync(path.join(dir(), 'run', 'watcher.json'), 'utf8'));
  assert.deepEqual([file.holder, file.pid, file.alive], ['w', process.pid, new Date(t + 60000).toISOString()]);
});

// Watcher A pauses between its holder check and its write (a laptop sleep, a stopped process) past the stale limit, and B claims.
test('a watcher that resumes after another claimed its stale lease cannot overwrite or delete that lease', async () => {
  const { spawn } = await import('node:child_process');
  const os = await import('node:os');
  const { fileURLToPath } = await import('node:url');
  const helper = fileURLToPath(new URL('./helpers/lease-step.mjs', import.meta.url));
  const child = (args) => {
    const p = spawn(process.execPath, [helper, ...args], { env: process.env });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    return new Promise((res) => p.on('close', (code) => res({ code, out })));
  };
  const until = async (file) => { for (let i = 0; i < 500 && !fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(fs.existsSync(file), file); };
  for (const step of ['heartbeat', 'release']) {
    reset();
    const old = Date.now() - 3 * 60000;
    await lease.claimLease({ holder: 'A', pid: process.pid, now: old });
    const sig = fs.mkdtempSync(path.join(os.tmpdir(), 'lease-race-'));
    const a = child([step, 'A', String(old + 1000), sig]); // A's time stamp is from before its pause
    await until(path.join(sig, 'paused'));
    const b = child(['claim', 'B', String(process.pid), sig]);
    await until(path.join(sig, 'claiming'));
    const early = await Promise.race([b.then(() => true), new Promise((r) => setTimeout(() => r(false), 1000))]); // B's claim lands now unless it waits for A's step
    fs.writeFileSync(path.join(sig, 'go'), '');
    const [ra, rb] = await Promise.all([a, b]);
    assert.equal(ra.code, 0, ra.out);
    assert.equal(rb.code, 0, rb.out);
    assert.equal(JSON.parse(rb.out).ok, true, `${step}: B took over the stale lease`);
    assert.equal(lease.heartbeat('B'), true, `${step}: B can still renew`);
    assert.equal(lease.readLease().holder, 'B');
    assert.equal(lease.heartbeat('A'), false, `${step}: A has lost the lease, so its watcher stops`);
    assert.equal(early, false, `${step}: B's claim waited until A's step was done`);
    fs.rmSync(sig, { recursive: true, force: true });
  }
});

test('a watcher of the version before counts as running while its lease in state.json is fresh, and the next watcher drops that lease', async () => {
  reset();
  const now = new Date().toISOString();
  store.updateState((s) => { s.watcherEver = true; s.lease = { holder: 'old', heartbeat: now, alive: now, lastTick: now, pid: process.pid }; });
  assert.equal(runJobs(home, ['profile', 'get']).json.watcher, undefined, 'no "watcher: stopped" while the old watcher runs');
  assert.equal((await run({ maxTicks: 1 })).reason, 'lease_held', 'no second watcher');
  store.updateState((s) => { s.lease.pid = 2147483000; }); // it handed over and exited
  assert.equal((await run({ maxTicks: 1, holder: 'new' })).reason, 'max_ticks');
  assert.equal('lease' in JSON.parse(fs.readFileSync(path.join(dir(), 'state.json'), 'utf8')), false, 'the old lease is gone from state.json');
});

test('every J command reports watcher: stopped once armed and no watcher lives; none before, none while one runs', () => {
  reset();
  assert.equal(runJobs(home, ['profile', 'get']).json.watcher, undefined, 'before any arm there is no noise');
  assert.equal(runJobs(home, ['arm']).json.armed, true);
  assert.equal(runJobs(home, ['profile', 'get']).json.watcher, 'stopped', 'armed, but no watcher is running');
  assert.equal(runJobs(home, ['work']).json.watcher, 'stopped');
  const now = () => new Date().toISOString();
  setLease({ holder: 'w', heartbeat: now(), lastTick: now(), pid: process.pid });
  assert.equal(runJobs(home, ['profile', 'get']).json.watcher, undefined, 'a live watcher with a recent tick');
  { const at = new Date(Date.now() - 5 * 60000).toISOString(); setLease({ ...lease.readLease(), lastTick: at, heartbeat: at }); }
  assert.equal(runJobs(home, ['profile', 'get']).json.watcher, 'stopped', 'a stale last tick');
  // J commands never write the liveness field
  const before = new Date(Date.now() - 20000).toISOString();
  setLease({ ...lease.readLease(), alive: before, heartbeat: before, lastTick: before });
  runJobs(home, ['profile', 'get']);
  assert.equal(lease.readLease().alive, before, 'a J command did not refresh the liveness field');
  assert.equal(lease.readLease().heartbeat, before);
});

test('a tick that runs for 5 simulated minutes keeps the watcher running, because its timer refreshes the liveness field', async () => {
  reset();
  let t = Date.now();
  let fire = null;
  let stopped = 0;
  const checks = [];
  const tickImpl = async () => {
    for (let i = 0; i < 10; i++) {
      t += 30000; // 30 s of a slow provider, ten times
      fire();
      const st = store.loadState();
      checks.push(lease.watcherStatus(st, t).running);
      if (i === 9) {
        const second = await watcher.runWatcher({ write: (l) => checks.push(l), sleep: async () => {}, clock: () => t, tickImpl: async () => ({ lines: [], stop: false }), maxTicks: 1 });
        checks.push(second.reason);
      }
    }
    return { lines: [], stop: false };
  };
  const r = await watcher.runWatcher({ write: () => {}, sleep: async () => {}, clock: () => t, timer: (fn) => { fire = fn; return () => { stopped++; }; }, tickImpl, maxTicks: 1 });
  assert.equal(r.reason, 'max_ticks');
  assert.deepEqual(checks.filter((c) => typeof c === 'boolean'), Array(10).fill(true), 'running through 5 minutes');
  assert.ok(checks.includes('lease_held'), 'a second J watch exits at once');
  assert.equal(stopped, 1, 'the timer stops with the watcher');
  // without the timer the same 5 minutes would read as stopped: that was the bug
  reset();
  t = Date.now();
  await lease.claimLease({ holder: 'w', pid: process.pid, now: t });
  assert.equal(lease.watcherStatus(store.loadState(), t + 5 * 60000).running, false);
  assert.equal(lease.watcherStatus(store.loadState(), t + 60000).running, true);
});

test('a dead pid is reclaimed, and a live but reused pid with a stale field is reclaimed too', async () => {
  reset();
  const at = (ms) => new Date(Date.now() - ms).toISOString();
  setLease({ holder: 'dead', heartbeat: at(1000), alive: at(1000), pid: 2147483000 });
  assert.equal((await run({ maxTicks: 1 })).reason, 'max_ticks', 'a dead pid with a fresh field');
  setLease({ holder: 'reused', heartbeat: at(10 * 60000), alive: at(10 * 60000), pid: process.pid });
  assert.equal(lease.watcherStatus(store.loadState()).running, false);
  assert.equal((await run({ maxTicks: 1 })).reason, 'max_ticks', 'the pid lives but the field is stale: another process now owns that pid');
  setLease({ holder: 'reused', heartbeat: at(10 * 60000), alive: at(10 * 60000), pid: process.pid });
  assert.equal(runJobs(home, ['arm']).json.armed, true);
  // a live pid with a fresh field is never reclaimed
  setLease({ holder: 'live', heartbeat: at(5000), alive: at(5000), pid: process.pid });
  assert.equal((await run({ maxTicks: 1 })).reason, 'lease_held');
});

test('the CLI: J watch prints one line, exits 0 when work arrives, and a second one exits at once', async () => {
  const { spawn } = await import('node:child_process');
  reset();
  const env = { ...process.env, HOME: home, TENJIN_SKILLS_DIR: process.env.TENJIN_SKILLS_DIR, PATH: '/usr/bin:/bin', JOB_SEARCH_TICK_MS: '200' };
  const child = spawn(process.execPath, [JOBS, 'watch'], { env });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const exited = new Promise((res) => child.on('exit', (code) => res(code)));
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(out.trim(), 'watching; exits when work is due', 'quiet: one line and nothing more');
  store.updateState((s) => { s.jobs[due(7).key] = due(7); });
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 20000))]);
  assert.equal(code, 0);
  assert.equal(lease.readLease(), null, 'the exited watcher released the lease');
  claimAll();
  setLease({ holder: 'other', heartbeat: new Date().toISOString(), alive: new Date().toISOString(), pid: process.pid });
  const b = spawnSync(process.execPath, [JOBS, 'watch'], { encoding: 'utf8', env, timeout: 30000 });
  assert.equal(b.status, 0);
});

test('one path: no Monitor call in the code, and allowed-tools drops Monitor', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.doesNotMatch(/^allowed-tools:.*$/m.exec(skill)[0], /Monitor/);
  const lib = path.join(SKILL, 'scripts', 'lib');
  const code = fs.readdirSync(lib, { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => fs.readFileSync(path.join(lib, f), 'utf8')).join('\n') + fs.readFileSync(path.join(SKILL, 'scripts', 'jobs.mjs'), 'utf8');
  assert.doesNotMatch(code, /Monitor command|--holder|Run this with Monitor/);
});

test('after an update J watch starts without waiting for the notes: they wait for the person\'s turn', async () => {
  reset();
  store.updateState((s) => { s.notesSeen = 0; }); // a state from before the update
  const first = await run({ maxTicks: 1, tickImpl: async () => ({ lines: [], stop: false }) });
  assert.ok(first.out.includes('watching; exits when work is due'), first.out.join('|'));
  assert.match(runJobs(home, ['work']).json.notes, /^What changed in this update:\n- I now answer visa/);
});
