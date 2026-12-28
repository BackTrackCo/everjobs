import fs from 'node:fs';
import { NEVER_HOSTS } from './sites.mjs';

let cached;
export function graph() {
  cached ||= { ...JSON.parse(fs.readFileSync(new URL('../../graph.json', import.meta.url), 'utf8')), neverHosts: NEVER_HOSTS };
  return cached;
}
