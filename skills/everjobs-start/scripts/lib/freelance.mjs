import { graph } from './graph.mjs';
import { guardedFetch } from './net.mjs';
import { planIngest, persistIngest } from './ingest.mjs';
import { loadOverlay } from './overlay.mjs';
import { loadState, updateState } from './store.mjs';
import { normalizeUrl } from './dedupe.mjs';
import { remoteOf } from './profile.mjs';
import { iso, marketplacePosting, plainText } from './marketplace.mjs';

// The free freelance readers, run by a search of a slice (`J freelance read`), only for a person whose `freelance` is `also` or `only`. Two
// sources, each read through guardedFetch with the `freelance` option (one host and one path each, GET only, logged out, no redirect
// followed): We Work Remotely's category feeds and Himalayas' jobs feed. Code drops no project by what it says: whether a project is a fit,
// or contract work, is the review's call. Each run reads the whole look-back window again and skips the projects that are stored. Exact
// fields of an API (Himalayas' employment type, the feed's job type) are still checked. Upwork is the one paid source (reader.mjs).
export const SOURCES = ['wwr', 'himalayas'];
const NAMES = { wwr: 'We Work Remotely', himalayas: 'Himalayas' };
const DAY = 86400000;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the two readers: readWwr returns {items: [post], failed} and readHimalayas {items: [post]}; each throws a short reason when the source did not answer or changed shape ----

async function get(url, fetch, accept) {
  return guardedFetch(url, { headers: { accept } }, fetch, { freelance: true });
}

