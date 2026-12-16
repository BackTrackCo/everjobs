import path from 'node:path';
import { readJson, stateDir } from './paths.mjs';
import { loadState, updateState } from './store.mjs';
import { isOldRule, loadOverlay, rulesHash } from './overlay.mjs';
import { consentStatus, limitsOf } from './apply.mjs';
import { guardOf } from './guards.mjs';

// Upkeep may move a saved value to its new home (a company the person excluded, from the settings to a rule). That changes the hash that a
// consent is bound to, though the person's limits stay the same, so the consent would fail as `rules_changed` and automatic sending would
// stop with no word. `keepConsentThrough` runs the move and binds a consent that was current before it to the hash after it. A consent that was
// not current before stays as it was. The consent is bound again only when the effective send limits are the same before and after the move.
// A move that widens any of them is not a move of a value, so the consent fails as it does without this wrapper.
const readProfile = () => readJson(path.join(stateDir(), 'profile.json'), {});

// The effective send limits, which a consent covers (rulesHash and limitsOf): the companies never applied to (the exclude_company rules and the
// old `unattended.excludeCompanies`, by name), the fill-only companies, the positions number and catch-up, and every other value of
// `profile.unattended` (the score floor, the hosts, the roles, the places, remote, the level words), plus every other rule the hash reads.
const norm = (v) => String(v).toLowerCase().replace(/\s+/g, ' ').trim();
export function effectiveLimits(profile, overlay) {
  // A saved floor of 0 only asks about every fit job: what goes out by itself is the same as with no floor, so the upkeep item that removes it keeps the consent.
  const { excludeCompanies = [], minScore, ...rest } = (profile && profile.unattended) || {};
  const unattended = minScore === 0 ? rest : { ...rest, minScore };
  const rules = (overlay.rules || []);
  const name = (r) => { const g = guardOf(r); return norm(g ? g.name : r.value); };
  const excluded = [...new Set([...excludeCompanies.map(norm), ...rules.filter((r) => r.effect === 'exclude_company').map(name)])].sort();
  const l = limitsOf(overlay);
  // An old rule does nothing now (nothing applies it now), so it is no limit: removing one keeps the consent.
  const other = rules.filter((r) => !isOldRule(r) && !['exclude_company', 'period_max', 'notify_quiet_hours', 'notify_off', 'contact_count', 'fill_only', 'referral_delay_days', 'events_window_days'].includes(r.effect)).map((r) => [r.effect, r.value]);
  return JSON.stringify({ excluded, fillOnly: [...l.fillOnly].sort(), periodMax: l.periodMax, catchUp: l.catchUp, unattended, other });
}

export function keepConsentThrough(move) {
  const before = rulesHash(readProfile(), loadOverlay());
  const limitsBefore = effectiveLimits(readProfile(), loadOverlay());
  const c0 = loadState().consent || {};
  const was = {
    // Current means the whole status is ok: a consent that a looser limit already failed is never bound again by code.
    unattended: Boolean(c0.unattended) && consentStatus({ consent: c0 }, readProfile(), loadOverlay()).ok,
    dryRun: Boolean(c0.dryRun && c0.dryRun.confirmedAt && c0.dryRun.rulesHash === before),
    email: Boolean(c0.email && c0.email.rulesHash === before),
  };
  const out = move();
  const overlay = loadOverlay();
  const after = rulesHash(readProfile(), overlay);
  if (after === before || !(was.unattended || was.dryRun || was.email)) return out;
  if (effectiveLimits(readProfile(), overlay) !== limitsBefore) return out; // a limit differs: the consent is not bound again
  updateState((s) => {
    const c = s.consent;
    const limits = limitsOf(overlay);
    if (was.unattended && c.unattended) {
      c.unattended.rulesHash = after;
      c.unattended.limits = limits;
      if (was.dryRun && c.dryRun) c.dryRun.rulesHash = after;
    }
    if (was.email && c.email) c.email.rulesHash = after;
  });
  return out;
}
