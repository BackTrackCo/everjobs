import fs from 'node:fs';
import { reopen } from './store.mjs';
import path from 'node:path';
import zlib from 'node:zlib';
import { graph } from './graph.mjs';
import { SYSTEM_NAMES, systemOf } from './systems/index.mjs';
import { fetchBoard, parseBoardUrl } from './boards.mjs';
import { candidates, employerName, employerWords } from './employer.mjs';
import { mergeJobs, sha } from './dedupe.mjs';
import { effectiveProfile } from './overlay.mjs';
import { guardedFetch } from './net.mjs';
import { INDEX_HOSTS, NO_ZSTD, hasZstd, readJobIndex } from './jobindex.mjs';
import { isFakeBoard, isFakeJob } from './sweep.mjs';
import { screenJob } from './verify.mjs';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';

// The board read as a tool: a list of boards in the state a search box of title and place words, and
// a daily public data set (Stapply, `kalil0321/ats-scrapers`) that tells which boards are worth a live read. Every job that this module
// stores comes from the employer's own board, so its text and its open state are the board's. The data set's postings for the systems
// that no board read gives are filejobs.mjs.
export const READ_AT_ONCE = 10;
export const LISTS_BASE = 'https://raw.githubusercontent.com/kalil0321/ats-scrapers/main/ats-companies';
const DAY = 86400000;
const SLUG = /^[A-Za-z0-9._-]+$/;
// Every hiring system with a board list and a daily file: the three of graph.json and those of lib/systems/.
const hostNames = () => [...graph().hosts, ...SYSTEM_NAMES];
// A failed fetch of a list or a file is tried again after this time, not after a day.
export const RETRY_AFTER_MS = 10 * 60 * 1000;
// A sweep stores after each batch of boards, so a stopped command keeps what it already read.
export const STORE_BATCH = 50;
// The limit on one box sweep: the count of boards that the words select. It reads no content and is no usage budget: it stops a sweep
// whose words are too wide before it reads, and a flag goes past it. At the measured rate of 215 to 650 boards a minute, 13,000 boards
// are 20 to 60 minutes of reads (the slow end is the first measure).
export const SWEEP_BOARD_LIMIT = 13000;
// The limit is the one constant. The variable JOB_SEARCH_SWEEP_LIMIT can only lower it (a test does); it never raises it.
export const sweepLimit = () => Math.min(SWEEP_BOARD_LIMIT, Number(process.env.JOB_SEARCH_SWEEP_LIMIT) || SWEEP_BOARD_LIMIT);
export const SWEEP_BOARDS_PER_MINUTE = [215, 650]; // the slow end is the first measure; a timed run read 1,807 boards in under 167 seconds (650 a minute or more)
// A board read for these words is not read again in the same period: a sweep that was stopped goes on where it stopped.
export const wordsKey = (w) => sha(JSON.stringify(w)).slice(0, 12);
export const sweepEstimate = (n) => ({ boards: n, minutes: [Math.ceil(n / SWEEP_BOARDS_PER_MINUTE[1]), Math.ceil(n / SWEEP_BOARDS_PER_MINUTE[0])] });
export const overLimitLine = (est, limit) => `The words select ${est.boards} boards, over the limit of ${limit} (about ${est.minutes[0]} to ${est.minutes[1]} minutes of reads). Nothing was read. Narrow the words: more title words, a place, or the text words. Then run the sweep again, or add --past-limit to read them all.`;
// The region of the API to ask. Greenhouse has one API host: the EU API host does not resolve, and the US API answers for EU boards.
// Lever has two, and the US API answers 404 for an EU board, so Lever keeps the region of the link or the row.
export const apiRegion = (ats, region) => (ats === 'lever' && region === 'eu' ? 'eu' : 'us');
export const boardId = (b) => `${b.ats}:${b.region || 'us'}:${b.token}`;
export const boardsOf = (state) => (((state.search ||= {}).boards) ||= []);
const fresh = (e, now) => Boolean(e && e.at && now - Date.parse(e.at) < DAY);
const retryLater = (e, now) => Boolean(e && e.failedAt && now - Date.parse(e.failedAt) < RETRY_AFTER_MS);

