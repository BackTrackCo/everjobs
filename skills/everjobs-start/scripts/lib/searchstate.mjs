import { graph } from './graph.mjs';
import { noteOf } from './prefs.mjs';
import { parkedNow, periodLimit } from './apply.mjs';
import { ruleValue } from './overlay.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';
import { searchCostCents, toolCents } from './prices.mjs';
import { sweepLimit } from './boardsearch.mjs';
import { FILE_SOURCE } from './filejobs.mjs';
import { awaitsKeep, pickLapsed, pickPending } from './store.mjs';
import { placesOf, remoteOf } from './profile.mjs';
import { hnOff } from './hn.mjs';
import { ycOff } from './yc.mjs';
import { notForThem, wantsForm } from './wants.mjs';

// The search state and its plain counts. The parent session plans each search round and sizes it from what the round needs; nothing
// here plans, repeats or caps a search. Code counts, the model decides. The state lives in `state.search`:
//   history: [{id, kind, input, at, found, new, ...}]  one entry for each search that ran (an information list, never replayed)
//   seq: the last number of a search id
// A job records the search that found it (`foundBy`: a search id such as `s4`, or a free source: `sweep`, `hn`, `yc`).
export const searchOf = (state) => {
  const se = (state.search ||= {});
  se.boards ||= [];
  se.history ||= [];
  se.rounds ||= [];
  se.seq ||= 0;
  return se;
};
export const KINDS = ['sweep', 'files', 'boards', 'hn', 'yc', 'freelance', 'paid', 'web'];
const live = (j) => !['skipped', 'closed'].includes(j.status);
const WAITING = ['reviewed', 'shortlisted', 'prepared', 'apply_ready'];

// Starts the entry of a search and returns its id. `found` and `new` are filled when the search ends (`finishSearch`).
export function startSearch(state, { kind, input, now = Date.now(), ...extra }) {
  if (!KINDS.includes(kind)) throw new Error(`a search kind is one of ${KINDS.join(', ')}`);
  const se = searchOf(state);
  const id = `s${++se.seq}`;
  se.history.push({ id, kind, input, at: new Date(now).toISOString(), found: 0, new: 0, ...extra });
  return id;
}
// The end of a round is a record that the parent writes when its waves are done. The plan item and the first-period rule read it, and
// never a single history entry.
export function endRound(state, { waves = null, now = Date.now(), frequency = 'daily' } = {}) {
  const se = searchOf(state);
  const prevEnd = lastRoundAt(state) || 0;
  // The period of a round is the one in which its plan item was claimed (`J work --commit`), after the last round; with no claim, the period of its end.
  // Entries written between two rounds do not change it.
  const claim = Date.parse(se.planClaimAt) || 0;
  const period = periodStart(claim > prevEnd ? claim : now, frequency);
  const r = { at: new Date(now).toISOString(), period: new Date(period).toISOString(), ...(Number.isInteger(waves) && waves >= 0 ? { waves } : {}), searches: se.history.length };
  se.rounds.push(r);
  delete se.waiting; // a twin that never ran ends with its round
  // a held line of a paid search ends with a later round: it is named in the report of its own period only
  state.held = (state.held || []).filter((h) => !(h.search && h.at && Date.parse(h.at) < period));
  return r;
}
// The round's spend limit (`J search paid --limit-cents`) holds for every paid search of the round and for the review's posting reads.
// The open round is named by when it began: after the last round, inside the period.
export const roundOpened = (state, frequency, now = Date.now()) => Math.max(lastRoundAt(state) || 0, periodStart(now, frequency));
// Whether `cents` more fit. A search that was sent and is not settled counts as spent. The caller takes the room in the same state change.
export function fitsLimit(state, opened, cents) {
  const se = searchOf(state);
  const limit = se.limit;
  if (!limit || limit.opened !== opened) return true;
  const held = se.history.filter((h) => h.kind === 'paid' && (h.paid === true || (h.paid === undefined && h.reserved)) && Date.parse(h.at) > opened);
  return searchCostCents(held.map((h) => ({ paid: true, tool: h.input.tool }))) + (limit.reads || 0) + cents <= limit.cents + 1e-6;
}
export const roundOfPeriod = (state, start) => searchOf(state).rounds.find((r) => Date.parse(r.period || r.at) === start) || null;
// Takes back the entry of a search that was refused before it stored anything.
export function dropSearch(state, id) {
  const se = searchOf(state);
  se.history = se.history.filter((h) => h.id !== id);
  // the id is never used again: seq stays
}
export const lastRoundAt = (state) => searchOf(state).rounds.reduce((m, r) => Math.max(m, Date.parse(r.at)), 0) || null;
export function finishSearch(state, id, patch) {
  const e = searchOf(state).history.find((x) => x.id === id);
  if (e) Object.assign(e, patch);
  return e || null;
}