const tag = (xml, name) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml); return m ? m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '').trim() : ''; };
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
export function parseWwr(xml) {
  return String(xml).split('<item>').slice(1).map((item) => {
    const title = unxml(tag(item, 'title'));
    const link = unxml(tag(item, 'link'));
    const cut = title.indexOf(': ');
    const date = Date.parse(tag(item, 'pubDate'));
    return { company: cut > 0 ? title.slice(0, cut) : '', title: cut > 0 ? title.slice(cut + 2) : title, url: link.split('?')[0], at: Number.isNaN(date) ? null : date, text: plainText(unxml(tag(item, 'description'))), category: unxml(tag(item, 'category')), type: unxml(tag(item, 'type')).trim() };
  }).filter((r) => r.title && /^https:\/\/weworkremotely\.com\/remote-jobs\//.test(r.url));
}
// One feed for each category, read in turn (the 11 feeds can be 5 MB each).
export async function readWwr({ fetch, since, sleep = sleepMs }) {
  const found = new Map();
  let answered = 0;
  const failed = [];
  for (const [i, cat] of graph().freelanceRead.wwrCategories.entries()) {
    if (i > 0) await sleep(graph().freelanceRead.paceMs);
    let res;
    try { res = await get(`https://weworkremotely.com/categories/${cat}.rss`, fetch, 'application/rss+xml'); } catch (e) { failed.push(`${cat}: ${e.message}`); continue; }
    if (res.status !== 200) { failed.push(`${cat}: http ${res.status}`); continue; }
    const rows = parseWwr(await res.text());
    answered++;
    for (const r of rows) {
      if (r.at !== null && r.at <= since) continue;
      if (r.type.toLowerCase() === 'full-time') continue; // the feed's own job type field: an exact check, and a post with no type is kept
      found.set(r.url, { title: r.title, employer: r.company || 'We Work Remotely employer', city: '', region: '', country: '', remote: true, postedAt: r.at === null ? null : iso(r.at), employmentType: r.type, salary: null, applyLinks: [{ url: r.url, publisher: NAMES.wwr }], description: r.text.slice(0, 4000), sourceUrl: r.url });
    }
  }
  if (!answered) throw new Error(failed[0] || 'no feed answered');
  return { items: [...found.values()], failed };
}

// Himalayas: a sample of the newest jobs (`himalayasPages` pages of 20) each run. Its terms ask for a visible link to the job on Himalayas as the source and the job's own applicationLink for the apply action.
export async function readHimalayas({ fetch, since, sleep = sleepMs }) {
  const found = new Map();
  let cursor = null;
  for (let page = 0; page < graph().freelanceRead.himalayasPages; page++) {
    if (page > 0) await sleep(graph().freelanceRead.paceMs);
    const q = new URLSearchParams({ limit: '20', ...(cursor ? { cursor } : {}) });
    const res = await get(`https://himalayas.app/jobs/api?${q}`, fetch, 'application/json');
    if (res.status !== 200) throw new Error(`http ${res.status}`);
    const body = await res.json();
    if (!body || !Array.isArray(body.jobs)) throw new Error('the answer changed shape');
    let reached = false;
    for (const j of body.jobs) {
      if (!j || typeof j.title !== 'string' || !/^https:\/\/himalayas\.app\//.test(String(j.applicationLink))) continue;
      const at = Number(j.pubDate) * 1000;
      if (at <= since) { reached = true; continue; }
      if (!/contract/i.test(String(j.employmentType))) continue;
      const desc = plainText(j.description || j.excerpt || '');
      const salary = typeof j.minSalary === 'number' || typeof j.maxSalary === 'number' ? { min: j.minSalary ?? null, max: j.maxSalary ?? null, currency: j.currency || 'USD', period: String(j.salaryPeriod || 'year').replace(/^annual$/, 'year') } : null;
      const place = Array.isArray(j.locationRestrictions) && j.locationRestrictions.length ? `Open to: ${j.locationRestrictions.join(', ')}. ` : '';
      found.set(j.applicationLink, { title: j.title, employer: j.companyName || 'Himalayas employer', city: '', region: '', country: '', remote: true, postedAt: iso(at), employmentType: 'Contract', salary, applyLinks: [{ url: j.applicationLink, publisher: NAMES.himalayas }], description: `${place}${desc.slice(0, 3800)}\n\nSource: Himalayas, ${String(j.guid || j.applicationLink).split('?')[0]}`, sourceUrl: j.applicationLink });
    }
    cursor = body.nextCursor;
    if (reached || !cursor) break;
  }
  return { items: [...found.values()] };
}

// ---- one run ----
const READERS = { wwr: readWwr, himalayas: readHimalayas };

// The projects of each source through the one posting ingest (a project is stored once, by its link), for the search `foundBy`. A source that
// fails writes one `freelance:<source>: <reason>` line and does not stop the others.
export async function runFreelance({ fetch, profile, now = Date.now(), sleep = sleepMs, foundBy }) {
  const lines = [];
  const results = {};
  const first = now - (profile.windowDays || 14) * DAY;
  let kept = 0;
  let fetched = 0;
  const q = profile.search || {};
  const run = async (postings, source) => {
    const skipWas = (loadState().routed || {}).skipReason;
    const plan = await planIngest({ obj: { need: 'job_postings', status: 'fulfilled', query: { role: q.role, place: q.place || '', remote: remoteOf(profile) !== false, since: null }, postings }, state: loadState(), profile, overlay: loadOverlay(), fetch, now });
    for (const h of plan.held) lines.push(`freelance:${source}: ${h.detail.replace(/^routed:job_postings: /, '')}`);
    plan.held = [];
    plan.need = 'freelance';
    plan.foundBy = foundBy;
    plan.noClock = true;
    const r = persistIngest(plan, now);
    updateState((s) => { s.routed.skipReason = skipWas; }); // a free read is not a routed search round: it changes nothing else of `routed`
    return r;
  };
  for (const [i, source] of SOURCES.entries()) {
    if (i > 0 && Object.keys(results).length) await sleep(graph().freelanceRead.paceMs);
    try {
      const r = await READERS[source]({ fetch, since: first, now, sleep });
      // The projects of this read that are not stored yet: the ones of the whole look-back window, none dropped.
      const have = new Set(Object.keys(loadState().jobs || {}));
      const fresh = r.items.filter((post) => !have.has(normalizeUrl(post.applyLinks[0].url)));
      fetched += fresh.length;
      const out = fresh.length ? await run(fresh, source) : { added: 0 };
      kept += out.added || 0;
      results[source] = { found: r.items.length, added: out.added || 0, ...(out.keys && out.keys.length ? { keys: out.keys } : {}) };
      if (r.failed && r.failed.length) lines.push(`freelance:${source}: ${r.failed.length} feed${r.failed.length > 1 ? 's' : ''} did not answer (${r.failed[0]})`);
    } catch (e) {
      lines.push(`freelance:${source}: ${e.message}`);
      results[source] = { error: e.message };
    }
  }
  if (lines.length) updateState((s) => { s.held = [...(s.held || []).filter((h) => !lines.includes(h.detail)), ...lines.map((detail) => ({ reason: 'source_empty', detail }))]; });
  return { fetched, kept, sources: results, lines };
}
