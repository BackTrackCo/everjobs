#!/usr/bin/env node
// Moves the everjobs pin in a checkout of the eververb catalog: `node scripts/pin-catalog.mjs <marketplace.json> <commit sha>`.
// Prints the old sha, a space and the new one when it changed the file, and `unchanged` when the pin was already there.
// Exact checks only: the sha is 40 hex digits, and the plugin entry is the one named everjobs with a github source.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PLUGIN = 'everjobs';
export const REPO = 'BackTrackCo/everjobs';

export function movePin(text, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('the pin is a full commit sha (40 hex digits)');
  const catalog = JSON.parse(text);
  const entry = (catalog.plugins || []).find((p) => p && p.name === PLUGIN);
  if (!entry || !entry.source || typeof entry.source !== 'object' || entry.source.source !== 'github' || String(entry.source.repo).toLowerCase() !== REPO.toLowerCase()) throw new Error(`the catalog has no ${PLUGIN} entry that pins ${REPO}`);
  const old = entry.source.sha || null;
  if (old === sha) return { changed: false, old, text };
  entry.source.sha = sha;
  return { changed: true, old, text: `${JSON.stringify(catalog, null, 2)}\n` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, sha] = process.argv.slice(2);
  if (!file || !sha) { console.error('usage: node scripts/pin-catalog.mjs <marketplace.json> <commit sha>'); process.exit(2); }
  try {
    const r = movePin(fs.readFileSync(file, 'utf8'), sha);
    if (r.changed) fs.writeFileSync(file, r.text);
    console.log(r.changed ? `${r.old || 'none'} ${sha}` : 'unchanged');
  } catch (e) { console.error(`pin-catalog: ${e.message}`); process.exit(1); }
}
