import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ap = await import(`${S}apply.mjs`);
const ss = await import(`${S}searchstate.mjs`);
const report = await import(`${S}report.mjs`);
const NOW = Date.parse('2026-12-14T10:00:00Z');
const five = { rules: [{ id: 'p', effect: 'period_max', value: 5, words: 'five a round', date: '2026-12-01' }], lessons: [] };
const auto = (extra = {}) => ({ applyMode: 'auto_no_new', places: ['Berlin'], unattended: { hosts: ['*'], ...extra } });
const job = (n, fit, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'reviewed', mark: 'fit', fit, company: `Co${n}`, ...over });
const stateOf = (jobs) => { const s = store.emptyState(); for (const j of jobs) s.jobs[j.key] = j; return s; };

test('a floor of the person: a job at or above it counts and is asked about, a job under it does not', () => {
  const p = auto({ minScore: 70 });
  const s = stateOf([job(1, 75), job(2, 65)]);
  assert.equal(ss.fitWaiting(s, p, NOW), 1);
  assert.equal(ss.needOf(s, p, five, NOW).fitWaiting, 1);
  const waiting = (fit) => { const j = job(3, fit, { mark: 'possible', status: 'apply_ready', employerPosting: { url: 'https://x.test/j', confidence: 'exact', source: 'careers_page' }, sheet: { hash: 'h', passed: true, fields: [] }, verifiedAt: new Date(NOW).toISOString() }); return report.renderReport(stateOf([j]), five, { now: NOW, profile: p, short: true }); };
  assert.match(waiting(75), /Need your yes \(1\)/);
  assert.doesNotMatch(waiting(65), /Need your yes/, 'a job under the floor leaves the ask list with no state change');
});

test('minScore 85 holds a fit job at 80 and sends one at 86', () => {
  const p = auto({ minScore: 85 });
  const base = { placeFit: 'yes', ats: 'greenhouse' };
  assert.equal(ap.unattendedRuleFailure({ ...base, ...job(1, 80) }, p, five, NOW), 'score_below_rule');
  assert.equal(ap.unattendedRuleFailure({ ...base, ...job(2, 86) }, p, five, NOW), null);
});
