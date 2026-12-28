import path from 'node:path';
import { graph } from './graph.mjs';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { withLock } from './store.mjs';
import { guardExact, guardOf, mergeGuards, sameGuard } from './guards.mjs';
import { placesOf } from './profile.mjs';

export const rulesFile = () => path.join(stateDir(), 'rules.json');

export function loadOverlay() {
  return readJson(rulesFile(), { rules: [] });
}
function mutate(fn) {
  return withLock(() => {
    const o = loadOverlay();
    const out = fn(o);
    writeJsonAtomic(rulesFile(), o);
    return out;
  });
}

const normVal = (v) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const SINGLE_EFFECTS = new Set(['remote', 'period_max', 'contact_count', 'notify_quiet_hours', 'notify_off', 'referral_delay_days', 'events_window_days', 'ai_use']);
const TARGET_EFFECTS = new Set(['exclude_company', 'place', 'fill_only']);
function sameRuleSlot(a, b) {
  if (a.effect !== b.effect) return false;
  if (SINGLE_EFFECTS.has(a.effect)) return true;
  if (TARGET_EFFECTS.has(a.effect)) { const ga = guardOf(a); const gb = guardOf(b); return (ga ? normVal(ga.name) : normVal(a.value)) === (gb ? normVal(gb.name) : normVal(b.value)); }
  return false;
}

// The person's rules: their words verbatim, the date, and an effect from the vocabulary. Re-setting the same decision
// replaces the active rule and keeps prior wording in `history`, so preferences stay consolidated rather than append-only.
// The word rules that were code drops. They are gone: the person's words go into the note, and the check judges each job against it.
const MOVED_TO_NOTE = ['exclude_term', 'require_term', 'min_pay', 'employment_type', 'note'];
// A rule of an older version with one of those effects does nothing now. It is never shown as a live rule: one notice line tells
// what to do with it (its words go into the note, then the rule is removed).
export const isOldRule = (r) => Boolean(r) && MOVED_TO_NOTE.includes(r.effect);
export const liveRules = (overlay) => ((overlay && overlay.rules) || []).filter((r) => !isOldRule(r));
export function oldRulesNotice(overlay) {
  const old = ((overlay && overlay.rules) || []).filter(isOldRule);
  if (!old.length) return null;
  return `Old rules the skill no longer applies (it drops no job for them): ${old.map((r) => `"${r.words}" (${r.id})`).join('; ')}. Put their words into the note with J prefs set --file <file>, then remove each with J rules remove <id>. Until then a job can be marked fit against those words.`;
}
export function addRule({ effect, value = null, words, date }) {
  if (MOVED_TO_NOTE.includes(effect)) throw new Error(`${effect} is no longer a rule: code does not match words in a posting. Say it in the person's note (J prefs set --file <file>); the check reads the note with each job`);
  if (!graph().ruleEffects.includes(effect)) throw new Error(`rule effect not in the vocabulary: ${effect}`);
  if (!words || !String(words).trim()) throw new Error('a rule keeps the words the person said');
  // A company guard names its company: a text, or {name, aliases, domains} (guards.mjs). The model resolves it once, here, and says it back.
  if (['exclude_company', 'fill_only'].includes(effect) && value !== true && value !== 'all' && !guardOf({ value })) throw new Error(`${effect} names a company: --value "<its exact name>" with --aliases "<other names>" and --domain <its site>${effect === 'fill_only' ? ', or true for every job' : ''}`);
  // Whether to tick a box that says the person did not use AI (sheet.mjs aiUseOf): only these two answers.
  if (effect === 'ai_use' && !['always', 'never'].includes(value)) throw new Error('ai_use is "always" or "never": whether to tick a box that says the person did not use AI');
  if (effect === 'contact_count' && !(value === 'all' || (Number.isInteger(Number(value)) && Number(value) > 0))) throw new Error('contact_count is a whole number of jobs, or "all"');
  if (effect === 'period_max') {
    const whole = (n) => Number.isInteger(Number(n)) && Number(n) > 0;
    const ok = value === 'none' || whole(value) || (value && typeof value === 'object' && (value.catchUp === undefined || value.catchUp === null || whole(value.catchUp)) && ((value.perRound === undefined && value.perDay === undefined) || [value.perRound, value.perDay].every((x) => x === undefined || x === 'none' || whole(x))));
    if (!ok) throw new Error('period_max is a whole number of positions, "none" for no limit, or {catchUp, perRound}, the number for each round');
  }
  const today = date || new Date().toISOString().slice(0, 10);
  return mutate((o) => {
    // A company guard that names a company already guarded is that rule, resolved further: one rule keeps its name, and gains the rest.
    if (['exclude_company', 'fill_only'].includes(effect) && guardOf({ value })) {
      const inc = guardOf({ value });
      const old = (o.rules || []).find((r) => r.effect === effect && guardOf(r) && sameGuard(guardOf(r), inc));
      if (old) value = mergeGuards(guardOf(old), inc);
    }
    const candidate = { effect, value, words: String(words) };
    const prior = [];
    const kept = [];
    for (const r of o.rules || []) {
      if (sameRuleSlot(r, candidate)) prior.push(r);
      else kept.push(r);
    }
    const history = prior.flatMap((p) => [
      ...(Array.isArray(p.history) ? p.history : []),
      { words: p.words, value: p.value, date: p.date, replacedAt: today },
    ]).slice(-20);
    const rule = {
      id: `r${Date.now().toString(36)}${kept.length}`,
      effect,
      value,
      words: String(words),
      date: today,
      ...(history.length ? { history } : {}),
    };
    kept.push(rule);
    o.rules = kept;
    return rule;
  });
}
export function removeRule(id) {
  return mutate((o) => {
    const n = o.rules.length;
    o.rules = o.rules.filter((r) => r.id !== id);
    return n - o.rules.length;
  });
}

// Rules take effect on a job. Returns drops (code removes) and warnings. The one drop is a company the person named, on an exact match of the
// name, an alias or the domain (guards.mjs). A near match is never dropped: it waits for the person's yes. Words in a posting, pay and job type
// are judged by the check.
export function applyRulesToJob(job, overlay, now = Date.now()) {
  const drops = [];
  const warnings = [];
  for (const r of (overlay && overlay.rules) || []) {
    if (r.effect === 'exclude_company' && guardExact(job, { rules: [r] }, 'exclude_company')) drops.push(`rule:exclude_company:${r.id}`);
  }
  return { drops, warnings };
}

export function effectiveProfile(profile, overlay) {
  const p = { ...profile, places: [...placesOf(profile)] };
  for (const r of overlay.rules || []) {
    if (r.effect === 'place' && r.value) p.places.push(String(r.value));
  }
  return p;
}

export function ruleValue(overlay, effect) {
  const r = (overlay.rules || []).filter((x) => x.effect === effect).pop();
  return r ? r.value : undefined;
}

export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
