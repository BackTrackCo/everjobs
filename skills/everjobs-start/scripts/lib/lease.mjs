import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { withLock } from './store.mjs';

// The lease belongs to the session. It has its own file, run/watcher.json, so the watcher's refreshes never rewrite state.json or wait for
// its lock. The watcher records its process id and refreshes one liveness field, `alive`, from a
// timer that runs through long ticks (a tick can last minutes: slow providers, timeouts), so a working watcher never looks
// stopped. Only the watcher writes `alive`; J commands never do. A watcher is running when its pid lives and `alive` is
// fresh; the lease is reclaimed only when the pid is dead or `alive` is older than twice the tick interval (a reused pid
// with a stale field counts as dead).
export const TICK_MS = 60_000;
export const ALIVE_MS = 30_000; // the liveness timer
export const STALE_MS = 2 * TICK_MS;

export const pidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
// A lease with no recorded pid counts as alive while its heartbeat is fresh.
const aliveAt = (l) => Date.parse(l.alive || l.heartbeat);
export const leaseFresh = (lease, now) => Boolean(lease && now - aliveAt(lease) < STALE_MS && (lease.pid === undefined || lease.pid === null || pidAlive(lease.pid)));

const leaseFile = () => path.join(stateDir(), 'run', 'watcher.json');
// The version before kept the lease in state.json (`state.lease`), and its watcher refreshes it there until it hands over to this version
// at its next tick. Until the next watcher of this version drops it (runWatcher), that lease counts, so no J command says the
// watcher stopped and no second watcher starts.
export const readLease = (state) => readJson(leaseFile(), null) || (state && state.lease) || null;

// Two watchers that start at once take turns on the state lock, held only for this small file.
export function claimLease({ holder = crypto.randomBytes(6).toString('hex'), pid = null, now = Date.now() } = {}) {
  return withLock(() => {
    const cur = readLease();
    if (leaseFresh(cur, now) && cur.holder !== holder) return { ok: false, heldBy: cur.holder, since: cur.heartbeat };
    const at = new Date(now).toISOString();
    writeJsonAtomic(leaseFile(), { holder, heartbeat: at, pid, alive: at, lastTick: at });
    return { ok: true, holder };
  });
}

// Only the holder writes its lease after the claim, so a refresh takes no lock. The write is a temp file and a rename: a reader sees a whole file.
function refresh(holder, fields) {
  const l = readLease();
  if (!l || l.holder !== holder) return false;
  writeJsonAtomic(leaseFile(), { ...l, ...fields });
  return true;
}

export function heartbeat(holder, now = Date.now()) {
  const at = new Date(now).toISOString();
  return refresh(holder, { heartbeat: at, alive: at, lastTick: at });
}

export function releaseLease(holder) {
  const l = readLease();
  if (l && l.holder === holder) fs.rmSync(leaseFile(), { force: true });
}

// Is a watcher running? Its process lives and its last tick is recent. `state` is the caller's state, for a lease of the version before.
export function watcherStatus(state, now = Date.now()) {
  const l = readLease(state);
  if (!l) return { running: false, why: 'no watcher' };
  if (l.pid !== undefined && l.pid !== null && !pidAlive(l.pid)) return { running: false, why: 'its process is gone' };
  if (now - aliveAt(l) > STALE_MS) return { running: false, why: 'its liveness field is stale' };
  return { running: true, pid: l.pid || null, holder: l.holder };
}

// The liveness timer's write: the watcher only.
export function beat(holder, now = Date.now()) {
  return refresh(holder, { alive: new Date(now).toISOString() });
}
