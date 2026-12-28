import { boardTarget } from './boards.mjs';
import { isNeverAutomated } from './platforms.mjs';

const SUFFIXES = ['inc', 'llc', 'ltd', 'limited', 'corp', 'co', 'company', 'plc', 'gmbh', 'ag', 'sa', 'bv', 'oy', 'ab', 'pte'];

// ---- the guess: three candidates, nothing else --------------------------------
export function employerWords(name) {
  const w = String(name).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (w.length > 1 && SUFFIXES.includes(w[w.length - 1])) w.pop();
  return w;
}
export const employerName = (name) => employerWords(name).join(' ');
const SECOND_LEVEL = ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'];
export function websiteLabel(site) {
  if (!site) return null;
  let host = String(site).trim().toLowerCase();
  try {
    host = new URL(/^https?:\/\//.test(host) ? host : `https://${host}`).hostname;
  } catch {
    return null;
  }
  const parts = host.replace(/^www\./, '').split('.');
  if (parts.length < 2) return null;
  const label = parts.length >= 3 && SECOND_LEVEL.includes(parts[parts.length - 2]) ? parts[parts.length - 3] : parts[parts.length - 2];
  return /^[a-z0-9-]+$/.test(label) ? label : null;
}

export function candidates(name, website) {
  const w = employerWords(name);
  const list = [w.join(''), w.join('-'), websiteLabel(website)].filter((x) => x && /^[a-z0-9-]+$/.test(x));
  return [...new Set(list)];
}

// Step 1 and the sorting of links: platform links are never used, a board pattern is exact.
export function classifyLinks(links) {
  const platform = links.filter((l) => isNeverAutomated(l.url));
  const usable = links.filter((l) => !isNeverAutomated(l.url));
  return { platform, usable, target: boardTarget(usable) };
}
