import { graph } from './graph.mjs';
import { noteOf } from './prefs.mjs';
import { personLimit, underFloor } from './apply.mjs';
import { dayStart, localTime } from './schedule.mjs';
import { roundsOf, roundTake, takenToday } from './round.mjs';
import { amounts } from './spend.mjs';
import { searchCostCents, toolCents } from './prices.mjs';
import { sweepLimit } from './boardsearch.mjs';
import { awaitsKeep } from './store.mjs';
import { placesOf, remoteOf } from './profile.mjs';
import { hnOff } from './hn.mjs';
import { ycOff } from './yc.mjs';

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
export const KINDS = ['sweep', 'boards', 'hn', 'yc', 'freelance', 'paid', 'web'];
const live = (j) => !['skipped', 'closed'].includes(j.status);

// Starts the entry of a search and returns its id. `found` and `new` are filled when the search ends (`finishSearch`).
export function startSearch(state, { kind, input, now = Date.now(), ...extra }) {
  if (!KINDS.includes(kind)) throw new Error(`a search kind is one of ${KINDS.join(', ')}`);
  const se = searchOf(state);
  const id = `s${++se.seq}`;
  se.history.push({ id, kind, input, at: new Date(now).toISOString(), found: 0, new: 0, ...extra });
  return id;
}
// The end of a round is a record that the parent writes when its waves are done: when it ended, how many new jobs it brings (`take`,
// a number or 'all') and how many applications are in work at once (`atOnce`, when the model gave one).
export function endRound(state, { waves = null, take, atOnce = null, now = Date.now() } = {}) {
  const se = searchOf(state);
  const r = { at: new Date(now).toISOString(), ...(take === undefined ? {} : { take }), ...(atOnce === null ? {} : { atOnce }), ...(Number.isInteger(waves) && waves >= 0 ? { waves } : {}), searches: se.history.length };
  se.rounds.push(r);
  // a held line of a paid search ends with a round of a later day
  state.held = (state.held || []).filter((h) => !(h.search && h.at && Date.parse(h.at) < dayStart(now)));
  return r;
}
// Changes the numbers of the latest round that has one ("show me 10 more"). Null before the first.
export function changeRound(state, { take, atOnce }) {
  const r = searchOf(state).rounds.findLast((x) => x.take !== undefined);
  if (!r) return null;
  if (take !== undefined) r.take = take;
  if (atOnce !== null) r.atOnce = atOnce;
  return r;
}
// Takes back the entry of a search that was refused before it stored anything.
export function dropSearch(state, id) {
  const se = searchOf(state);
  se.history = se.history.filter((h) => h.id !== id);
  // the id is never used again: seq stays
}
export function finishSearch(state, id, patch) {
  const e = searchOf(state).history.find((x) => x.id === id);
  if (e) Object.assign(e, patch);
  return e || null;
}

// What a search found, counted from the jobs that carry its id. Counts only: the check decides fit and possible.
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
// What waits for the check: new jobs that were not checked at their last text, and the posts of the post review.
export const jobsAwaiting = (state) => Object.values(state.jobs).filter(unchecked).length;
export const awaitingCheck = (state) => jobsAwaiting(state) + (state.posts || []).filter((p) => p.status === 'new').length;

