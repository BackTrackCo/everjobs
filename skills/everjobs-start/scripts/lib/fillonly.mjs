import { companyTitleKey } from './store.mjs';
import { guardExact } from './guards.mjs';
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

// A bot check that stopped this fill (`captcha`, set by `J stop --kind captcha --filled`) stays: a late or repeated `J fill done` is the same
// filled tab, and only the person submits it. The job is filled again only after its sheet changes, which clears `fillReady`.
// `testFill` (apply.mjs isTestFill, read before the handout is cleared) keeps that the fill came from a test fill, so a bot check stop
// after it still makes this form the test form. Without a bot check, a filled fill-only form is not the test form: the person submits it.
export function markFillReady(state, key, now = Date.now(), { testFill = false } = {}) {
  const j = state.jobs[key];
  if (!j) throw new Error(`unknown job: ${key}`);
  j.fillReady = { at: new Date(now).toISOString(), ...(j.fillReady && j.fillReady.captcha ? { captcha: true } : {}), ...(testFill ? { testFill: true } : {}) };
  j.inFlight = null;
  return j.fillReady;
}

// Applied already: submitted, or the skill's own entry in the ledger.
export const alreadyApplied = (state, j) => j.status === 'submitted' || (state.applications || []).some((a) => a.source !== 'import' && a.key === j.key);

// "I submitted it": the job becomes applied. Said again for a job already applied, it changes nothing and returns 'already'. A job past
// its last submit check (`mayAt`) may be going out in Chrome now: nothing is recorded ('sending'), so Chrome's result can still be.
export function markSubmitted(state, key, applyOp, now = Date.now()) {
  const j = state.jobs[key];
  if (j && alreadyApplied(state, j)) return 'already';
  if (j && j.mayAt && ['prepared', 'apply_ready'].includes(j.status)) return 'sending';
  if (!j || !(j.fillReady || j.openedAt)) throw new Error('the job is not filled and waiting, and its page was not opened for you');
  const at = new Date(now).toISOString();
  j.inFlight = null;
  if (j.fillReady) {
    applyOp(state, { op: 'transition', key, to: 'submitted', at });
    j.fillReady = null;
    return;
  }
  // A page the skill opened for the person: applied is recorded on their word, whatever the job's status was.
  j.status = 'submitted';
  j.statusAt = at;
  j.applied = { source: 'person', via: 'open', at };
  state.applications.push({ key: j.key, companyKey: companyTitleKey(j), at, source: 'person' });
}
