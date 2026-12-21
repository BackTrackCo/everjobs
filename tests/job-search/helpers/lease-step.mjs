// Child process for the lease race tests: one watcher's step on the lease, printed as JSON. `claim` writes `claiming` in the signal folder
// just before it claims. `heartbeat` and `release` stop between the holder check and the rename or delete of run/watcher.json, as a
// watcher paused there would: they write `paused` and wait for `go`, at most 30 s, so a failed test leaves no process behind.
import fs from 'node:fs';
import path from 'node:path';
import { claimLease, heartbeat, releaseLease } from '../../../skills/everjobs-start/scripts/lib/lease.mjs';
import { stateDir } from '../../../skills/everjobs-start/scripts/lib/paths.mjs';

const [step, holder, arg, signals] = process.argv.slice(2);
const file = path.join(stateDir(), 'run', 'watcher.json');
const wait = new Int32Array(new SharedArrayBuffer(4));
const pauseAt = (orig, i) => function (...args) {
  if (args[i] === file) {
    fs.writeFileSync(path.join(signals, 'paused'), '');
    const end = Date.now() + 30_000;
    while (!fs.existsSync(path.join(signals, 'go')) && Date.now() < end) Atomics.wait(wait, 0, 0, 10);
  }
  return orig.apply(this, args);
};
let r;
if (step === 'claim') {
  fs.writeFileSync(path.join(signals, 'claiming'), '');
  r = claimLease({ holder, pid: Number(arg) });
} else {
  fs.renameSync = pauseAt(fs.renameSync, 1);
  fs.rmSync = pauseAt(fs.rmSync, 0);
  r = step === 'heartbeat' ? heartbeat(holder, Number(arg)) : releaseLease(holder);
}
process.stdout.write(JSON.stringify(r ?? null));