// What the parent reads to plan one round.
const short = (v, n = 110) => { const t = typeof v === 'string' ? v : JSON.stringify(v); return t.length > n ? `${t.slice(0, n - 3)}...` : t; };
const inputText = (h) => {
  const i = h.input || {};
  if (h.kind === 'sweep') return short({ ...(i.only ? { only: i.only } : {}), title: (i.words || {}).title, place: (i.words || {}).place, remote: (i.words || {}).remote });
  if (h.kind === 'paid') return short(`${i.tool}: ${i.query}${i.host ? ` @ ${[].concat(i.host).join(',')}` : ''}${i.country ? ` (${i.country})` : ''}`);
  if (h.kind === 'web') return short(i.slice || '');
  if (h.kind === 'hn') return short(i.words || []);
  return short(i);
};
// One short line for each search; searches of the same kind and input on one day are one line with a count. The state keeps the full entries.
function compactHistory(state, entries) {
  const out = new Map();
  for (const h of entries) {
    const per = dayStart(Date.parse(h.at));
    const key = `${h.kind}|${JSON.stringify(h.input)}|${per}`; // the full input: two searches with the same short text stay two lines
    const c = countsBy(state, h.id);
    const line = out.get(key) || { id: h.id, kind: h.kind, input: inputText(h), at: h.at, ids: [], runs: 0, found: 0, new: 0, posts: 0, fromPosts: 0, fit: 0, possible: 0, waiting: 0 };
    line.id = h.id; line.ids.push(h.id); line.at = h.at; line.runs++; line.found += h.found || 0; line.new += h.new || 0; line.posts += h.posts || 0;
    for (const k of ['fit', 'possible', 'waiting', 'fromPosts']) line[k] += c[k];
    if (h.status) line.status = h.status;
    if (h.reason && h.status !== 'ok') line.reason = short(h.reason, 80);
    out.set(key, line);
  }
  return [...out.values()];
}
const WAITING = ['reviewed', 'shortlisted', 'prepared', 'apply_ready'];
// What code holds of the person's pace, as facts: a number they gave and the most it comes to. How often and how many they want is in
// their note.
function savedPace(state, profile, overlay, now) {
  const count = (overlay.rules || []).find((r) => r.effect === 'period_max');
  const limit = personLimit(overlay, { profile, now });
  return {
    ...(profile.sweepHour === undefined ? {} : { hour: profile.sweepHour }),
    count: count ? { value: count.value, words: count.words } : null,
    most: limit ? { number: limit.max, per: limit.per } : null,
  };
}
function sentByCompany(jobs, now) {
  const by = {};
  for (const j of jobs) if (j.status === 'submitted' && now - Date.parse(j.statusAt) <= 90 * 86400000) by[j.company] = (by[j.company] || 0) + 1;
  return Object.fromEntries(Object.entries(by).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]));
}
// The person's amounts for paid work, with what is spent and left in each period; nothing for a person who set none.
const amountFacts = (state, overlay, now) => { const list = amounts(state, overlay, now).map(({ id, ...a }) => a); return list.length ? { amounts: list } : {}; };
const fitWaiting = (state, profile) => Object.values(state.jobs).filter((j) => live(j) && j.mark === 'fit' && WAITING.includes(j.status) && !j.fillReady && !underFloor(j, profile) && !awaitsKeep(state, j)).length;
export function searchFacts(state, profile, overlay, now) {
  const se = searchOf(state);
  const today = dayStart(now);
  const jobs = Object.values(state.jobs);
  const s = profile.search || {};
  const entries = se.history;
  const tools = graph().rows.tools;
  const recent = compactHistory(state, entries.filter((h) => now - Date.parse(h.at) <= 30 * 86400000));
  const sources = (by) => ({ ...countsBy(state, by), found: jobs.filter((j) => j.foundBy === by).length });
  const take = (roundsOf(state).findLast((r) => r.take !== undefined) || {}).take ?? roundTake(state, overlay, now).number;
  return {
    note: noteOf(),
    person: { role: s.role || null, roleWords: s.roleWords || [], places: placesOf(profile), remote: remoteOf(profile) === true, freelance: profile.freelance || 'off' },
    // for each company with 2 or more, the forms sent there in the last 90 days
    sentByCompany: sentByCompany(jobs, now),
    pace: { ...savedPace(state, profile, overlay, now), lastRoundTake: Number.isFinite(take) ? take : 'all', takenToday: takenToday(state, now), fitWaiting: fitWaiting(state, profile) },
    counts: { jobsSeen: jobs.length, fit: jobs.filter((j) => live(j) && j.mark === 'fit').length, possible: jobs.filter((j) => live(j) && j.mark === 'possible').length, awaitingCheck: awaitingCheck(state) },
    paid: { tools: Object.entries(tools).map(([id, t]) => ({ id, kind: t.kind, ...(id === 'exa-search' ? { host: `a host name, a list, or "boards" for the Greenhouse, Lever and Ashby hosts` } : {}) })), spentToday: { searches: entries.filter((h) => h.paid && Date.parse(h.at) >= today).length, cents: searchCostCents(entries.filter((h) => Date.parse(h.at) >= today)) }, price: Object.fromEntries(Object.keys(tools).map((id) => [id, `${toolCents(id)}¢`])), ...amountFacts(state, overlay, now) },
    free: { boards: se.boards.length, boardsReadAt: se.boards.map((b) => b.lastRead).filter(Boolean).sort().at(-1) || null, boardsReadToday: se.boards.filter((b) => Date.parse(b.lastRead) >= today).length, sweepLimit: sweepLimit(), hn: { off: hnOff(profile), lastAt: (state.hn || {}).lastAt || null, remaining: (state.hn || {}).remaining || 0, waiting: (state.posts || []).filter((p) => p.source === 'hn' && p.status === 'new').length }, yc: { off: ycOff(profile), lastAt: (state.yc || {}).lastAt || null, remaining: (state.yc || {}).remaining || 0 } },
    sources: { hn: sources('hn'), yc: sources('yc') },
    harness: graph().search.harness,
    history: recent,
  };
}

// What the model reads to choose the time of the next search (`J work`, `wake.facts`): the note, the time now, what the person saved,
// the last rounds (how long each took, what it found new and fitting), what still waits, what today's searches took and what went out today, and the times it
// chose before with their reasons.
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function scheduleFacts(state, profile, overlay, now) {
  const se = searchOf(state);
  const jobs = Object.values(state.jobs);
  const rounds = se.rounds.slice(-5).map((r, i, list) => {
    const n = se.rounds.length - list.length + i;
    const from = n ? Date.parse(se.rounds[n - 1].at) : 0;
    const to = Date.parse(r.at);
    const ran = se.history.filter((h) => Date.parse(h.at) > from && Date.parse(h.at) <= to);
    const ids = new Set(ran.map((h) => h.id));
    return {
      at: localTime(to),
      ...(ran.length ? { minutes: Math.round((to - Date.parse(ran[0].at)) / 60000) } : {}),
      searches: ran.length,
      new: ran.reduce((m, h) => m + (h.new || 0), 0),
      fit: countsBy(state, null, (j) => ids.has(j.foundBy)).fit,
      ...(r.take === undefined ? {} : { take: r.take }),
    };
  });
  return {
    now: `${localTime(now)} ${WEEKDAYS[new Date(now).getDay()]}`,
    note: noteOf(),
    pace: savedPace(state, profile, overlay, now),
    rounds,
    waiting: { toRead: awaitingCheck(state), fitToApply: fitWaiting(state, profile) },
    takenToday: takenToday(state, now),
    ...amountFacts(state, overlay, now),
    sentToday: jobs.filter((j) => j.status === 'submitted' && Date.parse(j.statusAt) >= dayStart(now)).length,
    chosen: se.chosen || [],
  };
}