// ---- the search box ----------------------------------------------------------------------------------------------------------
// {"title": [...], "place": [...], "remote": true, "text": [...], "country": ["US"]}. Title words are required. See
// `jobMatches` for the place rule of a live board and filejobs.mjs `rowRule` for a daily file row. On a live board `country` only adds
// matches: a live board often names no country, and the review gives the place verdict.
export function parseWords(raw) {
  const list = (k) => {
    const v = raw[k];
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new Error(`words.${k} must be a list of words`);
    return [...new Set(v.map((x) => x.trim().toLowerCase()).filter(Boolean))];
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('the words file is one JSON object: {"title": [...], "place": [...], "remote": true}');
  const w = { title: list('title'), place: list('place'), text: list('text'), remote: raw.remote === true };
  if (!w.title.length) throw new Error('the words file needs at least one title word (words.title)');
  // Set only when given, so a box without them keeps its key (`wordsKey`).
  const country = list('country').map((c) => c.toUpperCase());
  if (country.some((c) => !/^[A-Z]{2}$/.test(c))) throw new Error('words.country must be two-letter country codes, such as "US" or "GB"');
  if (country.length) w.country = country;
  // An old words file may still hold `perCompany`: it is ignored. No count drops a job. The round's room is the only count, and a job past it waits.
  return w;
}
// The place words read the whole place text of the board (`rawLocation`), as the index check reads `row.location`. A job stored before
// it was kept has only its city and region.
const placeHay = (job) => `${job.rawLocation ?? `${job.city || ''} ${job.region || ''}`} ${job.country || ''}`.toLowerCase();

// What a place text can say for a listed country: its code and its English names, lowercased.
export const countryNames = (code) => [code, ...['long', 'short'].map((style) => new Intl.DisplayNames(['en'], { type: 'region', style, fallback: 'code' }).of(code))].map((n) => n.toLowerCase());
// A live place text that names a listed country and no other place ("US", "Remote - United States"): every part of it, with the word
// "remote" and punctuation left out, is one of the names. A job that is open in each of its places (`openInEachPlace`) needs one such part.
const onlyCountry = (job, w) => {
  if (!w.country) return false;
  const names = new Set(w.country.flatMap(countryNames));
  const parts = String(job.rawLocation ?? `${job.city || ''} ${job.region || ''}`).split('|').map((p) => p.toLowerCase().replace(/remote|[(),;:/\u2013\u2014-]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const named = (p) => names.has(p);
  return parts.length > 0 && (job.openInEachPlace ? parts.some(named) : parts.every(named));
};

// A title word is in a title when it is in it with hyphens and spaces left out on both sides: "backend" is in "Back-End Engineer" and
// in "Back End Engineer", and "back end" is in "Backend Engineer".
const squash = (t) => String(t || '').toLowerCase().replace(/[\s-]+/g, '');
export const titleHas = (title, words) => { const t = squash(title); return words.some((x) => t.includes(squash(x))); };
// A normalized board job against the box. The text filter reads the posting text that the state keeps (the whole posting). Place rule: with place words, a job needs a place word or it is remote and
// remote is allowed. With no place words and remote on, only remote jobs stay. With neither, any place.
// With `country`, a place text that is only a listed country also stays.
export function jobMatches(job, w) {
  if (!titleHas(job.title, w.title)) return false;
  if (w.text.length) {
    const d = String(job.desc || '').toLowerCase();
    if (!w.text.some((t) => d.includes(t))) return false;
  }
  if (!w.place.length) return !w.remote || job.remote === true || onlyCountry(job, w);
  if (w.place.some((p) => placeHay(job).includes(p))) return true;
  return (w.remote && job.remote === true) || onlyCountry(job, w);
}
// A row of the daily file against the box: loose on purpose, since the live read decides. The same place rule.
export function rowMatches(row, w) {
  if (row.stale || !titleHas(row.title, w.title)) return false;
  const isRemote = row.remote === true || /remote/i.test(row.location);
  const country = () => onlyCountry({ rawLocation: row.location }, w);
  if (!w.place.length) return !w.remote || isRemote || country();
  const hay = `${row.location} ${row.country}`.toLowerCase();
  if (w.place.some((p) => hay.includes(p))) return true;
  return (w.remote && isRemote) || country();
}

// The demo and non-job boards (isFakeBoard, isFakeJob) live in sweep.mjs.
export { isFakeBoard, isFakeJob };

// ---- the board lists (CSV) and the daily job file, each fetched at most one time a day, the last good copy kept ----------------
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  const t = String(text).replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

async function fetchList(host, fetch) {
  let res;
  try {
    res = await guardedFetch(`${LISTS_BASE}/${host}.csv`, { headers: { accept: 'text/csv' } }, fetch);
  } catch (e) {
    return { reason: `request failed: ${e.message}` };
  }
  if (!res.ok) return { reason: `http ${res.status}` };
  let rows;
  try {
    rows = parseCsv(await res.text());
  } catch (e) {
    return { reason: `the list could not be read: ${e.message}` };
  }
  const head = (rows[0] || []).map((x) => x.trim().toLowerCase());
  const [iName, iSlug, iUrl] = ['name', 'slug', 'url'].map((k) => head.indexOf(k));
  if (iName < 0 || iSlug < 0) return { reason: 'the columns changed (no name and slug)' };
  // A slug is a token. A few rows (EU Lever boards) hold the board link in the slug column: the token and region come from the link.
  const cell = (r) => {
    const v = (r[iSlug] || '').trim();
    if (/^https?:\/\//i.test(v)) { const p = parseBoardUrl(v); return p && p.token && SLUG.test(p.token) ? [p.token, p.region || 'us'] : null; }
    return SLUG.test(v) ? [v, /\.eu\./.test(r[iUrl] || '') ? 'eu' : 'us'] : null;
  };
  const out = rows.slice(1).map((r) => ({ r, c: cell(r) })).filter((x) => x.c).map(({ r, c }) => [r[iName].trim(), c[0], c[1]]);
  if (!out.length) return { reason: 'the list has no boards' };
  return { rows: out };
}
const listsFile = () => path.join(stateDir(), 'board-lists.json');
const statusFile = () => path.join(stateDir(), 'board-index-status.json');
const indexFile = (host) => path.join(stateDir(), `board-index-${host}.json.gz`);
const readIndexCopy = (host) => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(indexFile(host))).toString('utf8')); } catch { return null; } };
// The copy is written to a temporary file in the same folder and renamed, so a stopped command never leaves half a file.
const writeIndexCopy = (host, v) => {
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  const tmp = `${indexFile(host)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(v)), { mode: 0o600 });
  fs.renameSync(tmp, indexFile(host));
};
const copyNote = (at, none) => (at ? `, using the copy from ${String(at).slice(0, 10)}` : none);

// Returns {lists: {host: [[name, slug, region]]}, notes: [...]}. A list that works is fetched at most one time a day. A failed fetch
// is tried again after RETRY_AFTER_MS, and each run that works with an old copy or with none says so.
export async function loadLists({ fetch, now = Date.now() }) {
  const saved = readJson(listsFile(), {});
  const notes = [];
  let dirty = false;
  for (const host of hostNames()) {
    const e = saved[host];
    if (fresh(e, now)) continue;
    if (retryLater(e, now)) { notes.push(`the ${host} board list (${e.reason})${copyNote(e.at, ', no copy yet')}`); continue; }
    const r = await fetchList(host, fetch);
    if (r.rows) saved[host] = { at: new Date(now).toISOString(), rows: r.rows };
    else {
      saved[host] = { ...(e || { rows: [] }), failedAt: new Date(now).toISOString(), reason: r.reason };
      notes.push(`the ${host} board list (${r.reason})${copyNote(saved[host].at, ', no copy yet')}`);
    }
    dirty = true;
  }
  if (dirty) writeJsonAtomic(listsFile(), saved);
  return { lists: Object.fromEntries(hostNames().map((h) => [h, (saved[h] || {}).rows || []])), notes };
}

// File reads that failed for one reason, with a copy of one age, as one group: they are told once.
export function byReason(failed) {
  const groups = new Map();
  for (const f of failed) { const k = `${f.reason}|${f.copy}`; groups.set(k, [...(groups.get(k) || []), f]); }
  return [...groups.values()];
}

// Returns {rows: {host: [row]}, notes, bytes}. With no ZSTD in this Node no request is made for the files. A host with no file and
// no copy has no rows, and the note says so.
export async function loadIndexes({ fetch, now = Date.now(), read = readJobIndex, zstd = hasZstd() }) {
  const rows = {};
  const notes = [];
  const failed = [];
  const status = readJson(statusFile(), {});
  let dirty = false;
  let bytes = 0;
  for (const host of INDEX_HOSTS) {
    const copy = readIndexCopy(host);
    if (fresh(copy, now)) { rows[host] = copy.rows; continue; }
    rows[host] = copy ? copy.rows : [];
    const copyAt = copy ? copy.at : null;
    if (!zstd) { failed.push({ host, reason: NO_ZSTD, copy: copyAt }); continue; }
    if (retryLater(status[host], now)) { failed.push({ host, reason: status[host].reason, copy: copyAt }); continue; }
    const r = await read(host, { fetch });
    if (r.ok) {
      bytes += r.bytes;
      rows[host] = r.rows;
      writeIndexCopy(host, { at: new Date(now).toISOString(), rows: r.rows });
      if (status[host]) { delete status[host]; dirty = true; }
    } else {
      status[host] = { failedAt: new Date(now).toISOString(), reason: r.reason };
      dirty = true;
      failed.push({ host, reason: r.reason, copy: copyAt });
    }
  }
  if (dirty) writeJsonAtomic(statusFile(), status);
  // Hosts that failed for the same reason are told once ("the ashby and lever job files (no ZSTD), no copy").
  for (const g of byReason(failed)) notes.push(`the ${g.map((x) => x.host).join(' and ')} job file${g.length > 1 ? 's' : ''} (${g[0].reason})${copyNote(g[0].copy, ', no copy')}`);
  return { rows, notes, bytes };
}

// ---- which boards have a match -------------------------------------------------------------------------------------------------
// The board of one system that a row names, by its link or by the company name in the lists, or null.
export function boardFinder(host, list = []) {
  const byName = new Map();
  for (const [name, slug, region] of list) if (!byName.has(employerName(name))) byName.set(employerName(name), { slug, region });
  return (row) => {
    const p = parseBoardUrl(row.url);
    if (p && p.ats === host && p.token && SLUG.test(p.token)) return { ats: host, token: p.token, region: apiRegion(host, p.region) };
    const hit = byName.get(employerName(row.company));
    if (hit) return { ats: host, token: hit.slug, region: apiRegion(host, hit.region) };
    // A career site on the employer's own host, with no name in the lists: the host is the board (teamtailor only).
    const token = systemOf(host)?.rowToken?.(row.url);
    return token ? { ats: host, token, region: apiRegion(host, 'us') } : null;
  };
}

export function selectBoards(indexRows, lists, w) {
  const found = new Map();
  let matched = 0;
  let unmapped = 0;
  for (const host of INDEX_HOSTS) {
    const boardOf = boardFinder(host, lists[host]);
    for (const row of indexRows[host] || []) {
      if (!rowMatches(row, w)) continue;
      matched++;
      const b = boardOf(row);
      if (!b) { unmapped++; continue; }
      const id = boardId(b);
      if (!found.has(id)) found.set(id, { ...b, name: row.company || b.token, from: 'data' });
    }
  }
  return { boards: found, matched, unmapped };
}

// ---- the sweep -----------------------------------------------------------------------------------------------------------------
export async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}
export const DROPPED_KEEP = 50;

// Reads one board and filters it at once, so memory holds only the matching jobs and never the whole list of the board.
async function readOneBoard(b, { w, eff, overlay, fetch, now, saved }) {
  const res = await fetchBoard(b, fetch);
  const facts = factsOf(b, res, saved);
  if (!res.ok) return { b, ok: false, facts, reason: res.reason, take: [], dropped: [] };
  const hits = res.jobs.filter((j) => !isFakeJob(j) && jobMatches(j, w));
  const mine = [];
  const dropped = [];
  for (const j of hits) {
    const screen = screenJob(j, eff, overlay, now, { source: 'watched' });
    if (screen.drop.length) { dropped.push({ title: j.title, company: j.company, url: j.url, reasons: screen.drop }); continue; }
    mine.push({ ...j, warnings: screen.warnings });
  }
  const take = mine.sort((a, c) => Date.parse(c.posted || 0) - Date.parse(a.posted || 0));
  return { b, ok: true, facts, open: res.jobs.length, matched: hits.length, take, dropped };
}

// `onBatch(part)` is called after each STORE_BATCH boards with {at, jobs, entries, ...}: the caller stores it, so a stopped command
// keeps what it already read. The return value has the sums, and only the boards that have a match in `counts`.
export async function runBoxSweep({ state, profile, overlay, words, fetch, now = Date.now(), readIndex = readJobIndex, zstd = hasZstd(), onBatch = null, batchSize = STORE_BATCH, limit = sweepLimit(), pastLimit = false, onSelected = null, skipReadSince = null, only = null }) {
  const w = parseWords(words);
  // `only` is a list of boards (the boards of named companies): the sweep reads those boards and no others, with no index read.
  const [{ lists, notes: listNotes }, idx] = only ? [{ lists: {}, notes: [] }, { rows: {}, notes: [], bytes: 0 }] : await Promise.all([loadLists({ fetch, now }), loadIndexes({ fetch, now, read: readIndex, zstd })]);
  const sel = only ? { boards: new Map(), matched: 0, unmapped: 0 } : selectBoards(idx.rows, lists, w);
  const boards = new Map(sel.boards);
  if (only) for (const b of only) boards.set(boardId(b), { ...b, region: apiRegion(b.ats, b.region) });
  else for (const b of boardsOf(state)) if ((b.from === 'model' || b.from === 'found') && b.token && SLUG.test(b.token)) boards.set(boardId(b), { ...b, region: apiRegion(b.ats, b.region) });
  const eff = effectiveProfile(profile, overlay);
  eff.windowDays = profile.windowDays || 14;
  const at = new Date(now).toISOString();
  const all = [...boards.values()].filter((b) => !isFakeBoard(b.token));
  const estimate = sweepEstimate(all.length);
  if (onSelected) onSelected(estimate);
  const notes = [...listNotes, ...idx.notes];
  const line = notes.length ? `Board data is not whole: ${notes.join('; ')}. The sweep went on with what it had, the model's picks and the found boards.` : null;
  if (all.length > limit && !pastLimit) {
    return { at, jobs: [], counts: [], noMatch: 0, unread: [], dropped: [], droppedTotal: 0, words: w, fileRowsMatched: sel.matched, unmappedRows: sel.unmapped, boardsRead: 0, boardsAsked: all.length, bytes: idx.bytes, estimate, stopped: overLimitLine(estimate, limit), line };
  }
  const readKey = wordsKey(w);
  const was = new Map(boardsOf(state).filter((b) => b.lastRead && b.lastWordsKey === readKey).map((b) => [boardId(b), Date.parse(b.lastRead)]));
  const todo = skipReadSince === null ? all : all.filter((b) => !(was.get(boardId(b)) >= skipReadSince));
  const skipped = all.length - todo.length;
  const saved = savedOnBoards(state);
  const counts = [];
  const unread = [];
  const dropped = [];
  const kept = [];
  let droppedTotal = 0;
  let noMatch = 0;
  let read = 0;
  for (let i = 0; i < todo.length; i += batchSize) {
    const results = await pool(todo.slice(i, i + batchSize), READ_AT_ONCE, (b) => readOneBoard(b, { w, eff, overlay, fetch, now, saved }));
    const part = { at, words: w, jobs: [], entries: [] };
    for (const r of results) {
      part.entries.push({ b: r.b, ok: r.ok, facts: r.facts });
      if (!r.ok) { unread.push({ board: `${r.b.ats}:${r.b.token}`, from: r.b.from, reason: r.reason }); continue; }
      read++;
      droppedTotal += r.dropped.length;
      for (const d of r.dropped) if (dropped.length < DROPPED_KEEP) dropped.push(d);
      part.jobs.push(...r.take);
      if (r.matched) counts.push({ board: `${r.b.ats}:${r.b.token}`, name: r.b.name, from: r.b.from, open: r.open, matched: r.matched, kept: r.take.length });
      else noMatch++;
    }
    kept.push(...part.jobs);
    if (onBatch) await onBatch(part);
  }
  return {
    at, jobs: kept, counts, noMatch, unread, dropped, droppedTotal, words: w,
    fileRowsMatched: sel.matched, unmappedRows: sel.unmapped, boardsRead: read, boardsAsked: all.length, skipped, bytes: idx.bytes, estimate, line,
  };
}

