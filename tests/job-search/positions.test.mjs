import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const money = await import('../../skills/everjobs-start/scripts/lib/money.mjs');
const q = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
const modes = await import('../../skills/everjobs-start/scripts/lib/modes.mjs');
const { graph } = await import('../../skills/everjobs-start/scripts/lib/graph.mjs');
const { wantsVersion } = await import('../../skills/everjobs-start/scripts/lib/wants.mjs');
const rec = graph().search.recommended;
const NOW = Date.parse('2026-11-23T12:00:00');
const empty = { rules: [], lessons: [] };
const rule = (value) => ({ rules: [{ id: 'r', effect: 'period_max', value, words: 'x', date: '2026-11-23' }], lessons: [] });
const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, places: ['Berlin'], search: { role: 'engineer' } };

// ---- the count holds the extra jobs for the next period and drops none --------------
const readyJobs = (n) => Array.from({ length: n }, (_, i) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${200 + i}`, status: 'apply_ready', fit: 90 - i, action: 'send', sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] } }));
const stateOf = (jobs) => { const s = store.emptyState(); for (const j of jobs) s.jobs[j.key] = j; return s; };

test('a named no limit lifts the limit; no rule is the default of graph.json', () => {
  const s = stateOf(readyJobs(25));
  s.start = { firstAt: new Date(NOW).toISOString() };
  assert.equal(work.buildWorkList(s, empty, NOW, profile).items.filter((i) => i.reason === 'apply_ready').length, rec.first);
  for (const o of [rule('none')]) {
    const wl = work.buildWorkList(s, o, NOW, profile);
    assert.equal(wl.items.filter((i) => i.reason === 'apply_ready').length, 25);
    assert.equal(wl.heldForPeriod, 0);
  }
  assert.equal(ap.periodLimit(empty, { now: NOW, startAt: NOW }), rec.first);
  assert.equal(ap.periodLimit(rule('none')), null);
  assert.equal(ap.periodLimit(rule(10)), 10);
});

test('a number for now only leaves the number for later rounds as it was', () => {
  const J = (...a) => runJobs(home, a);
  const later = () => { const { value } = J('rules').json.find((x) => x.effect === 'period_max'); return [value.catchUp, value.perRound]; };
  const now = (n) => assert.equal(J('start', 'record', '--catch-up', n).code, 0);
  now('6');
  assert.deepEqual(later(), [6, rec.perRound], 'none saved: the default');
  J('start', 'record', '--per-round', '12');
  now('8');
  assert.deepEqual(later(), [8, 12], 'the number they named');
  J('start', 'record', '--no-limit');
  now('9');
  assert.deepEqual(later(), [9, 'none'], 'no limit, because they said so');
});

test('auto: the count limits the applications of one period; the rest wait and none is dropped', () => {
  const jobs = readyJobs(4);
  const s = stateOf(jobs);
  const auto = { ...profile, applyMode: 'auto_no_new', frequency: 'daily' };
  ap.recordConsent(s, auto, NOW);
  s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date(NOW).toISOString() };
  const next = (o) => ap.applyNext({ state: s, profile: auto, overlay: o, now: NOW, batchOpen: true });
  for (const j of jobs) Object.assign(j, { fit: 90, wantsFor: wantsVersion(auto) });
  const o = rule(2);
  for (let i = 0; i < 2; i++) {
    const r = next(o);
    assert.ok(r.handout, `handout ${i} ${JSON.stringify(r)}`);
    s.handouts.push({ key: r.handout.key, at: new Date(NOW).toISOString(), counted: r.handout.submit });
    s.jobs[r.handout.key].status = 'submitted';
  }
  const third = next(o);
  assert.deepEqual([third.handout, third.queue.map((q) => q.reason)], [null, ['period_max', 'period_max']]);
  assert.equal(Object.values(s.jobs).filter((j) => j.status === 'apply_ready').length, 2, 'the rest are waiting, not dropped');
  const later = ap.applyNext({ state: s, profile: auto, overlay: o, now: NOW + 24 * 3600000, batchOpen: true });
  assert.ok(later.handout, 'the next period');
  assert.ok(ap.applyNext({ state: s, profile: auto, overlay: empty, now: NOW, batchOpen: true }).handout, 'no rule, no limit');
});

const autoState = (jobs) => {
  const s = stateOf(jobs);
  const auto = { ...profile, applyMode: 'auto_no_new', frequency: 'daily' };
  ap.recordConsent(s, auto, NOW);
  s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date(NOW).toISOString() };
  return { s, auto };
};
const at = (ms) => new Date(ms).toISOString();
const DAY = 24 * 3600000;

test('auto: the forms that go out on their own are limited by what was sent, not by what was brought', () => {
  const { s, auto } = autoState(readyJobs(6));
  const due = (now = NOW) => work.buildWorkList(s, rule(3), now, auto).items.filter((i) => i.reason === 'apply_ready').map((i) => i.key.slice(-3));
  const first = work.buildWorkList(s, rule(3), NOW, auto);
  assert.deepEqual([due(), first.heldForPeriod], [['200', '201', '202'], 3]);
  // two of the three stop on something only the person can do: their places go to the next best ones
  const job = (n) => s.jobs[`https://boards.greenhouse.io/acme/jobs/${n}`];
  for (const n of [200, 201]) job(n).parked = { reasons: ['captcha'] };
  assert.deepEqual(due(), ['202', '203', '204']);
  // the round sent its three: nothing is due until the next period
  for (const n of [202, 203, 204]) { job(n).status = 'submitted'; s.handouts.push({ key: job(n).key, at: at(NOW), counted: true }); }
  assert.deepEqual(due(), []);
  assert.deepEqual(due(NOW + DAY), ['205']);
});
