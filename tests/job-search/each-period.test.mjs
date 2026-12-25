import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome, searched } from './helpers/env.mjs';

// Saved and new jobs compete for the places of each round, by score. The model decides about a job the person passed over.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const apply = await import(`${S}apply.mjs`);
const notes = await import(`${S}notes.mjs`);
const { wantsVersion } = await import(`${S}wants.mjs`);

const HOUR = 3600000;
const DAY1 = Date.parse('2026-12-10T10:00:00');
const DAY2 = DAY1 + 24 * HOUR;
const DAY3 = DAY1 + 48 * HOUR;
const empty = { rules: [], lessons: [] };
const rule = (value) => ({ rules: [{ id: 'p', effect: 'period_max', value, words: 'w', date: '2026-12-01' }], lessons: [] });
const profile = { applyMode: 'attended', places: ['Berlin'], search: { role: 'engineer', place: 'Berlin' } };
const auto = { ...profile, applyMode: 'auto_no_new', unattended: { hosts: ['*'] }, referralList: { answeredAt: '2026-12-01T00:00:00.000Z', words: 'none' } };
const key = (n) => `https://boards.greenhouse.io/acme/jobs/${n}`;
const sheet = { hash: 'h', passed: true, eeoMissing: false, fields: [] };
const job = (n, fit, over = {}) => mkJob({ key: key(n), status: 'reviewed', mark: 'fit', fit, company: `Co${n}`, title: `Engineer ${n}`, firstSeen: '2026-12-01T00:00:00Z', ...over });
const stateOf = (jobs, at = DAY1) => { const s = store.emptyState(); for (const j of jobs) s.jobs[j.key] = j; searched(s, 'daily', at); return s; };
const nums = (set) => [...set].map((k) => Number(k.split('/').pop())).sort((a, b) => a - b);
const members = (s, at, overlay = empty, p = profile) => nums(work.roundList(s, p, overlay, at).members);
const bring = (s, at, ns, status = 'apply_ready') => { for (const n of ns) Object.assign(s.jobs[key(n)], { broughtAt: new Date(at).toISOString(), status, ...(status === 'apply_ready' ? { sheet } : {}) }); };
const strong = (n) => Array.from({ length: n }, (_, i) => job(i + 1, 99 - i));

test('the first round has the same number as every later one; a saved number or "as many as possible" changes it', () => {
  const count = (overlay, at) => work.roundList(stateOf(strong(25), at), profile, overlay, at).members.size;
  assert.equal(count(empty, DAY1), 5);
  assert.equal(count(rule(2), DAY1), 2);
  assert.equal(count(rule(15), DAY1), 15);
  assert.equal(count(rule('none'), DAY1), 25);
  const larger = rule({ catchUp: 20, perRound: 5, at: new Date(DAY1).toISOString() });
  assert.deepEqual([count(larger, DAY1), count(larger, DAY2)], [20, 5]);
});

test('a yes to 2 of 5, "none of these" and no answer drop no job', () => {
  for (const answer of ['two', 'none', 'silent']) {
    const s = stateOf(strong(8));
    bring(s, DAY1, [1, 2, 3, 4, 5]);
    if (answer === 'two') for (const n of [1, 2]) { s.approvals[key(n)] = { at: new Date(DAY1 + HOUR).toISOString(), hash: 'h' }; s.jobs[key(n)].status = 'submitted'; }
    if (answer === 'none') work.keepJobs(s, { none: true, words: 'none of these', profile }, DAY1 + HOUR);
    searched(s, 'daily', DAY2);
    const l = work.roundList(s, profile, empty, DAY2);
    const open = Object.values(s.jobs).filter((j) => j.status !== 'submitted');
    assert.equal(open.length, answer === 'two' ? 6 : 8, answer);
    for (const j of open) assert.ok(l.members.has(j.key) || l.strong.some((x) => x.key === j.key), `${answer}: ${j.key} is in the round or saved`);
  }
});

test('the jobs of an open or finished pick of an older version are in the list, by score', () => {
  const at = new Date(DAY1).toISOString();
  for (const pick of [{ status: 'pending', shown: [key(1), key(2)], shownAt: at }, { status: 'done', how: 'picked', shown: [key(1), key(2)], shownAt: at, doneAt: new Date(DAY1 + HOUR).toISOString() }]) {
    const s = stateOf(strong(6), DAY2);
    s.start = { pick };
    assert.deepEqual(members(s, DAY2), [1, 2, 3, 4, 5], pick.status);
  }
});