// ---- what a board says about the saved jobs ------------------------------------------------------------------------------------
// Listed, not listed, or the board could not be read. It changes no status, score or hash. A failed or empty read is `unread`, never
// `not_listed` (fetchBoard gives both as not ok). work.mjs takeOutUnlisted applies it, and a job closed that way is read again here.
// Every board link of one posting: the employer's posting, the job's own board, and the other links it was saved under.
export function boardRefsOf(job) {
  const ref = (ats, token, jobId, url) => (hostNames().includes(ats) && token && jobId && SLUG.test(token) ? { ats, token, jobId: String(jobId), region: apiRegion(ats, (parseBoardUrl(url || '') || {}).region) } : null);
  const link = (url) => { const p = parseBoardUrl(String(url || '')); return p && ref(p.ats, p.token, p.jobId, url); };
  const ep = job.employerPosting || {};
  const [ats, token] = String(job.board || '').split(':');
  return [ref(ep.system, ep.token, ep.jobId, ep.url), ref(ats, token, job.sourceId, job.url), ...[ep.url, job.url, ...(job.applyLinks || []), ...(job.alsoAt || [])].map(link)].filter(Boolean);
}
const boardKey = (b) => boardId(b).toLowerCase();
// The saved jobs that are still live or that the board check closed, by board, with every id each has there.
export function savedOnBoards(state) {
  const by = new Map();
  for (const j of Object.values(state.jobs || {})) {
    const mine = new Map();
    for (const r of graph().terminal.includes(j.status) && !j.closed ? [] : boardRefsOf(j)) mine.set(boardKey(r), [...(mine.get(boardKey(r)) || []), r.jobId.toLowerCase()]);
    for (const [board, ids] of mine) by.set(board, [...(by.get(board) || []), { key: j.key, ids, oneBoard: mine.size === 1 }]);
  }
  return by;
}
// One read of one board as facts for the saved jobs on it. Only the jobs known before the read get a fact, so a job stored while the
// board was read is never called "not listed". One link still listed keeps the job, so a job with links on two boards is never called
// "not listed" by one of them, and a `partial` read (an entry or a page may be missing) never says it.
function factsOf(b, res, saved) {
  const listed = new Set((res.ok ? res.jobs : []).map((j) => String(j.sourceId).toLowerCase()));
  return (saved.get(boardKey(b)) || []).map(({ key, ids, oneBoard }) => ({ key, says: res.ok && ids.some((id) => listed.has(id)) ? 'listed' : res.ok && !res.partial && oneBoard ? 'not_listed' : 'unread' }));
}
// `listed` is what the last good read said. A closed job that was off its board and is on it again comes back.
export function recordBoardFacts(state, facts, at) {
  for (const f of facts || []) {
    const job = state.jobs[f.key];
    if (!job) continue;
    const now = { ...job.boardSays, at, says: f.says };
    if (f.says === 'listed') {
      if (now.listed === false && job.closed) reopen(job);
      delete now.anyway;
    }
    if (f.says !== 'unread') now.listed = f.says === 'listed';
    job.boardSays = now;
  }
}
// The boards of these jobs, each read once a day (`since` is its start), at most READ_AT_ONCE at a time. Free requests.
export async function readBoardFacts({ keys, fetch, since, load, update, now = Date.now() }) {
  const state = load();
  const boards = new Map();
  for (const k of keys) {
    const job = state.jobs[k];
    if (!job || Date.parse((job.boardSays || {}).at) >= since) continue;
    for (const r of boardRefsOf(job)) boards.set(boardKey(r), r);
  }
  if (!boards.size) return 0;
  const saved = savedOnBoards(state);
  const facts = await pool([...boards.values()], READ_AT_ONCE, async ({ ats, token, region }) => factsOf({ ats, token, region }, await fetchBoard({ ats, token, region, name: '' }, fetch).catch(() => ({ ok: false })), saved));
  update((s) => recordBoardFacts(s, facts.flat(), new Date(now).toISOString()));
  return boards.size;
}

