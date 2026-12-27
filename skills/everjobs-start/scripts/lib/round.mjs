// What the model gave for a round (`J search round`): how many new jobs it brings, and how many applications are in work at once.
import { graph } from './graph.mjs';
import { ruleValue } from './overlay.mjs';
import { dayStart } from './schedule.mjs';

export const roundsOf = (state) => (state.search || {}).rounds || [];
export const lastRoundAt = (state) => roundsOf(state).reduce((m, r) => Math.max(m, Date.parse(r.at)), 0) || null;
// The number the person saved for a round: null with none saved, Infinity for "as many as possible". `first` reads the number they
// gave for the first round, when they gave one.
export function savedCount(overlay, { first = false } = {}) {
  const v = ruleValue(overlay, 'period_max');
  if (v === undefined || v === null) return null;
  if (v === 'none') return Infinity;
  if (typeof v !== 'object') return Number(v);
  if (first && Number.isInteger(v.catchUp)) return v.catchUp;
  const each = v.perRound !== undefined ? v.perRound : v.perDay;
  return each === 'none' || each === undefined || each === null ? Infinity : Number(each);
}
// The numbers of several rounds together: 'all' counts as no number.
const sumOfTakes = (rounds) => rounds.reduce((n, r) => n + (r.take === 'all' ? Infinity : r.take), 0);
// How many new jobs the latest round's day brings, counted from the start of that day. A number is for the day: each search of the day
// adds what it gave, so a later search that gives 0 holds back nothing that an earlier one brought. A latest number of 'all' is no
// number, and a later number replaces an earlier 'all'. Until a round has a number from the model, the person's saved number, else
// the recommended one, for each day.
export function roundTake(state, overlay, now = Date.now()) {
  const given = roundsOf(state).filter((r) => r.take !== undefined);
  const r = given.at(-1);
  if (!r) return { number: savedCount(overlay, { first: !roundsOf(state).length }) ?? graph().search.recommended.perRound, since: dayStart(now) };
  const since = dayStart(Date.parse(r.at));
  return { number: r.take === 'all' ? Infinity : sumOfTakes(given.filter((x) => x.take !== 'all' && Date.parse(x.at) >= since)), since };
}
// What today's searches gave so far, as the model reads it: a number, or 'all'.
export function takenToday(state, now = Date.now()) {
  const sum = sumOfTakes(roundsOf(state).filter((r) => r.take !== undefined && Date.parse(r.at) >= dayStart(now)));
  return Number.isFinite(sum) ? sum : 'all';
}
// The applications in work at once: what the model gave for the round, else the default.
export const atOnce = (state) => (roundsOf(state).at(-1) || {}).atOnce ?? graph().prepare.setSize;
