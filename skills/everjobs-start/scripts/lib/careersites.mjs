import { ALL_SYSTEMS, splitPlace, strip } from './boards.mjs';
import { graph } from './graph.mjs';
import { RouterClient, runById, withRouterLock } from './router.mjs';

// The paid search of companies' own career sites (graph.json `rows.tools.career-sites`). Two router tools called by id: a count, then the
// postings, paid by the posting that is asked for. It counts first and then asks for that many postings, newest first, in batches. The
// router applies the person's spending limits. The first run of a search reads every posting that is still open (a skills search: the
// last 31 days), a later run what is new. Postings that a limit leaves are kept as a window of the search history, and the next run
// takes them.
export const TOOL = 'career-sites';
const DAY = 86400000;
const LEFT_DAYS = 180; // the source keeps a posting for 6 months
const cfg = () => graph().rows.tools[TOOL];

// Every hiring system that the free sweep reads is left out, so no posting is paid for that a sweep gets free. A system that the sweep
// learns to read leaves the paid search by itself.
export const excludedSystems = () => ALL_SYSTEMS.map((s) => cfg().sourceNames[s] || s);

const stamp = (ms) => new Date(ms).toISOString().slice(0, 19);
const frameOf = (age) => (age <= DAY + 60000 ? '24h' : age <= 7 * DAY + 60000 ? '7d' : '6m'); // the date filters cut the window; this only has to hold it
// The input of the count, and with `page` of one batch of postings. The count takes no description filter over 6 months, so a skills
// search counts over the last 31 days there.
export function searchInput(q, window, now, page = null) {
  const c = cfg();
  const frame = frameOf(now - Date.parse(`${window.since}Z`));
  return {
    time_frame: !page && q.skills && frame === '6m' ? '1m' : frame,
    title: q.query,
    ...(q.skills ? { description: q.skills } : {}),
    ...(q.place ? { location: q.place } : {}),
    ...(q.arrangement ? { ai_work_arrangement: q.arrangement.join(',') } : q.remote ? { ai_work_arrangement: c.remoteValues } : {}),
    ...(q.level ? { ai_experience_level: q.level.join(',') } : {}),
    exclude_source: excludedSystems().join(','),
    date_created_gte: window.since,
    date_created_lt: window.until,
    ...(page ? { limit: page.rows, offset: page.offset } : {}),
  };
}

// The one paid call: the count without `page`, else one batch of postings.
const call = (client, q, window, now, page = null) => runById(client, page ? cfg().searchTool : cfg().countTool, searchInput(q, window, now, page));
const units = (usd) => Math.round(usd * 1e6); // USDC has six decimals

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
// The new window (from the last run of this search that was counted, else its first look-back) and the windows that a limit left before.
// The entry's own `days` only narrows the window: it never reads again what an earlier run of this search read.
// A run that was counted and then stopped keeps what it did not buy, so the next run does not count and buy that time again.
export function windowsOf(history, q, now, { days, daysGiven }) {
  const same = history.filter((h) => sameSearch(h, q));
  const last = same.filter((h) => h.counted || ['ok', 'empty'].includes(h.status)).map((h) => Date.parse(h.at)).sort((a, b) => a - b).pop();
  const asked = now - days * DAY;
  const since = !last ? asked : daysGiven ? Math.max(last - 3600000, asked) : last - 3600000;
  const fresh = { since: stamp(since), until: stamp(now) };
  const kept = [...same].reverse().find((h) => Array.isArray(h.pending));
  const pending = (kept ? kept.pending : []).filter((w) => now - Date.parse(`${w.until}Z`) <= LEFT_DAYS * DAY);
  const expired = (kept ? kept.pending : []).filter((w) => !pending.includes(w)).reduce((n, w) => n + (w.total - w.offset), 0);
  return { fresh, pending, expired };
}