// Writes one batch of a box sweep. It stores jobs and notes boards; it never closes or removes a job.
export function persistBox(state, part) {
  const added = mergeJobs(state, part.jobs.map((j) => ({ ...j, foundBy: part.foundBy || 'sweep' })), part.at);
  const list = boardsOf(state);
  for (const { b, ok, facts } of part.entries) {
    recordBoardFacts(state, facts, part.at);
    const have = list.find((x) => boardId(x) === boardId(b));
    if (have) { if (ok) { have.lastRead = part.at; have.lastWordsKey = wordsKey(part.words); } } else list.push({ name: b.name, ats: b.ats, token: b.token, region: b.region || 'us', from: b.from, lastRead: ok ? part.at : null, ...(ok ? { lastWordsKey: wordsKey(part.words) } : {}) });
  }
  const prev = state.search.lastBox && state.search.lastBox.at === part.at ? state.search.lastBox : { at: part.at, words: part.words, boardsRead: 0, kept: 0, added: 0 };
  state.search.lastBox = { ...prev, boardsRead: prev.boardsRead + part.entries.filter((e) => e.ok).length, kept: prev.kept + part.jobs.length, added: prev.added + added.length };
  return added;
}

// A board joins the list as `found` when a search, a Hacker News post or a YC page finds a job on it.
export function noteFoundBoards(state, jobs) {
  const list = boardsOf(state);
  for (const j of jobs) {
    const ep = j.employerPosting;
    const [ats, token] = ep && ep.system && ep.token ? [ep.system, ep.token] : String(j.board || '').split(':');
    if (!hostNames().includes(ats) || !token || !SLUG.test(token)) continue;
    const link = parseBoardUrl((ep && ep.url) || j.url || '');
    const b = { ats, token, region: apiRegion(ats, link && link.ats === ats ? link.region : 'us') };
    if (!list.some((x) => boardId(x) === boardId(b))) list.push({ name: j.company || token, ...b, from: 'found', lastRead: null });
  }
}

