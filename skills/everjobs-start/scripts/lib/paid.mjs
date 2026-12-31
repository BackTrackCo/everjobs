import fs from 'node:fs';
import path from 'node:path';
import { graph } from './graph.mjs';
import { ensureDir, stateDir } from './paths.mjs';
import { RouterClient, isPaid404, runRound } from './router.mjs';
import { ingest } from './ingest.mjs';
import { loadState, updateState, withLock } from './store.mjs';
import { loadOverlay } from './overlay.mjs';
import { personalIn } from './personal.mjs';
import { hostsOf } from './suppliers/rows.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';
import { toolCents } from './prices.mjs';
import { finishSearch, giveRoom, openRound, searchOf, startSearch, takeRoom } from './searchstate.mjs';

// The paid searches of a round, called by catalog tool id through the router. The parent decides which searches run and how many; this
// file only checks each one (an allowed tool, a query with no personal data), runs the allowed ones one after the other under the
// router lock, ingests what comes back, and says for each what happened. A `needs_approval` answer goes back to the parent and is never
// sent again. Nothing here repeats a search by itself.
const DAY = 86400000;
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const ENTRY_KEYS = ['tool', 'input'];
const INPUT_KEYS = ['query', 'host', 'remote', 'country', 'days'];
const HOST_RE = /^[a-z0-9][a-z0-9.-]*(\/[^\s]*)?$/i;
const foundOf = (obj) => (obj.results || obj.postings || obj.posts || []).length;
export const TOOL_IDS = () => Object.entries(graph().rows.tools).filter(([, t]) => !t.byCode).map(([id]) => id);

// Checks the shape and says each fault by name. Returns {faults} or {entries}.
export function validatePaidFile(raw, personal = []) {
  if (!Array.isArray(raw) || !raw.length) return { faults: ['the file is a JSON list: [{"tool": "<id>", "input": {"query": "...", "host": "boards", "remote": true, "country": "us", "days": 7}}]'] };
  const faults = [];
  const entries = [];
  for (const [i, e] of raw.entries()) {
    const at = `[${i}]`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) { faults.push(`${at} must be an object {tool, input}`); continue; }
    for (const k of Object.keys(e)) if (!ENTRY_KEYS.includes(k)) faults.push(`${at}.${k} is not a field of an entry (the fields are ${ENTRY_KEYS.join(', ')})`);
    const t = graph().rows.tools[e.tool];
    if (!t || t.byCode) { faults.push(`${at}.tool must be one of ${TOOL_IDS().join(', ')}`); continue; }
    const f = e.input;
    if (!f || typeof f !== 'object' || Array.isArray(f)) { faults.push(`${at}.input must be an object`); continue; }
    for (const k of Object.keys(f)) if (!INPUT_KEYS.includes(k)) faults.push(`${at}.input.${k} is not a field of the input (the fields are ${INPUT_KEYS.join(', ')})`);
    const query = isStr(f.query) ? f.query.replace(/\s+/g, ' ').trim() : '';
    if (!query) faults.push(`${at}.input.query is the words or the query of the search`);
    else if (query.length > t.maxQuery) faults.push(`${at}.input.query is ${query.length} characters and the most for ${e.tool} is ${t.maxQuery}`);
    else if (personalIn(query, personal)) faults.push(`${at}.input.query holds the person's ${personalIn(query, personal)}: a search names no one`);
    let hosts = [];
    if (f.host !== undefined) {
      const list = Array.isArray(f.host) ? f.host : [f.host];
      if (e.tool !== 'exa-search') faults.push(`${at}.input.host only goes with exa-search`);
      else if (!list.length || !list.every((h) => isStr(h) && (h === 'boards' || HOST_RE.test(h.trim())))) faults.push(`${at}.input.host is one host name, or a list of host names, or "boards" for the three board hosts`);
      else if (hostsOf(list.map((h) => h.trim().toLowerCase())).length > t.maxHosts) faults.push(`${at}.input.host holds more than ${t.maxHosts} hosts`);
      else if (personalIn(list.join(' '), personal)) faults.push(`${at}.input.host holds the person's ${personalIn(list.join(' '), personal)}: a host is a host name`);
      else hosts = [...new Set(list.map((h) => h.trim().toLowerCase()))];
    }
    if (f.remote !== undefined && typeof f.remote !== 'boolean') faults.push(`${at}.input.remote must be true or false`);
    let country = null;
    if (f.country !== undefined) {
      if (e.tool !== 'openwebninja-jsearch') faults.push(`${at}.input.country only goes with openwebninja-jsearch`);
      else if (!/^[a-z]{2}$/i.test(String(f.country))) faults.push(`${at}.input.country is a two-letter country code`);
      else country = String(f.country).toLowerCase();
    }
    if (f.days !== undefined && !(Number.isInteger(f.days) && f.days >= 1)) faults.push(`${at}.input.days is a whole number of days, 1 or more`);
    entries.push({ tool: e.tool, query, hosts, remote: f.remote === true, country, days: f.days || graph().rows.firstSinceDays, daysGiven: Number.isInteger(f.days) });
  }
  return faults.length ? { faults } : { entries };
}

