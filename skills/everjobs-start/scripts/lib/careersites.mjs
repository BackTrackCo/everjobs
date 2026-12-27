import { spawnSync } from 'node:child_process';
import { ALL_SYSTEMS, splitPlace, strip } from './boards.mjs';
import { graph } from './graph.mjs';
import { withRouterLock } from './router.mjs';
import { findTenjin } from './tenjin.mjs';

// The paid search of companies' own career sites (graph.json `rows.tools.career-sites`). It is paid by the posting that is asked for, with
// `tenjin pay`, not through the router. That command does not check the person's spending limits, so this file does, before each payment:
// no payment above the limit for one call, and none past what is left of the daily limit. It counts first and then asks for that many
// postings, newest first, in as many payments as the limits allow. The first run of a search reads every posting that is still open (a
// skills search: the last 31 days), a later run what is new. Postings that a limit leaves are kept as a window of the search history, and
// the next run takes them.
export const TOOL = 'career-sites';
const DAY = 86400000;
const PAY_TIMEOUT_MS = 180000;
const LEFT_DAYS = 180; // the source keeps a posting for 6 months
const cfg = () => graph().rows.tools[TOOL];

// Every hiring system that the free sweep reads is left out, so no posting is paid for that a sweep gets free. A system that the sweep
// learns to read leaves the paid search by itself.
export const excludedSystems = () => ALL_SYSTEMS.map((s) => cfg().sourceNames[s] || s);