// ---- J boards add, read, list --------------------------------------------------------------------------------------------------
const FIRST_SYSTEMS = ['greenhouse', 'lever', 'ashby'];
// A company name to a board: the employer's own board when its name matches (Greenhouse names its boards), or the one board that
// answers alone. Up to nine free requests. Returns {pick: {ats, token, name}} or {reason: 'none' | 'ambiguous'}.
export async function findBoardByName(text, fetch) {
  const words = employerWords(text);
  const answered = [];
  // The other systems are asked only when none of the first three answers, so a name that those find alone stays found.
  for (const systems of [FIRST_SYSTEMS, SYSTEM_NAMES]) for (const token of answered.length ? [] : candidates(text, null)) {
    for (const ats of systems) {
      const r = await fetchBoard({ ats, token, region: 'us', name: '' }, fetch);
      if (r.ok) answered.push({ ats, token, owned: ats === 'greenhouse' && employerName(r.jobs[0].company) === words.join(' '), name: ats === 'greenhouse' ? r.jobs[0].company : text });
    }
  }
  const owned = answered.filter((a) => a.owned);
  const pick = owned.length ? owned[0] : answered.length === 1 ? answered[0] : null;
  return pick ? { pick } : { reason: answered.length ? 'ambiguous' : 'none' };
}

