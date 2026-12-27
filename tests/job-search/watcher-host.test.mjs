import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { JOBS, mkJob, runJobs, tmpHome } from './helpers/env.mjs';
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
    const early = await Promise.race([b.then(() => true), new Promise((r) => setTimeout(() => r(false), 300))]); // B's claim lands now unless it waits for A's step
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

test('the CLI: J watch prints one line, exits 0 when work arrives, and a second one exits at once', async (t) => {
  const { spawn } = await import('node:child_process');
  reset();
  const env = { ...process.env, HOME: home, TENJIN_SKILLS_DIR: process.env.TENJIN_SKILLS_DIR, PATH: '/usr/bin:/bin', JOB_SEARCH_TICK_MS: '200' };
  const child = spawn(process.execPath, [JOBS, 'watch'], { env });
  t.after(() => child.kill());
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const exited = new Promise((res) => child.on('exit', (code) => res(code)));
  for (let i = 0; i < 500 && !out; i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 400)); // two ticks
  assert.equal(out.trim(), 'watching; exits when work is due', 'quiet: one line and nothing more');
  store.updateState((s) => { s.jobs[due(7).key] = due(7); });
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 20000).unref())]);
  assert.equal(code, 0);
  assert.equal(lease.readLease(), null, 'the exited watcher released the lease');
  claimAll();
  setLease({ holder: 'other', heartbeat: new Date().toISOString(), alive: new Date().toISOString(), pid: process.pid });
  const b = spawnSync(process.execPath, [JOBS, 'watch'], { encoding: 'utf8', env, timeout: 30000 });
  assert.equal(b.status, 0);
});