// What a search found, counted from the jobs that carry its id.
const unchecked = (j) => j.status === 'new' && !j.parked && !j.left && !(j.reviewedHash && j.reviewedHash === j.hash);
export const countsBy = (state, by, match = (j) => j.foundBy === by) => {
  const n = { fit: 0, possible: 0, waiting: 0, fromPosts: 0 };
  for (const j of Object.values(state.jobs)) {
    const own = match(j);
    // Jobs made from posts count every job, also one that the check skipped (a "no" leaves the live set but was found).
    if (own && (j.postReview === true || (j.via === 'hn' && j.fromPost))) n.fromPosts++;
    if (!own || !live(j)) continue;
    if (j.mark === 'fit') n.fit++;
    else if (j.mark === 'possible') n.possible++;
    if (unchecked(j)) n.waiting++;
  }
  return n;
};
// The jobs on hand for the person's number (checked, for them, and not yet applied to), the ones they only want to see in the
// period that found them. A filled form is not one: the skill is done with it.
// A job the first-run pick left out (not kept, once the pick is answered or lapsed) waits for nothing, so it does not count. While the
// pick is open its jobs count, so the first search is sized as before. A stopped job, one left alone and one that is not for them fill no place.
export const fitWaiting = (state, profile = {}, now = Date.now(), overlay = undefined) => {
  const leftOut = !pickPending(state) || pickLapsed(state, profile, now);
  const onHand = (j) => (wantsForm(j, profile) || (!notForThem(j) && Date.parse(j.firstSeen) >= periodStart(now, frequencyOf(profile)))) && !j.left && !j.fillReady && !parkedNow(j, profile, overlay);
  return Object.values(state.jobs).filter((j) => WAITING.includes(j.status) && onHand(j) && !(leftOut && awaitsKeep(state, j))).length;
};
// What waits for the check: new jobs that were not checked at their last text, and the posts of the post review.
export const jobsAwaiting = (state) => Object.values(state.jobs).filter(unchecked).length;
export const awaitingCheck = (state) => jobsAwaiting(state) + (state.posts || []).filter((p) => p.status === 'new').length;

// With no saved count, use the same defaults as periodLimit for the first and later rounds.
export function recommendedNumber(state, profile, now) {
  const rec = graph().search.recommended;
  const start = periodStart(now, frequencyOf(profile));
  // The first period is the one in which the person's start was recorded (the catch-up rule of the person's own number), else the one of the
  // first search or round, else this one. It does not wait for a record that a parent may never write.
  const se = searchOf(state);
  const startAt = Date.parse((state.start || {}).firstAt || (state.start || {}).positionsAt) || Math.min(...[...se.history.map((h) => Date.parse(h.at)), ...se.rounds.map((r) => Date.parse(r.at)), now]);
  const first = periodStart(startAt, frequencyOf(profile)) >= start;
  if (first) return rec.first;
  return rec.perRound; // for each round, whatever the interval
}

// The need of a round: the person's number for the period (or the recommended size when there is none), less the jobs on hand.
// "As many as possible" (an explicit period_max of 'none', or a catch-up with no number for each round once the catch-up period is over) has no
// number: `sizeFrom: 'all'`, `number: null`, and the need is every job the sources have, so the search stops on the rule of
// references/search.md ("until new searches find nothing new"). A skipped question records nothing and keeps the recommended size.
export function needOf(state, profile, overlay, now) {
  const set = periodLimit(overlay, { profile, now, noDefault: true });
  const waiting = fitWaiting(state, profile, now, overlay);
  if ((set === null || set === undefined) && ruleValue(overlay, 'period_max') !== undefined && ruleValue(overlay, 'period_max') !== null) {
    return { number: null, sizeFrom: 'all', fitWaiting: waiting, need: Number.POSITIVE_INFINITY };
  }
  const number = set === null || set === undefined ? recommendedNumber(state, profile, now) : set;
  return { number, sizeFrom: set === null || set === undefined ? 'recommended' : 'number', fitWaiting: waiting, need: Math.max(0, number - waiting) };
}