// The twin of a planned job search, on the tool its row names (`twin`): the same role words and the same place, nothing else. A place in the
// words has the form "<role> jobs in <place>" (references/search.md); a search that names only a country takes the country's name.
const countryName = (code) => new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase());
// The country of the planned search goes with its place, unless the words name it already: "London" alone is another London.
const ALIASES = { us: ['us', 'usa'], gb: ['uk', 'gb'] };
function placeIn(place, code) {
  if (!code) return place;
  const name = countryName(code);
  const words = place.toLowerCase().split(/[^a-z]+/);
  return place.toLowerCase().includes(name.toLowerCase()) || (ALIASES[code] || []).some((a) => words.includes(a)) ? place : `${place}, ${name}`;
}
export function twinOf(e) {
  const tool = graph().rows.tools[e.tool].twin;
  if (!tool) return null;
  const m = /^(.+?)\s+jobs\s+in\s+(.+)$/i.exec(e.query);
  const location = m ? placeIn(m[2], e.country) : e.country ? countryName(e.country) : null;
  return { tool, query: m ? m[1] : e.query, hosts: [], remote: e.remote, country: null, ...(location ? { location } : {}), days: e.days, daysGiven: e.daysGiven };
}

const needOf = (e, now, searchId) => {
  const since = new Date(now - e.days * DAY).toISOString().slice(0, 10);
  const kind = graph().rows.tools[e.tool].kind;
  return { kind, tool: e.tool, text: null, searchId, windowDays: e.days, fields: { query: e.query, hosts: e.hosts, remote: e.remote, country: e.country, ...(e.location ? { location: e.location } : {}), days: e.days, since }, query: { role: e.query, place: '', remote: e.remote, since } };
};
// The same search again (the same tool, query and hosts) reads only what is new: its look-back starts at its last good run, one day at least.
const sigOf = (tool, query, hosts = [], remote = false, country = null, location = null) => JSON.stringify([tool, String(query).toLowerCase(), [...hosts].sort(), remote === true, country || null, ...(location ? [location.toLowerCase()] : [])]);
function lookBack(state, e, now) {
  if (e.daysGiven) return e.days;
  const want = sigOf(e.tool, e.query, e.hosts, e.remote, e.country, e.location);
  const last = searchOf(state).history.filter((h) => h.kind === 'paid' && ['ok', 'empty'].includes(h.status) && sigOf(h.input.tool, h.input.query, [].concat(h.input.host || []), h.input.remote, h.input.country, h.input.location) === want).map((h) => Date.parse(h.at)).sort().pop();
  return last ? Math.max(1, Math.ceil((now - last) / DAY) + 1) : e.days; // from one day before the last good run, so a daily repeat does not send "today"
}
// A held paid search names its search id and its own signature: only a later good run of the same search removes the line.
const heldLine = (id, sig, status, reason) => updateState((s) => { s.held = [...s.held.filter((h) => h.sig !== sig), { reason: 'source_empty', detail: `paid search ${id}: ${status}: ${reason}`, search: id, sig, at: new Date().toISOString() }]; });
const clearHeld = (sig) => updateState((s) => { s.held = s.held.filter((h) => h.sig !== sig); });

// A paid answer is kept the moment it arrives. If the state cannot be written (a lock timeout), the mark goes to a file beside it, and
// the next run ingests it: the raw answer is never lost and never paid for twice.
const sideFile = () => path.join(stateDir(), 'paid-kept.json');
const readSide = () => { try { return JSON.parse(fs.readFileSync(sideFile(), 'utf8')); } catch { return []; } };
const writeSide = (list) => { ensureDir(stateDir()); if (list.length) fs.writeFileSync(sideFile(), JSON.stringify(list), { mode: 0o600 }); else fs.rmSync(sideFile(), { force: true }); };
// Each change of the side file is under the state lock, so two processes never lose a mark of each other.
const sideChange = (fn) => { try { withLock(() => writeSide(fn(readSide()))); } catch { writeSide(fn(readSide())); } };
function keepMark(mark, update) {
  try { update((s) => { (s.routed.pendingIngest ||= []).push(mark); }); } catch { sideChange((l) => [...l, mark]); }
}
const dropMark = (mark) => {
  try { updateState((s) => { s.routed.pendingIngest = (s.routed.pendingIngest || []).filter((x) => x.at !== mark.at); }); } catch {}
  sideChange((l) => l.filter((x) => x.at !== mark.at));
};