test('the report gives the count of saved strong jobs only when more are saved than the round brought', () => {
  const report = (n) => {
    store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of strong(n)) s.jobs[j.key] = j; searched(s); });
    return runJobs(home, ['report'], { offline: true }).stdout;
  };
  assert.equal(runJobs(home, ['profile', 'set', JSON.stringify({ ...profile, frequency: 'daily', facts: { first_name: 'Ada' }, resumeText: 'x' })]).code, 0);
  assert.match(report(12), /^more saved \(for you, not the person\): 7 more strong jobs are saved\./m);
  for (const n of [10, 8, 5]) assert.doesNotMatch(report(n), /more saved/, String(n));
  const saved = runJobs(home, ['report', '--saved'], { offline: true });
  assert.equal(saved.code, 0, saved.stdout);
  assert.deepEqual(saved.json.saved, [], 'five strong jobs: the round holds them all');
});

test('a job that was passed over goes to the model with the answers; "not now" steps over it for one period and changes no score', () => {
  const s = stateOf(strong(7));
  bring(s, DAY1, [1, 2], 'reviewed');
  work.keepJobs(s, { keys: [key(2)], words: 'the second one, not the first this week', profile }, DAY1 + HOUR);
  searched(s, 'daily', DAY2);
  const view = work.staleView(s, s.jobs[key(1)], profile, DAY2);
  assert.deepEqual(view.passedOver.answers[0].named, ['Engineer 2 at Co2']);
  assert.equal(view.passedOver.answers[0].words, 'the second one, not the first this week');
  assert.ok(view.passedOver.shownOn);
  work.markStaleCheck(s, [key(1)], profile, { asked: true, now: DAY2 });
  const noShow = work.answerStale(s, [{ key: key(1), stale: false }], [key(1)], empty, profile, DAY2);
  assert.match(noShow.refused[0].why, /"show": true or false/);
  const res = work.answerStale(s, [{ key: key(1), stale: false, show: false, why: 'not this week' }], [key(1)], empty, profile, DAY2);
  assert.deepEqual(res.notNow, [key(1)]);
  assert.deepEqual(members(s, DAY2), [2, 3, 4, 5, 6, 7], 'the named job stays in work and the next five take the places');
  assert.equal(s.jobs[key(1)].fit, 99);
  searched(s, 'daily', DAY3);
  assert.ok(work.staleWaiting(s, profile, empty, DAY3).some((j) => j.key === key(1)), 'asked again in the next period');
});

test('with no answer from the model a passed over job is not brought in that period, and it stays saved', () => {
  const s = stateOf(strong(3));
  bring(s, DAY1, [1], 'reviewed');
  work.keepJobs(s, { none: true, profile }, DAY1 + HOUR);
  searched(s, 'daily', DAY2);
  work.markStaleCheck(s, [key(1)], profile, { asked: true, now: DAY2 });
  assert.deepEqual(members(s, DAY2 + HOUR), [2, 3]);
  assert.equal(s.jobs[key(1)].status, 'reviewed');
});

test('a job found and passed over in this period waits for the model before it goes on; "not now" takes it out', () => {
  const s = stateOf(strong(5).map((j) => ({ ...j, firstSeen: new Date(DAY1).toISOString() })));
  bring(s, DAY1, [1, 2, 3, 4, 5]);
  const held = () => nums(work.staleHeld(s, auto, empty, DAY1 + 2 * HOUR));
  assert.deepEqual(held(), [], 'a job just found is not checked');
  work.keepJobs(s, { keys: [key(1)], words: 'all but the Co2 one', profile: auto }, DAY1 + HOUR);
  assert.deepEqual(held(), [2, 3, 4, 5], 'the job they named goes on, the others wait');
  work.markStaleCheck(s, [2, 3, 4, 5].map(key), auto, { asked: true, now: DAY1 + 2 * HOUR });
  const answers = [2, 3, 4, 5].map((n) => ({ key: key(n), stale: false, show: n !== 2, ...(n === 2 ? { why: 'left out' } : {}) }));
  assert.deepEqual(work.answerStale(s, answers, [2, 3, 4, 5].map(key), empty, auto, DAY1 + 2 * HOUR).notNow, [key(2)]);
  assert.deepEqual(held(), []);
  assert.deepEqual(members(s, DAY1 + 3 * HOUR, empty, auto), [1, 3, 4, 5]);
});

