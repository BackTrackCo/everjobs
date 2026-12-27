// The model chooses the time of the next search and what a round brings: the saved time, the numbers, and a state from before.
process.env.TZ = 'Europe/Berlin';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, noReferrals, runJobs, tmpHome, wantsNow } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const wake = await import(`${S}wake.mjs`);
const schedule = await import(`${S}schedule.mjs`);
const apply = await import(`${S}apply.mjs`);
const round = await import(`${S}round.mjs`);
const sets = await import(`${S}sets.mjs`);
const searchstate = await import(`${S}searchstate.mjs`);

const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const J = (...a) => runJobs(home, a);
const HOUR = 3600000;
const DAY = 24 * HOUR;
const at = (s) => schedule.timeOfLocal(s);
const local = (ms) => schedule.localTime(ms);
const NOW = at('2026-11-23T12:10'); // a Monday
const role = { search: { role: 'engineer' }, places: ['Berlin'] };
const reset = (profile = {}, jobs = []) => {
  fs.rmSync(path.join(dir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify({ updates: false, ...role, ...profile }));
  noReferrals();
};
const profile = () => JSON.parse(fs.readFileSync(path.join(dir(), 'profile.json'), 'utf8'));
const searched = (ms, over = {}) => store.updateState((s) => { s.tenjin = { status: 'missing' }; s.routed.lastSearchAt = new Date(ms).toISOString(); Object.assign(s, over); });
const searchDue = (now) => work.buildWorkList(store.loadState(), { rules: [], lessons: [] }, now, profile()).items.some((i) => i.reason === 'search_due');
const rules = (value, over = {}) => ({ rules: [{ id: 'r', effect: 'period_max', value, words: 'w', date: '2026-11-23', ...over }], lessons: [] });

test('no saved time: a state that never searched is due at once, and after a search the next one is the next day', () => {
  reset();
  assert.equal(searchDue(NOW), true);
  searched(NOW);
  assert.equal(searchDue(NOW + 11 * HOUR), false);
  assert.equal(searchDue(at('2026-11-24T00:00')), true);
  // code names no alarm time for a search the model has not chosen yet
  const due = wake.earliestDue(store.loadState(), profile(), { rules: [], lessons: [] }, NOW);
  assert.ok(!due || !/search/i.test(due.why), JSON.stringify(due));
});

test('a saved time decides: not before it, due from it, also a late one and after several days asleep', () => {
  reset();
  searched(NOW, { wake: { search: '2026-11-25T09:00' } });
  assert.equal(searchDue(at('2026-11-24T23:00')), false, 'a later time than the next day is the model’s own');
  assert.equal(searchDue(at('2026-11-25T08:57')), false);
  assert.equal(searchDue(at('2026-11-25T09:00')), true);
  // slept over several missed times: one search item, due at once
  const items = work.buildWorkList(store.loadState(), { rules: [], lessons: [] }, at('2026-11-30T18:00'), profile()).items;
  assert.equal(items.filter((i) => i.reason === 'search_due').length, 1);
  // once a search ran at or after it, the saved time is used up
  searched(at('2026-11-30T18:30'));
  assert.equal(searchDue(at('2026-11-30T23:00')), false);
  assert.equal(searchDue(at('2026-12-01T00:00')), true);
});

test('none: no search until the person asks', () => {
  reset();
  searched(NOW, { wake: { search: 'none' } });
  assert.equal(searchDue(NOW + 40 * DAY), false);
  assert.equal(schedule.plannedSearch(store.loadState()), 'none');
});

test('summer time: the next day is the next local day', () => {
  reset({ sweepHour: 7 });
  searched(at('2027-03-27T09:00'));
  assert.equal(local(schedule.searchDueAt(store.loadState(), profile())), '2027-03-28T07:00');
  assert.equal(schedule.dayStart(at('2027-03-28T12:00')), at('2027-03-28T00:00'));
  assert.equal(local(schedule.dayAfter(at('2027-10-30T12:00'), 1)), '2027-10-31T00:00');
});

test('with no time chosen, a saved interval shorter than a day keeps its pace and a longer one does not put a search off', () => {
  for (const [frequency, next] of [['daily', '2026-11-24T00:00'], ['twice_daily', '2026-11-24T00:10'], ['weekly', '2026-11-24T00:00'], ['every_180m', '2026-11-23T15:10'], ['every_4320m', '2026-11-24T00:00']]) {
    reset({ frequency });
    searched(NOW, { wake: { next: '2026-11-23T14:00', why: 'w', taskId: 't', at: new Date(NOW).toISOString() } });
    assert.equal(local(schedule.searchDueAt(store.loadState(), profile())), next, frequency);
  }
});

test('a number the person saved is the most for a day, or a week, never more than they said', () => {
  const max = (value, frequency, over) => (apply.personLimit(rules(value, over), { profile: { frequency }, now: NOW }) || {});
  assert.deepEqual([max({ catchUp: 20, perRound: 5 }, 'daily').max, max(5, 'every_180m').max, max(5, 'weekly').max], [5, 40, 5]);
  assert.deepEqual([max(5, 'every_4320m').max, max(5, 'every_4320m').per], [11, 'week']);
  assert.deepEqual([max(5, 'every_43200m').max, max(5, 'every_43200m').per], [5, 'interval']);
  assert.equal(max('none', 'daily').max, undefined);
  assert.equal(apply.personLimit({ rules: [] }, { profile: {}, now: NOW }), null);
  // the number they gave for the first round counts on that day only
  assert.equal(max({ catchUp: 20, perRound: 5, at: new Date(NOW).toISOString() }, 'daily').max, 20);
  assert.equal(max({ catchUp: 20, perRound: 5, at: new Date(NOW - DAY).toISOString() }, 'daily').max, 5);
});

test('J search round ends a round with the number it brings, and --take raises it', () => {
  reset();
  assert.equal(J('search', 'round', '--done').code, 2, 'the number is needed');
  assert.equal(J('search', 'round', '--take', '10').code, 2, 'no round yet');
  assert.equal(J('search', 'round', '--done', '--take', '3', '--at-once', '21').code, 2);
  assert.equal(J('search', 'round', '--done', '--take', '3', '--at-once', '12').code, 0);
  assert.equal(round.roundTake(store.loadState(), { rules: [] }).number, 3);
  assert.equal(sets.setSize(store.loadState()), 12);
  assert.equal(J('search', 'round', '--take', 'all').code, 0);
  assert.equal(round.roundTake(store.loadState(), { rules: [] }).number, Infinity);
  assert.ok(store.loadState().routed.lastSearchAt);
});

const fit = (i, over = {}) => mkJob({ key: `https://boards.greenhouse.io/co${i}/jobs/${i}`, status: 'reviewed', company: `Co${i}`, fit: 90 - i, mark: 'fit', wantsFor: wantsNow(), v: 1, ...over });
test('the number of a round holds what is planned: 5 with none given, all with all, also while a search runs', () => {
  reset({}, Array.from({ length: 12 }, (_, i) => fit(i)));
  const planned = () => work.plannedJobs(store.loadState(), profile(), { rules: [], lessons: [] }).length;
  assert.equal(planned(), 5);
  assert.equal(J('search', 'round', '--done', '--take', '2').code, 0);
  assert.equal(planned(), 2);
  assert.equal(J('search', 'round', '--done', '--take', 'all').code, 0);
  store.updateState((s) => { (s.claims ||= {})['search|search_due'] = { at: new Date().toISOString() }; });
  assert.equal(planned(), 12, 'saved jobs go on while the next search is out');
});

test('a number is for the day: a later search adds what it gives, and 0 holds back nothing that an earlier one brought', () => {
  reset({}, Array.from({ length: 12 }, (_, i) => fit(i)));
  const planned = () => work.plannedJobs(store.loadState(), profile(), { rules: [], lessons: [] }).length;
  const facts = () => J('search', 'facts').json.pace;
  const woke = () => searchstate.scheduleFacts(store.loadState(), profile(), { rules: [] }, Date.now());
  assert.equal(facts().takenToday, 0);
  assert.equal(J('search', 'round', '--done', '--take', '5').code, 0);
  assert.deepEqual([facts().takenToday, facts().lastRoundTake, planned()], [5, 5, 5]);
  // nothing is left of the day's number: the second search gives 0, and the first five stay
  assert.equal(J('search', 'round', '--done', '--take', '0').code, 0);
  assert.deepEqual([facts().takenToday, facts().lastRoundTake, planned()], [5, 0, 5]);
  assert.equal(woke().takenToday, 5);
  // "show me 10 more" raises what the latest search gave
  assert.equal(J('search', 'round', '--take', '10').code, 0);
  assert.equal(planned(), 12);
  assert.equal(facts().takenToday, 15);
  assert.equal(J('search', 'round', '--done', '--take', 'all').code, 0);
  assert.equal(facts().takenToday, 'all');
  // a later number replaces an earlier 'all'
  assert.equal(J('search', 'round', '--done', '--take', '0').code, 0);
  assert.equal(round.roundTake(store.loadState(), { rules: [] }).number, 15);
});

test('a number counts for its own day: the next day starts from none', () => {
  const state = { search: { rounds: [{ at: new Date(NOW - DAY).toISOString(), take: 5 }, { at: new Date(NOW).toISOString(), take: 5 }, { at: new Date(NOW + HOUR).toISOString(), take: 2 }] } };
  assert.deepEqual(round.roundTake(state, { rules: [] }, NOW + 2 * HOUR), { number: 7, since: schedule.dayStart(NOW) });
  assert.equal(round.takenToday(state, NOW + 2 * HOUR), 7);
  assert.equal(round.takenToday(state, NOW + DAY), 0);
});

test('J wake: a time ahead is saved as the next search, a past one is refused, none needs no task', () => {
  reset();
  searched(Date.now());
  const ahead = local(Date.now() + 3 * DAY);
  assert.equal(J('wake', '--next', local(Date.now() - HOUR), '--why', 'w', '--task', 't').code, 2);
  assert.equal(J('wake', '--next', ahead, '--why', 'quiet week').code, 2, 'the task id is needed');
  const r = J('wake', '--next', ahead, '--why', 'quiet week', '--task', 't');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(store.loadState().wake.search, ahead);
  assert.ok(at(store.loadState().wake.next) <= at(ahead), 'the alarm is never later than the search');
  const paused = J('wake', '--next', 'none', '--why', 'the person asked for a pause', '--task', 't');
  assert.equal(paused.code, 0, paused.stdout);
  assert.equal(store.loadState().wake.search, 'none');
});

test('J work gives the facts when the model is to choose, and the saved time when one is ahead', () => {
  reset();
  searched(Date.now());
  const first = J('work', '--commit').json.wake;
  assert.equal(first.search, null);
  assert.ok(first.facts.now && first.facts.pace && first.facts.waiting);
  const ahead = local(Date.now() + 3 * DAY);
  J('wake', '--next', ahead, '--why', 'w', '--task', 't');
  const second = J('work', '--commit').json.wake;
  assert.equal(second.search, ahead);
  assert.equal(second.facts, undefined);
});

test('a search time reached during a send waits for the batch to end', () => {
  reset();
  searched(NOW, { wake: { search: local(NOW + HOUR) } });
  assert.equal(work.searchDue(store.loadState(), profile(), NOW + 2 * HOUR, { unattendedOpen: true }), false);
  assert.equal(work.searchDue(store.loadState(), profile(), NOW + 2 * HOUR), true);
});
