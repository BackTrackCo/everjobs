import { guardExact } from './guards.mjs';
// A check on a filled form leaves this application with the person, even if they approved automatic sending.
export function filledCheck(job) {
  if (job.parked?.codePending) return { why: 'email_code', error: 'The application may have gone through. Finish verification in the open Chrome tab and tell me the outcome. Do not submit again.' };
  if (job.fillReady?.captcha) return { why: 'captcha', error: 'Finish the bot check in Chrome, press submit and tell me when it goes through.' };
  if (job.fillReady?.email_code) return { why: 'email_code', error: 'Enter the verification code in the open Chrome tab. Submit only if still needed, then tell me whether it went through.' };
  return null;
}

// Fill-only mode: fill the form, read it back, never submit, leave the tab open for the person.
// Kept as a small separate path, so it is easy to remove. The person chooses it per job (`fillonly <key> on`)
// or with a `fill_only` rule: value true for every job, or a company name.
// The fill_only rules in force, as one string: a rule added after "Submit it now" changes it and ends the lift.
export const fillRulesKey = (overlay) => JSON.stringify(((overlay && overlay.rules) || []).filter((r) => r.effect === 'fill_only').map((r) => r.value).sort());
export function isFillOnly(job, overlay, profile = {}) {
  // A per-job fill-only switch set after the yes always wins (`fillonly <key> on`).
  if (job.fillOnly) return true;
  // "Submit it now" on a filled form (an approval from J ask approval) lifts fill-only for that job, for that exact sheet hash and
  // the fill_only rules that stood when the person said it: a later rule still stops the submit.
  if (job.submitNow && job.sheet && job.submitNow.sheetHash === job.sheet.hash && job.submitNow.fillRules === fillRulesKey(overlay)) return false;
  if (profile.applyMode === 'fill_only') return true;
  for (const r of (overlay && overlay.rules) || []) {
    if (r.effect !== 'fill_only') continue;
    if (r.value === true || r.value === 'all') return true;
  }
  // A company the person named: its exact name, an alias or its domain (guards.mjs). A near match ("Meta" at "Meta Platforms") is not fill-only
  // for sure, so the job waits for the person's yes (apply.mjs) and a name inside a longer one ("Metabase") never matches.
  return guardExact(job, overlay, 'fill_only');
}
