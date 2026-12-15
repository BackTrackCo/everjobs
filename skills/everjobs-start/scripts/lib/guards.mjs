import { employerName, companyExcludedBy } from './employer.mjs';
import { hostOf } from './platforms.mjs';

// The guards of a company the person named: an exclude_company rule (never apply there) and a fill_only rule with a company (fill, never
// submit there). One home for each: the rule in rules.json. The model resolves the company once, when the rule is saved, into its exact
// name, its aliases and its domain, and everjobs says that back. Code then matches exactly:
//   exact: the job's company is the name or an alias (compared as normalized names), or its employer website is the domain.
//   near:  the saved name is whole words inside the job's company name ("Meta" in "Meta Platforms", never "Metabase"). A near match is
//          not the person's company for sure, so the job waits for the person's yes. The hold never expires.
// A rule saved as plain text (an older setup, or the person's words not resolved yet) has only a name, so it matches the same way on that name.
export const GUARD_EFFECTS = ['exclude_company', 'fill_only'];
const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]).map((x) => String(x).trim()).filter(Boolean);
const siteOf = (s) => { const h = hostOf(/^https?:/i.test(String(s || '')) ? String(s) : `https://${s}`); return h ? h.replace(/^www\./, '') : ''; };

// The company a rule names, in one shape. A fill-only rule for every job (true or "all") names no company.
export function guardOf(rule) {
  const v = rule && rule.value;
  if (v === true || v === 'all') return null;
  if (typeof v === 'string') return v.trim() ? { name: v.trim(), aliases: [], domains: [], notCovered: [] } : null;
  if (v && typeof v === 'object' && typeof v.name === 'string' && v.name.trim()) return { name: v.name.trim(), aliases: list(v.aliases), domains: list(v.domains !== undefined ? v.domains : v.domain).map(siteOf).filter(Boolean), notCovered: list(v.notCovered) };
  return null;
}
export const isResolved = (rule) => Boolean(rule && rule.value && typeof rule.value === 'object' && !Array.isArray(rule.value));

// The names a guard answers to, normalized.
export const guardNames = (g) => [g.name, ...g.aliases].map(employerName).filter(Boolean);
// A saved guard that an incoming one is the same company as: they share a name or an alias. Resolving "Meta" as "Meta Platforms" finds the rule
// for "Meta", so it is one rule, never two.
export const sameGuard = (a, b) => { const x = guardNames(a); return guardNames(b).some((n) => x.includes(n)); };
// The saved guard keeps its name (the consent is bound to it), and gains the other name as an alias, the aliases, the sites and the companies
// the person said are another company.
export function mergeGuards(old, incoming) {
  const uniq = (a) => [...new Set(a)];
  const keep = employerName(old.name);
  return {
    name: old.name,
    aliases: uniq([...old.aliases, ...(employerName(incoming.name) === keep ? [] : [incoming.name]), ...incoming.aliases]).filter((a) => employerName(a) !== keep),
    domains: uniq([...old.domains, ...incoming.domains]),
    notCovered: uniq([...(old.notCovered || []), ...(incoming.notCovered || [])]),
  };
}

// 'exact', 'near' or null for one company against one guard.
export function guardMatch(job, guard) {
  if (!guard) return null;
  const co = employerName(job.company);
  if (!co) return null;
  // A company the person said is another company than the guard's: never matched by it.
  if ((guard.notCovered || []).map(employerName).includes(co)) return null;
  const names = [guard.name, ...guard.aliases].map(employerName).filter(Boolean);
  if (names.includes(co)) return 'exact';
  const site = siteOf(job.employerWebsite || '');
  if (site && guard.domains.includes(site)) return 'exact';
  if (names.some((n) => companyExcludedBy(job.company, n))) return 'near';
  return null;
}

// Every guard of an effect that this job's company matches, with how it matches.
export function guardHits(job, overlay, effect) {
  const hits = [];
  for (const r of ((overlay && overlay.rules) || [])) {
    if (r.effect !== effect) continue;
    const m = guardMatch(job, guardOf(r));
    if (m) hits.push({ rule: r, match: m });
  }
  return hits;
}
export const guardExact = (job, overlay, effect) => guardHits(job, overlay, effect).some((h) => h.match === 'exact');
// A near match and no exact one: the person's yes decides, in every mode.
export const guardNear = (job, overlay, effect) => {
  const hits = guardHits(job, overlay, effect);
  return !hits.some((h) => h.match === 'exact') && hits.some((h) => h.match === 'near');
};
// One near hold of either guard, for the line that tells the person why the job waits.
export function nearLine(job, overlay) {
  for (const effect of GUARD_EFFECTS) {
    const hit = guardHits(job, overlay, effect).find((h) => h.match === 'near');
    if (hit && !guardExact(job, overlay, effect)) {
      const g = guardOf(hit.rule);
      return `${job.company} may be ${g.name}, which you ${effect === 'exclude_company' ? 'asked me never to apply to' : 'asked me to only fill, never submit'}: it waits for your yes`;
    }
  }
  return null;
}
// What everjobs says back after it saves a guard: the exact name and the domain, in plain words.
export function guardSay(rule) {
  const g = guardOf(rule);
  if (!g) return null;
  const also = [...g.aliases.map((a) => a), ...g.domains].filter(Boolean);
  const target = `${g.name}${also.length ? ` (${also.join(', ')})` : ''}`;
  return rule.effect === 'exclude_company' ? `I'll never apply to ${target}. A company with a similar name waits for your yes.` : `I'll only fill the forms at ${target}, and you press submit. A company with a similar name waits for your yes.`;
}