test('after the round is brought, no other job comes before the next period unless the person names it', () => {
  const s = stateOf(strong(5));
  bring(s, DAY1, [1, 2, 3, 4, 5]);
  s.jobs[key(9)] = job(9, 100);
  assert.deepEqual(members(s, DAY1 + HOUR), [1, 2, 3, 4, 5]);
  work.keepJobs(s, { keys: [key(9)], profile }, DAY1 + HOUR);
  assert.deepEqual(members(s, DAY1 + HOUR), [1, 2, 3, 4, 5, 9]);
});

test('a form that waits for a yes gives its place to a stronger new job, and an equal score does not move it', () => {
  const s = stateOf([1, 2, 3, 4, 5].map((n) => job(n, 85 - n)));
  bring(s, DAY1, [1, 2, 3, 4, 5]);
  s.jobs[key(8)] = job(8, 80);
  searched(s, 'daily', DAY2);
  assert.deepEqual(members(s, DAY2), [1, 2, 3, 4, 5], 'equal to the weakest form: it stays');
  s.jobs[key(9)] = job(9, 95);
  assert.deepEqual(members(s, DAY2), [1, 2, 3, 4, 9]);
  assert.equal(s.jobs[key(5)].status, 'apply_ready', 'the form and its answers stay saved');
});

test('jobs with a yes stay in work and take no place from the list', () => {
  const s = stateOf([1, 2, 3, 4, 5].map((n) => job(n, 85 - n)));
  bring(s, DAY1, [1, 2, 3, 4, 5]);
  for (const n of [1, 2, 3, 4, 5]) s.approvals[key(n)] = { at: new Date(DAY1 + HOUR).toISOString(), hash: 'h' };
  s.jobs[key(9)] = job(9, 95);
  searched(s, 'daily', DAY2);
  assert.deepEqual(members(s, DAY2), [1, 2, 3, 4, 5, 9]);
});

test('a form that stopped for the person in an earlier period takes no place and is never moved', () => {
  const s = stateOf([job(1, 90, { status: 'prepared', siteShownAt: new Date(DAY1).toISOString(), broughtAt: new Date(DAY1).toISOString(), sheet }), ...[2, 3, 4, 5, 6, 7].map((n) => job(n, 80 - n))]);
  searched(s, 'daily', DAY2);
  const l = work.roundList(s, profile, empty, DAY2);
  assert.deepEqual(nums(l.theirs), [1]);
  assert.deepEqual(nums(l.members), [2, 3, 4, 5, 6]);
});

test('a job of an old pick is not sent automatically before the update note was shown; a possible one is not sent after it either', () => {
  const s = stateOf([job(1, 90, { status: 'apply_ready', sheet }), job(2, 60, { mark: 'possible', status: 'apply_ready', sheet })]);
  s.start = { pick: { status: 'done', how: 'picked', shown: [key(1), key(2)], shownAt: new Date(DAY1).toISOString(), doneAt: new Date(DAY1).toISOString() } };
  s.notesSeen = notes.OLD_PICK_NOTE - 1;
  for (const j of Object.values(s.jobs)) Object.assign(j, { wantsFor: wantsVersion(auto), placeFit: 'yes', placeFitFor: ['Berlin'], checkedAt: new Date(DAY1 - HOUR).toISOString() });
  const why = (n) => apply.jobFailure({ job: s.jobs[key(n)], state: s, profile: auto, overlay: empty, mode: 'unattended', now: DAY1 });
  assert.equal(why(1), 'update_note');
  s.notesSeen = notes.OLD_PICK_NOTE;
  assert.notEqual(why(1), 'update_note');
  assert.ok(['possible_job', 'score_below_rule'].includes(why(2)), why(2));
  assert.deepEqual(members(s, DAY1, empty, auto), [1]);
});

test('an automatic batch that is open when a new period starts hands out nothing more', () => {
  const s = stateOf([job(1, 90, { status: 'apply_ready', sheet })], DAY2);
  s.batch = { openedAt: new Date(DAY1).toISOString() };
  apply.recordConsent(s, auto, DAY1);
  assert.equal(apply.applyNext({ state: s, profile: auto, overlay: empty, mode: 'unattended', now: DAY2, batchOpen: true, round: work.roundList(s, auto, empty, DAY2) }).refused, 'new_period');
});