// Finishes the ingest of a paid result that an earlier run kept and never ingested, so it is never paid for twice.
export async function recoverPaid({ profile, fetch, now = Date.now() }) {
  const done = [];
  // into the state first, then out of the side file: a state write that fails loses nothing
  const side = readSide();
  if (side.length) {
    updateState((s) => { const have = new Set((s.routed.pendingIngest ||= []).map((x) => x.at)); for (const m of side) if (!have.has(m.at)) s.routed.pendingIngest.push(m); });
    sideChange((l) => l.filter((x) => !side.some((m) => m.at === x.at)));
  }
  for (const p of (loadState().routed.pendingIngest || []).filter((x) => x.searchId)) {
    try {
      const out = await ingest({ obj: p.ingest, state: loadState(), profile, overlay: loadOverlay(), fetch, now, noClock: true, foundBy: p.searchId, windowDays: p.windowDays });
      updateState((s) => finishSearch(s, p.searchId, { status: 'ok', found: foundOf(p.ingest), new: out.added, posts: out.posts }));
      done.push({ search: p.searchId, status: 'recovered' });
    } catch (e) {
      updateState((s) => finishSearch(s, p.searchId, { status: 'ingest_failed', reason: String(e.message).slice(0, 200) }));
      done.push({ search: p.searchId, status: 'ingest_failed' });
    }
    updateState((s) => { s.routed.pendingIngest = (s.routed.pendingIngest || []).filter((x) => x.at !== p.at || x.kind !== p.kind); });
  }
  return done;
}

// The twins that wait for the open round's end.
export const waitingSearches = () => searchOf(loadState()).open?.waiting || [];

// What `J search paid` prints for each entry: the status fields, and counts in place of the lists of keys and refused postings.
export const printedResults = (results) => results.map(({ keys, knownKeys, refused, ...r }) => ({ ...r, ...(keys ? { kept: keys.length } : {}), ...(knownKeys && knownKeys.length ? { known: knownKeys.length } : {}), ...(refused && refused.length ? { refused: refused.length } : {}) }));

