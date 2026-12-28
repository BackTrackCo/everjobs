// Loaded into the command under test. It does nothing unless the seller's file asks for a fault.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const scene = process.env.FAKE_SELLER && fs.existsSync(process.env.FAKE_SELLER) ? JSON.parse(fs.readFileSync(process.env.FAKE_SELLER, 'utf8')) : {};
// the process dies right after the paid answer reached the disk
if (scene.fault === 'crash_after_keep') {
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => { rename(from, to); if (String(to).includes(path.join('paid', 'pending'))) process.exit(9); };
}
if (scene.fault === 'short_waits') {
  const { TIMEOUTS } = await import(pathToFileURL(scene.router));
  Object.assign(TIMEOUTS, { run: 300, shutdown: 300 });
}
