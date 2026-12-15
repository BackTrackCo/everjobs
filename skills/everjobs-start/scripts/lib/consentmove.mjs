import path from 'node:path';
import { readJson, stateDir } from './paths.mjs';
import { loadState, updateState } from './store.mjs';
import { loadOverlay, rulesHash } from './overlay.mjs';
import { limitsOf, loosened } from './apply.mjs';

// Upkeep may move a saved value to its new home (a company the person excluded, from the settings to a rule). That changes the hash that a
// consent is bound to, though the person's limits stay the same, so the consent would fail as `rules_changed` and automatic sending would
// stop with no word. `keepConsentThrough` runs the move and binds a consent that was current before it to the hash after it. A consent that was
// not current before stays as it was. A move that loosens a limit the consent was given under (the positions number, a fill-only rule) is not
// a move of a value, so that consent is not bound again.
const readProfile = () => readJson(path.join(stateDir(), 'profile.json'), {});

export function keepConsentThrough(move) {
  const before = rulesHash(readProfile(), loadOverlay());
  const c0 = loadState().consent || {};
  const was = {
    unattended: Boolean(c0.unattended && c0.unattended.rulesHash === before),
    dryRun: Boolean(c0.dryRun && c0.dryRun.confirmedAt && c0.dryRun.rulesHash === before),
    email: Boolean(c0.email && c0.email.rulesHash === before),
  };
  const out = move();
  const overlay = loadOverlay();
  const after = rulesHash(readProfile(), overlay);
  if (after === before || !(was.unattended || was.dryRun || was.email)) return out;
  updateState((s) => {
    const c = s.consent;
    const limits = limitsOf(overlay);
    if (was.unattended && c.unattended && !loosened(c.unattended.limits, limits)) {
      c.unattended.rulesHash = after;
      c.unattended.limits = limits;
      if (was.dryRun && c.dryRun) c.dryRun.rulesHash = after;
    }
    if (was.email && c.email) c.email.rulesHash = after;
  });
  return out;
}