// Runs checked entries. Returns one result for each entry: {index, tool, status, search, found, new, keys, posts, cost, reason}.
// status: ok | empty | needs_approval | not_run (nothing was paid) | held (a payment was sent and the run failed) | waits (a twin under a
// spend limit, run by `J search round --done`)
// The router lock covers the payments only. The ingest (which probes boards) runs after the lock is released, so a second subagent's
// paid search is not kept waiting for it.
export async function runPaid({ entries: given, profile, fetch, client = new RouterClient(), now = Date.now(), lock, update = updateState, limitCents = null, waited = [] }) {
  const entries = given.map((e) => ({ ...e, days: lookBack(loadState(), e, now) }));
  const results = entries.map((e, i) => ({ index: i, tool: e.tool }));
  const sigs = [];
  // `n` is the call's place in the results: an entry's own call, or one added after them for its second source
  const startNeed = (e, n, twin = null) => {
    sigs[n] = sigOf(e.tool, e.query, e.hosts, e.remote, e.country, e.location);
    const id = updateState((s) => startSearch(s, { kind: 'paid', input: { tool: e.tool, query: e.query, ...(e.hosts.length ? { host: e.hosts } : {}), ...(e.remote ? { remote: true } : {}), ...(e.country ? { country: e.country } : {}), ...(e.location ? { location: e.location } : {}), days: e.days }, tool: e.tool, now }));
    if (twin) updateState((s) => finishSearch(s, id, { twinOf: twin }));
    results[n].search = id;
    // a search with a second source, and the second source, are each sent one time: the second source is the only retry
    const t = graph().rows.tools[e.tool];
    return { ...needOf(e, now, id), index: n, entry: e, ...(t.byCode ? { retried: true, twin } : {}) };
  };
  const needs = entries.map((e, i) => startNeed(e, i));
  // The twins come after every planned search of the file. The same role and place run one time in a period: a run, a run that was paid and
  // then failed, and one that is on its way all count.
  const since = periodStart(now, frequencyOf(profile));
  const roleAndPlace = (q) => JSON.stringify([String(q.query).toLowerCase(), String(q.location || '').toLowerCase(), q.remote === true]);
  const taken = (h) => h.paid === true || (h.paid === undefined && h.reserved === true);
  const pairsRun = (state, but) => new Set(searchOf(state).history.filter((h) => h.twinOf && h.id !== but && taken(h) && Date.parse(h.at) >= since).map((h) => roleAndPlace(h.input)));
  // `at`: its place in the order of the calls (a second source runs right after its first)
  const addCall = (e, index, twin, second, at = needs.length) => {
    const n = results.push({ index, tool: e.tool, twinOf: twin }) - 1;
    needs.splice(at, 0, { ...startNeed(e, n, twin), second });
  };
  // The limit is the round's: the call that names it keeps it for every later call of the round, also one that names none.
  const limit = updateState((st) => {
    const open = openRound(st);
    if (limitCents !== null) open.limit = limitCents;
    return open.limit ?? null;
  });
  const waits = (i, t, reason) => results.push({ index: i, tool: t.tool, twinOf: results[i].search, status: 'waits', reason });
  const mine = new Set(); // one time in a file too
  for (const [i, e] of given.entries()) {
    const t = twinOf(e);
    if (!t || mine.has(roleAndPlace(t))) continue;
    const pair = roleAndPlace(t);
    mine.add(pair);
    // One state change says whether this pair is new, so two files side by side cannot both add it.
    const state = updateState((st) => {
      const open = openRound(st);
      if ((open.waiting || []).some((w) => roleAndPlace(w.input) === pair)) return 'waiting';
      if (pairsRun(st).has(pair)) return 'ran';
      // With a limit, what is left is known only when every paid file of the round has run, so the twin waits for `J search round --done`.
      if (limit === null) return 'now';
      (open.waiting ||= []).push({ of: results[i].search, input: t });
      return 'added';
    });
    if (state === 'added' || state === 'waiting') waits(i, t, state === 'added' ? 'it runs at `J search round --done`, in what the spend limit leaves' : 'the same search already waits for `J search round --done`');
    else if (state === 'now') addCall({ ...t, days: lookBack(loadState(), t, now) }, i, results[i].search, false);
  }
  // the twins that waited: this call is the round's end, and it runs them in the room that is left
  for (const w of waited) {
    addCall({ ...w.input, days: lookBack(loadState(), w.input, now) }, results.length, w.of, false);
    needs.at(-1).waiting = w;
  }
  // one waiting search leaves the list when its call is sent, and comes back when nothing was sent
  const drop = (w) => updateState((st) => { const open = openRound(st); open.waiting = (open.waiting || []).filter((x) => x.of !== w.of); });
  const putBack = (w) => updateState((st) => { (openRound(st).waiting ||= []).push(w); });
  // nothing paid for a twin and for its second source: the other twins of this file are not sent either
  let twinsDown = false;
  const settle = (i, patch) => {
    Object.assign(results[i], patch);
    updateState((s) => finishSearch(s, results[i].search, { status: patch.status, found: patch.found || 0, new: patch.new || 0, ...(patch.posts ? { posts: patch.posts } : {}), paid: patch.paid === true, ...(patch.reason ? { reason: String(patch.reason).slice(0, 200) } : {}) }));
  };
  // One payment at a time. Each answer is ingested right after its own payment and before the next payment of the file, with the router
  // lock released (the lock covers the payment only), so an answer that is not saved to disk (the seller's terms) never waits in memory.
  const paid404 = new Set();
  let stopped = false;
  const markOf = (need, r) => ({ at: new Date().toISOString(), kind: need.kind, searchId: need.searchId, windowDays: need.windowDays, ingest: r.ingest });
  const ingestOne = async (need, r, mark) => {
    const i = need.index;
    const keep = mark !== null; // a supplier whose terms allow immediate use only is never saved: no mark
    const paidNow = !r.empty;
    if (foundOf(r.ingest) === 0) { if (!paidNow) free(need); if (keep) dropMark(mark); clearHeld(sigs[i]); settle(i, { status: 'empty', found: 0, new: 0, paid: paidNow, cost: r.cost || null, keys: [] }); return; }
    let out;
    try {
      out = await ingest({ obj: r.ingest, state: loadState(), profile, overlay: loadOverlay(), fetch, now, noClock: true, foundBy: need.searchId, windowDays: need.windowDays });
    } catch (e) {
      // A paid result is never paid for twice: a result that cannot be ingested is held with its reason.
      heldLine(need.searchId, sigs[i], 'ingest_failed', e.message);
      if (keep) dropMark(mark);
      settle(i, { status: 'held', paid: true, reason: `the result could not be ingested: ${e.message}`, cost: r.cost || null });
      return;
    }
    updateState((s) => { s.routed.lastCost = r.cost || s.routed.lastCost; });
    if (keep) dropMark(mark);
    clearHeld(sigs[i]);
    settle(i, { status: 'ok', found: foundOf(r.ingest), new: out.added, keys: out.keys || [], knownKeys: out.knownKeys || [], posts: out.posts, paid: true, cost: r.cost || null, ...(out.held && out.held.length ? { held: out.held } : {}), ...(out.refused && out.refused.length ? { refused: out.refused } : {}) });
  };
  const trySecond = (need) => {
    const tool = graph().rows.tools[need.tool].second;
    if (!tool) return;
    const at = needs.indexOf(need) + 1;
    addCall({ ...need.entry, tool }, results[need.index].index, need.twin, true, at);
    needs[at].waiting = need.waiting; // a twin that waited goes on waiting through its second source
  };
  // Each search takes its room as it is sent, and a twin its pair, in one state change: two files run side by side cannot both take the
  // last of the room or run one pair. The planned searches of a file come first. Returns why it is not sent, or null.
  const take = (need) => updateState((st) => {
    if (need.twin && !need.second && pairsRun(st, need.searchId).has(roleAndPlace(need.entry))) return 'the same search ran already in this period: not sent';
    if (!takeRoom(st, toolCents(need.tool))) return `no room left under the spend limit of ${openRound(st).limit} cents: not sent`;
    finishSearch(st, need.searchId, { reserved: true });
    return null;
  });
  const free = (need) => updateState((st) => giveRoom(st, toolCents(need.tool)));
  for (const need of needs) {
    const i = need.index;
    if (stopped) { settle(i, { status: 'not_run', reason: 'an earlier search of this file needs the person\'s approval; not sent' }); continue; }
    if (need.twin && twinsDown && !need.second) { settle(i, { status: 'not_run', reason: 'the LinkedIn search before it could not be run: not sent' }); continue; }
    if (paid404.has(need.kind) && !need.second) { settle(i, { status: 'not_run', reason: `${need.kind} already answered 404 in this file; not sent` }); continue; }
    const refused = take(need);
    if (refused) { if (need.waiting) drop(need.waiting); settle(i, { status: 'not_run', reason: refused }); continue; }
    if (need.waiting) drop(need.waiting);
    // the mark of a saved answer is kept the moment the answer arrives, before the router process closes
    let mark = null;
    const onResult = async (n, rr) => { if (rr.ok && rr.ingest.fullResultPath !== null) { mark = markOf(n, rr); keepMark(mark, update); } };
    const [r] = await runRound([need], { client, lock, onResult });
    if (r.ok) { await ingestOne(need, r, mark); continue; }
    if (r.needsApproval) {
      stopped = true;
      free(need);
      // A search that waited stays, so the `--done` after a yes sends it. When it needs the approval a second time, the answer was no
      // (or none): every waiting search goes, so that the round can close.
      // It goes to the front: the next `--done` sends it first.
      if (need.waiting && !need.waiting.asked) updateState((st) => { openRound(st).waiting.unshift({ ...need.waiting, asked: true }); });
      else if (need.waiting) updateState((st) => { openRound(st).waiting = []; });
      settle(i, { status: 'needs_approval', reason: r.reason });
      continue;
    }
    // a fault of the router on this computer would meet the second source too
    const local = ['wallet_unavailable', 'tenjin_missing', 'router_busy'].includes(r.status);
    if (r.prePay || r.unpaid || local) { free(need); if (need.waiting && local) putBack(need.waiting); settle(i, { status: 'not_run', reason: `${r.status}: ${r.reason}` }); if (need.second || local) twinsDown = twinsDown || Boolean(need.twin); else trySecond(need); continue; }
    if (isPaid404(r)) paid404.add(need.kind);
    heldLine(need.searchId, sigs[i], r.status, r.reason);
    settle(i, { status: 'held', paid: true, reason: `${r.status}: ${r.reason}` });
    trySecond(need);
  }
  // an entry that no answer reached (it cannot happen unless the round ended early) is not run
  for (const r of results) if (!r.status) settle(r.index, { status: 'not_run', reason: 'the round ended before this search' });
  return results;
}