// Each entry is a company name, or {name, board} with a guess: "ats:token" or a careers link. Code tries the guess, then the name step.
export async function addBoards(entries, state, { fetch }) {
  const list = boardsOf(state);
  const added = [];
  const already = [];
  const noBoard = [];
  for (const e of entries) {
    const name = String((e && e.name) || e || '').trim();
    const guess = e && typeof e === 'object' ? String(e.board || '').trim() : '';
    if (!name) continue;
    let pick = null;
    if (guess) {
      const m = /^([a-z]+):([A-Za-z0-9._-]+)$/.exec(guess);
      const p = m && hostNames().includes(m[1]) ? { ats: m[1], token: m[2], region: 'us' } : parseBoardUrl(guess);
      if (p && p.token && hostNames().includes(p.ats) && SLUG.test(p.token)) {
        const region = apiRegion(p.ats, p.region);
        if ((await fetchBoard({ ats: p.ats, token: p.token, region, name }, fetch)).ok) pick = { ats: p.ats, token: p.token, region };
      }
    }
    if (!pick) {
      const f = await findBoardByName(name, fetch);
      if (f.pick) pick = { ats: f.pick.ats, token: f.pick.token, region: 'us' };
      else { noBoard.push({ name, why: f.reason === 'ambiguous' ? 'more than one board could be theirs' : 'no board answered on a hiring system that is read' }); continue; }
    }
    const row = { name, ats: pick.ats, token: pick.token, region: pick.region };
    if (list.some((x) => boardId(x) === boardId(pick))) { already.push({ name, board: `${pick.ats}:${pick.token}` }); continue; }
    list.push({ ...row, from: 'model', lastRead: null });
    added.push({ ...row, board: `${pick.ats}:${pick.token}` });
  }
  return { added, already, noBoard };
}

// `J boards add` for the CLI and for the engine: tries each entry, stores the boards that answered (from: model), returns the lists.
export async function addAndStore(entries, { fetch, load, update }) {
  const r = await addBoards(entries, load(), { fetch });
  const boards = update((st) => { const keep = boardsOf(st); for (const b of r.added) if (!keep.some((x) => x.ats === b.ats && x.token === b.token && x.region === b.region)) keep.push({ name: b.name, ats: b.ats, token: b.token, region: b.region, from: 'model', lastRead: null }); return keep.length; });
  return { ...r, boards };
}