// Runs one search. `onKept(ingest)` is called after each paid answer, with all postings bought so far, so that a paid answer is on disk
// before the next payment. Returns {ok, status?, reason?, sent, needsApproval?, ingest, extra}: `extra` goes into the search history.
export async function searchCareerSites(q, { history = [], now = Date.now(), days, daysGiven = false, client = new RouterClient(), lock, onKept = () => {} } = {}) {
  const { fresh, pending, expired } = windowsOf(history, q, now, { days: days || (q.skills ? cfg().skillsFirstDays : cfg().firstDays), daysGiven });
  const count = units(cfg().countUsd);
  const row = units(cfg().rowUsd);
  const postings = [];
  const left = [];
  let spent = 0;
  let asked = 0;
  let failed = null;
  let counted = false;
  const ingestOf = () => ({ need: 'job_postings', status: 'fulfilled', query: { role: q.query, place: q.place || '', remote: q.remote === true, since: fresh.since }, postings: [...postings] });
  // One window, one batch after the other. Returns what is left of the window, or null.
  const buy = async (window) => {
    for (let offset = window.offset; offset < window.total;) {
      const here = { ...window, offset };
      const rows = Math.min(window.total - offset, cfg().batchRows);
      const r = await call(client, q, window, now, { rows, offset });
      if (!r.ok) { if (r.sent) spent += rows * row; failed = r; return here; }
      spent += rows * row;
      asked += rows;
      const got = rowsIn(r.body);
      if (!got) { failed = { sent: true, reason: 'shape: the answer holds no list of postings' }; return here; }
      postings.push(...got.map(postingOf).filter(Boolean));
      await onKept(ingestOf(), spent / 1e4);
      if (got.length < rows) return null;
      offset += rows;
    }
    return null;
  };
  await withRouterLock(async () => {
    try {
      await client.start();
      const c = await call(client, q, fresh, now);
      if (!c.ok) { if (c.sent) spent += count; failed = c; left.push(...pending); return; } // what a limit left before stays left
      spent += count;
      const total = c.body && c.body.count;
      if (!Number.isInteger(total) || total < 0) { failed = { sent: true, reason: 'shape: the answer holds no count' }; left.push(...pending); return; }
      counted = true;
      // the newest postings first, then what a limit left before; nothing is asked for at a count of zero
      for (const w of [...(total ? [{ ...fresh, total, offset: 0 }] : []), ...pending]) {
        const rest = failed ? w : await buy(w);
        if (rest) left.push(rest);
      }
    } catch (e) {
      failed = { sent: false, reason: `${e.code || 'failed'}: ${e.message}` };
      left.push(...pending);
    } finally {
      await client.close();
    }
  }, lock);
  // The router's sentence names the seller, which is not said before a payment. Its amount and its reason stay.
  const why = failed && failed.needsApproval ? String(failed.reason).replace(/One call to .+? costs /, 'This step of the search costs ') : null;
  if (why) failed = { ...failed, reason: why };
  const extra = {
    cents: spent / 1e4,
    ...(spent ? { rows: asked, pending: left, left: left.reduce((n, w) => n + (w.total - w.offset), 0) } : {}),
    ...(counted ? { counted } : {}),
    ...(why ? { approval: why.replace(/^needs_approval: /, '') } : {}),
    ...(expired ? { expired } : {}),
    ...(postings.length ? { systems: postings.reduce((m, p) => ({ ...m, [p.hiringSystem || 'other']: (m[p.hiringSystem || 'other'] || 0) + 1 }), {}) } : {}),
  };
  const approval = failed && failed.needsApproval ? { needsApproval: true } : {};
  // Postings that were bought are kept, whatever happened after them.
  if (failed && !postings.length) return { ok: false, sent: failed.sent, reason: failed.reason, extra, ...approval };
  return { ok: true, sent: true, ingest: ingestOf(), extra: { ...extra, ...(failed ? { reason: failed.reason } : {}) }, ...approval };
}