// What the parent reads to plan one round.
const short = (v, n = 110) => { const t = typeof v === 'string' ? v : JSON.stringify(v); return t.length > n ? `${t.slice(0, n - 3)}...` : t; };
const inputText = (h) => {
  const i = h.input || {};
  if (h.kind === 'sweep' || h.kind === 'files') return short({ ...(i.only ? { only: i.only } : {}), title: (i.words || {}).title, place: (i.words || {}).place, remote: (i.words || {}).remote, ...((i.words || {}).country ? { country: i.words.country } : {}) });
  if (h.kind === 'paid') return short(`${i.tool}: ${i.query}${i.host ? ` @ ${[].concat(i.host).join(',')}` : ''}${i.country ? ` (${i.country})` : ''}${h.twinOf ? ` (ran by itself beside ${h.twinOf})` : ''}`);
  if (h.kind === 'web') return short(i.slice || '');
  if (h.kind === 'hn') return short(i.words || []);
  return short(i);
};
// One short line for each search; searches of the same kind and input in one period are one line with a count. The state keeps the full entries.
function compactHistory(state, entries, freq) {
  const out = new Map();
  for (const h of entries) {
    const per = periodStart(Date.parse(h.at), freq);
    const key = `${h.kind}|${JSON.stringify(h.input)}|${per}`; // the full input: two searches with the same short text stay two lines
    const c = countsBy(state, h.id);
    const line = out.get(key) || { id: h.id, kind: h.kind, ...(h.kind === 'files' ? { source: FILE_SOURCE } : {}), input: inputText(h), at: h.at, ids: [], runs: 0, found: 0, new: 0, posts: 0, fromPosts: 0, fit: 0, possible: 0, waiting: 0 };
    line.id = h.id; line.ids.push(h.id); line.at = h.at; line.runs++; line.found += h.found || 0; line.new += h.new || 0; line.posts += h.posts || 0;
    for (const k of ['fit', 'possible', 'waiting', 'fromPosts']) line[k] += c[k];
    if (h.status) line.status = h.status;
    if (h.reason && h.status !== 'ok') line.reason = short(h.reason, 80);
    out.set(key, line);
  }
  return [...out.values()];
}
export function searchFacts(state, profile, overlay, now) {
  const se = searchOf(state);
  const freq = frequencyOf(profile);
  const start = periodStart(now, freq);
  const jobs = Object.values(state.jobs);
  const s = profile.search || {};
  const need = needOf(state, profile, overlay, now);
  const entries = se.history;
  const tools = graph().rows.tools;
  const recent = compactHistory(state, entries.filter((h) => now - Date.parse(h.at) <= 30 * 86400000), freq);
  const sources = (by) => ({ ...countsBy(state, by), found: jobs.filter((j) => j.foundBy === by).length });
  return {
    note: noteOf(),
    person: { role: s.role || null, roleWords: s.roleWords || [], places: placesOf(profile), remote: remoteOf(profile) === true, freelance: profile.freelance || 'off' },
    need: { ...need, need: Number.isFinite(need.need) ? need.need : null, ...(need.sizeFrom === 'all' ? { until: 'new searches find nothing new (references/search.md)' } : {}), period: { start: new Date(start).toISOString(), frequency: freq }, rule: 'the number for the period (or the recommended size when the person set none, or no number at all for "As many as possible"), less the jobs on hand' },
    counts: { jobsSeen: jobs.length, fit: jobs.filter((j) => live(j) && j.mark === 'fit').length, possible: jobs.filter((j) => live(j) && j.mark === 'possible').length, awaitingCheck: awaitingCheck(state) },
    paid: { tools: Object.entries(tools).filter(([, t]) => !t.byCode).map(([id, t]) => ({ id, kind: t.kind, ...(id === 'exa-search' ? { host: `a host name, a list, or "boards" for the Greenhouse, Lever and Ashby hosts` } : {}),  })), spentThisPeriod: { searches: entries.filter((h) => h.paid && Date.parse(h.at) >= start).length, cents: searchCostCents(entries.filter((h) => Date.parse(h.at) >= start)) }, price: Object.fromEntries(Object.keys(tools).filter((id) => !tools[id].byCode).map((id) => [id, `${toolCents(id)}¢`])) },
    free: { boards: se.boards.length, sweepLimit: sweepLimit(), hn: { off: hnOff(profile), lastAt: (state.hn || {}).lastAt || null, remaining: (state.hn || {}).remaining || 0, waiting: (state.posts || []).filter((p) => p.source === 'hn' && p.status === 'new').length }, yc: { off: ycOff(profile), lastAt: (state.yc || {}).lastAt || null, remaining: (state.yc || {}).remaining || 0 } },
    sources: { hn: sources('hn'), yc: sources('yc') },
    harness: graph().search.harness,
    history: recent,
  };
}
