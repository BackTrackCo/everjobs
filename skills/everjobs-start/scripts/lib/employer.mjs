import { boardTarget } from './boards.mjs';
import { isNeverAutomated, isYc } from './platforms.mjs';

const SUFFIXES = ['inc', 'llc', 'ltd', 'limited', 'corp', 'co', 'company', 'plc', 'gmbh', 'ag', 'sa', 'bv', 'oy', 'ab', 'pte'];

// ---- the guess: three candidates, nothing else --------------------------------
export function employerWords(name) {
  const w = String(name).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (w.length > 1 && SUFFIXES.includes(w[w.length - 1])) w.pop();
  return w;
}
export const employerName = (name) => employerWords(name).join(' ');
// One matcher for a company the person excluded: the normalized names are equal, or the words of the rule are whole words, in
// sequence, in the company's normalized name. "Meta" excludes "Meta" and "Meta Platforms", never "Metabase" or "Pacme".
export function companyExcludedBy(company, rule) {
  const c = employerWords(company);
  const r = employerWords(rule);
  if (!c.length || !r.length) return false;
  for (let i = 0; i + r.length <= c.length; i++) if (r.every((w, k) => c[i + k] === w)) return true;
  return false;
}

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
  return { platform, usable, target: boardTarget(usable), yc: platform.some((l) => isYc(l.url)) };
}