const stamp = (ms) => new Date(ms).toISOString().slice(0, 19);
const frameOf = (age) => (age <= DAY + 60000 ? '24h' : age <= 7 * DAY + 60000 ? '7d' : '6m'); // the date filters cut the window; this only has to hold it
// `count` asks how many; a page asks for the postings. The count takes no description filter over 6 months (the source answers 400 after
// it was paid), so a skills search counts over the last 31 days there.
export function searchUrl(q, window, now, page = null) {
  const c = cfg();
  const frame = frameOf(now - Date.parse(`${window.since}Z`));
  const p = {
    time_frame: !page && q.skills && frame === '6m' ? '1m' : frame,
    title: q.query,
    ...(q.skills ? { description: q.skills } : {}),
    ...(q.place ? { location: q.place } : {}),
    ...(q.arrangement ? { ai_work_arrangement: q.arrangement.join(',') } : q.remote ? { ai_work_arrangement: c.remoteValues } : {}),
    ...(q.level ? { ai_experience_level: q.level.join(',') } : {}),
    exclude_source: excludedSystems().join(','),
    date_created_gte: window.since,
    date_created_lt: window.until,
    ...(page ? { limit: String(page.rows), offset: String(page.offset), description_format: 'text' } : {}),
  };
  return `${c.url}${page ? '' : '-count'}?${Object.entries(p).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

const defaultRun = (args) => {
  const bin = findTenjin();
  if (!bin) return { code: 1, stdout: '', missing: true };
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: PAY_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status === null ? 1 : r.status, stdout: r.stdout || '' };
};
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const atomic = (m) => (m && /^\d+$/.test(String(m.atomic)) ? Number(m.atomic) : null);
const units = (usd) => Math.round(usd * 1e6); // USDC has six decimals
const usdText = (n) => String(n / 1e6);

// What one payment may cost now, from the live limits and balance: {max} in atomic units, or {why} when nothing may be paid.
export function roomOf(run = defaultRun) {
  const r = run(['status', '--json']);
  if (r.missing) return { why: 'tenjin_missing: no command to pay with' };
  const j = json(r.stdout);
  const d = j && j.ok === true && j.data;
  const cap = d && atomic(d.caps && d.caps.maxAutoSpend);
  const win = d && d.window;
  const committed = win && atomic(win.committed);
  if (!d || cap === null || committed === null) return { why: 'limits_unread: the spending limits could not be read' };
  if (d.enabled === false) return { why: 'paused: paid tools are paused' };
  const budget = win.budget === null ? Infinity : atomic(win.budget);
  if (budget === null) return { why: 'limits_unread: the daily limit could not be read' };
  const balance = atomic(d.wallet && d.wallet.balance);
  const day = budget - committed - (atomic(win.reserved) || 0);
  const max = Math.max(0, Math.min(cap, day, balance === null ? Infinity : balance));
  return { max, by: max === cap ? 'the limit for one call' : max === day || day <= 0 ? 'the daily limit' : 'the balance' };
}

// One payment. {ok, body} or {ok: false, sent, reason}: `sent` false only when the command says that no money left.
function pay(url, price, run) {
  const r = run(['pay', url, '--json', '--yes', '--max-price', usdText(price)]);
  const j = json(r.stdout);
  if (j && j.ok === true && j.data && j.data.body !== undefined) return { ok: true, body: j.data.body };
  const e = (j && j.error) || {};
  const sent = !(['REFUSED', 'POLICY_REFUSED', 'USAGE', 'REGISTRY_MISMATCH', 'WALLET_MISSING'].includes(e.code) || /Nothing (was|has)|Check the URL/.test(e.fix || ''));
  return { ok: false, sent: sent && !r.missing, reason: `${e.code || 'no_answer'}: ${String(e.message || 'the payment command gave no answer').slice(0, 160)}` };
}

// ---- the answer's rows as postings ------------------------------------------------------------------------------------------------
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const list = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const salaryOf = (r) => {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const min = num(r.ai_salary_min_value) ?? num(r.ai_salary_value);
  const max = num(r.ai_salary_max_value) ?? num(r.ai_salary_value);
  return min === null && max === null ? null : { min, max, currency: str(r.ai_salary_currency), period: str(r.ai_salary_unit_text).toLowerCase() || 'year' };
};
export function postingOf(r) {
  const title = str(r && r.title);
  const employer = str(r && r.organization);
  const url = str(r && r.url);
  if (!title || !employer || !/^https:\/\//i.test(url)) return null;
  const places = list(r.locations_normalized).length ? list(r.locations_normalized) : list(r.locations_derived);
  const allowed = list(r.ai_remote_location);
  const remote = /^remote/i.test(str(r.ai_work_arrangement)) || r.location_type === 'TELECOMMUTE';
  const text = strip(r.description_text);
  const posted = Date.parse(str(r.date_posted));
  const system = str(r.source);
  const rawLocation = [...places, ...(remote && allowed.length ? [`Remote (${allowed.join(', ')})`] : [])].join(' | ');
  return {
    title, employer, ...splitPlace(places[0] || ''), country: '', ...(rawLocation ? { rawLocation } : {}), remote,
    postedAt: Number.isFinite(posted) ? new Date(posted).toISOString() : null,
    employmentType: list(r.employment_type).join(', '), salary: salaryOf(r),
    applyLinks: [{ url, publisher: 'employer' }], description: text, sourceUrl: url,
    ...(/^[a-z0-9._-]{1,30}$/.test(system) ? { hiringSystem: system } : {}),
  };
}
const rowsIn = (body) => (Array.isArray(body) ? body : ['jobs', 'data', 'results'].map((k) => body && body[k]).find(Array.isArray) || null);

// ---- one search ------------------------------------------------------------------------------------------------------------------
const sameSearch = (h, q) => h.kind === 'paid' && h.input && h.input.tool === TOOL && String(h.input.query).toLowerCase() === q.query.toLowerCase()
  && String(h.input.place || '').toLowerCase() === String(q.place || '').toLowerCase() && (h.input.remote === true) === (q.remote === true)
  && String(h.input.skills || '').toLowerCase() === String(q.skills || '').toLowerCase()
  && String(h.input.level || '') === String(q.level || '') && String(h.input.arrangement || '') === String(q.arrangement || '');
// The new window (from the last good run of this search, else its first look-back) and the windows that a limit left before.
export function windowsOf(history, q, now, { days, daysGiven }) {
  const same = history.filter((h) => sameSearch(h, q));
  const last = daysGiven ? null : same.filter((h) => ['ok', 'empty'].includes(h.status)).map((h) => Date.parse(h.at)).sort((a, b) => a - b).pop();
  const fresh = { since: stamp(last ? last - 3600000 : now - days * DAY), until: stamp(now) };
  const kept = [...same].reverse().find((h) => Array.isArray(h.pending));
  const pending = (kept ? kept.pending : []).filter((w) => now - Date.parse(`${w.until}Z`) <= LEFT_DAYS * DAY);
  const expired = (kept ? kept.pending : []).filter((w) => !pending.includes(w)).reduce((n, w) => n + (w.total - w.offset), 0);
  return { fresh, pending, expired };
}

// Runs one search. `onKept(ingest)` is called after each paid answer, with all postings bought so far, so that a paid answer is on disk
// before the next payment. Returns {ok, status?, reason?, sent, ingest, extra}: `extra` goes into the search history.
export async function searchCareerSites(q, { history = [], now = Date.now(), days, daysGiven = false, run = defaultRun, lock, onKept = () => {} } = {}) {
  const { fresh, pending, expired } = windowsOf(history, q, now, { days: days || (q.skills ? cfg().skillsFirstDays : cfg().firstDays), daysGiven });
  const count = units(cfg().countUsd);
  const row = units(cfg().rowUsd);
  const postings = [];
  const left = [];
  let spent = 0;
  let asked = 0;
  let limit = null;
  let failed = null;
  const ingestOf = () => ({ need: 'job_postings', status: 'fulfilled', query: { role: q.query, place: q.place || '', remote: q.remote === true, since: fresh.since }, postings: [...postings] });
  // One window, one payment after the other, each no larger than the limits allow. Returns what is left of the window, or null.
  const buy = async (window) => {
    for (let offset = window.offset; offset < window.total;) {
      const here = { ...window, offset };
      const room = roomOf(run);
      if (room.why) { failed = { sent: false, reason: room.why }; return here; }
      const rows = Math.min(window.total - offset, Math.floor(room.max / row), cfg().maxRows);
      if (rows < 1) { limit = room.by; return here; }
      const r = pay(searchUrl(q, window, now, { rows, offset }), rows * row, run);
      if (!r.ok) { if (r.sent) spent += rows * row; failed = r; return here; }
      spent += rows * row;
      asked += rows;
      const got = rowsIn(r.body);
      if (!got) { failed = { sent: true, reason: 'shape: the answer holds no list of postings' }; return null; }
      postings.push(...got.map(postingOf).filter(Boolean));
      await onKept(ingestOf(), spent / 1e4);
      if (got.length < rows) return null;
      offset += rows;
    }
    return null;
  };
  await withRouterLock(async () => {
    const room = roomOf(run);
    if (room.why) { failed = { sent: false, reason: room.why }; return; }
    if (room.max < count) { failed = { sent: false, reason: `limit: ${room.by} leaves nothing for this search` }; return; }
    const c = pay(searchUrl(q, fresh, now), count, run);
    if (!c.ok) { if (c.sent) spent += count; failed = c; left.push(...pending); return; } // what a limit left before stays left
    spent += count;
    const total = c.body && c.body.count;
    if (!Number.isInteger(total) || total < 0) { failed = { sent: true, reason: 'shape: the answer holds no count' }; left.push(...pending); return; }
    // the newest postings first, then what a limit left before; nothing is asked for at a count of zero
    for (const w of [...(total ? [{ ...fresh, total, offset: 0 }] : []), ...pending]) {
      const rest = failed ? w : await buy(w);
      if (rest) left.push(rest);
    }
  }, lock);
  const extra = {
    cents: spent / 1e4,
    ...(spent ? { rows: asked, pending: left, left: left.reduce((n, w) => n + (w.total - w.offset), 0) } : {}),
    ...(limit ? { leftBy: limit } : {}),
    ...(expired ? { expired } : {}),
    ...(postings.length ? { systems: postings.reduce((m, p) => ({ ...m, [p.hiringSystem || 'other']: (m[p.hiringSystem || 'other'] || 0) + 1 }), {}) } : {}),
  };
  // Postings that were bought are kept, whatever happened after them.
  if (failed && !postings.length) return { ok: false, sent: failed.sent, reason: failed.reason, extra };
  return { ok: true, sent: true, ingest: ingestOf(), extra: { ...extra, ...(failed ? { reason: failed.reason } : {}) } };
}
