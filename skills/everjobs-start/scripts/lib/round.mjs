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
// How many new jobs the latest round brings, counted from `since`. Until a round has a number from the model, the person's saved
// number, else the recommended one, for each day.
export function roundTake(state, overlay, now = Date.now()) {
  const given = roundsOf(state).filter((r) => r.take !== undefined);
  const r = given.at(-1);
  if (!r) return { number: savedCount(overlay, { first: !roundsOf(state).length }) ?? graph().search.recommended.perRound, since: dayStart(now) };
  // the first number counts its whole day, so that what that round already brought is in it
  return { number: r.take === 'all' ? Infinity : r.take, since: given.length > 1 ? Date.parse(r.at) : dayStart(Date.parse(r.at)) };
}
// The applications in work at once: what the model gave for the round, else the default.
export const atOnce = (state) => (roundsOf(state).at(-1) || {}).atOnce ?? graph().prepare.setSize;
