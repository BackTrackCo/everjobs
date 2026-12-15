import { graph } from './graph.mjs';
import { guardedFetch } from './net.mjs';
import { planIngest, persistIngest } from './ingest.mjs';
import { loadOverlay } from './overlay.mjs';
import { loadState, updateState } from './store.mjs';
import { sourceDue, frequencyOf } from './schedule.mjs';
import { normalizeUrl } from './dedupe.mjs';
import { remoteOf } from './profile.mjs';
import { cleanWords } from './hn.mjs';
import { FREELANCER_FRESH_MS, freelancerStale, iso, marketplacePosting, plainText } from './marketplace.mjs';
import { bump } from './store.mjs';

// The free freelance readers, run by the watcher when each is due (like Hacker News and the YC pages), only for a person whose
// `freelance` is `also` or `only`. Four sources, each read through guardedFetch with the `freelance` option (one host and one path each,
// GET only, logged out, no redirect followed): the Freelancer.com project API, Guru's list of the newest projects, We Work Remotely's
// category feeds and Himalayas' jobs feed. Code drops no project by what it says: whether a project is a fit, or contract work, is the
// review's call. The role words only put the projects in order (the ones that hold more of the person's words come first), and a run
// takes the first of them, the rest wait for the next run with the cursor held back, so none is dropped or lost. Code stores each project
// once and keeps a cursor for each source. Exact fields of an API (Himalayas' employment type) are still checked. Upwork is the one paid
// source (paid.mjs).
export const SOURCES = ['freelancer', 'guru', 'wwr', 'himalayas'];
const NAMES = { freelancer: 'Freelancer.com', guru: 'Guru', wwr: 'We Work Remotely', himalayas: 'Himalayas' };
const DAY = 86400000;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// The words a project must match: the person's own role, role words and variants (the same words Hacker News reads by), or the caller's.
export function wordsOf(profile, given) {
  const own = cleanWords(given);
  if (own.length) return own;
  const s = (profile && profile.search) || {};
  return cleanWords([s.role, ...(Array.isArray(s.roleWords) ? s.roleWords : []), ...(Array.isArray(s.variants) ? s.variants : [])]);
}
const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// How many of the person's entries a text holds (an entry holds when each of its words is in the text). Used only to put projects in order.
export function matchCount(text, words) {
  const t = String(text || '');
  return words.filter((w) => w.split(/\s+/).filter(Boolean).every((tok) => new RegExp(`(^|[^a-z0-9])${esc(tok)}`, 'i').test(t))).length;
}

// ---- the four readers: each returns {items: [{post, hits}], newest} and throws a short reason when the source did not answer or changed shape ----

async function get(url, fetch, accept, etag) {
  const res = await guardedFetch(url, { headers: { accept, ...(etag ? { 'if-none-match': etag } : {}) } }, fetch, { freelance: true });
  return res;
}

// One project of the API (a list entry or one project by its id) as a posting, or null when it is not a project. Reading only: no judgment.
function freelancerItem(p, words) {
  if (!p || !p.id || typeof p.title !== 'string' || typeof p.seo_url !== 'string' || p.deleted) return null;
  const at = Number(p.time_submitted || p.submitdate) * 1000;
  const skills = (p.jobs || []).map((j) => j && j.name).filter(Boolean);
  const text = `${p.title} ${p.description || ''} ${skills.join(' ')}`;
  const b = p.budget || {};
  const min = typeof b.minimum === 'number' ? b.minimum : null;
  const max = typeof b.maximum === 'number' ? b.maximum : null;
  const cur = (p.currency && p.currency.code) || 'USD';
  const salary = min === null && max === null ? null : { min, max, currency: cur, period: p.type === 'hourly' ? 'hour' : 'project' };
  const post = marketplacePosting({ site: NAMES.freelancer, title: p.title, url: `https://www.freelancer.com/projects/${p.seo_url}`, postedAt: iso(at), description: p.description, salary, employmentType: p.type === 'hourly' ? 'Freelance, hourly' : 'Freelance, fixed price', note: skills.length ? `Skills: ${skills.join(', ')}.` : '' });
  return post ? { post, hits: matchCount(text, words), at } : null;
}

const FREELANCER = 'https://www.freelancer.com/api/projects/0.1/projects/active/';
export async function readFreelancer({ fetch, words, since, sleep = sleepMs }) {
  const found = new Map();
  let newest = since;
  for (const [i, w] of words.slice(0, graph().freelanceRead.maxApiWords).entries()) {
    if (i > 0) await sleep(graph().freelanceRead.paceMs);
    const q = new URLSearchParams({ query: w, limit: '50', full_description: 'true', job_details: 'true', sort_field: 'time_updated' });
    const res = await get(`${FREELANCER}?${q}`, fetch, 'application/json');
    if (res.status !== 200) throw new Error(`http ${res.status}`);
    const body = await res.json();
    const list = body && body.result && body.result.projects;
    if (!Array.isArray(list)) throw new Error('the answer changed shape');
    for (const p of list) {
      const m = freelancerItem(p, words);
      if (!m) continue;
      if (m.at <= since) continue;
      newest = Math.max(newest, m.at);
      found.set(m.post.sourceUrl, { post: m.post, hits: m.hits, id: String(p.id) });
    }
  }
  return { items: [...found.values()], newest };
}

// One project by its id, for the 24 hour refresh: a project that is not found, deleted or no longer open is gone (the API's own status field).
const PROJECT = 'https://www.freelancer.com/api/projects/0.1/projects/';
export async function readFreelancerProject({ fetch, id }) {
  const q = new URLSearchParams({ full_description: 'true', job_details: 'true' });
  const res = await get(`${PROJECT}${encodeURIComponent(String(id))}/?${q}`, fetch, 'application/json');
  if (res.status === 404 || res.status === 410) return { gone: true };
  if (res.status !== 200) throw new Error(`http ${res.status}`);
  const body = await res.json();
  const p = body && body.result;
  if (!p || typeof p !== 'object') throw new Error('the answer changed shape');
  if (p.deleted || (typeof p.status === 'string' && p.status !== 'active')) return { gone: true };
  const m = freelancerItem(p, []);
  if (!m) throw new Error('the answer changed shape');
  return { post: m.post };
}
// One request for each id, in turn at the reader's pace: a pass stops after three failures in a row, and after `limit` requests. The ids
// it did not reach have no entry in the answer: they wait for a later pass (nothing is dropped). `gate.used` carries the pace across calls.
async function readEach(ids, { fetch, sleep, limit, gate }) {
  const got = new Map();
  let bad = 0;
  let n = 0;
  for (const id of ids) {
    if (n >= limit || bad >= 3) break;
    if (gate.used) await sleep(graph().freelanceRead.paceMs);
    gate.used = true;
    n++;
    try { got.set(id, await readFreelancerProject({ fetch, id })); bad = 0; } catch (e) { got.set(id, { error: e.message }); bad++; }
  }
  return got;
}

const AGO = { min: 60000, hr: 3600000, hour: 3600000, day: 86400000, week: 604800000, month: 2592000000 };
// "Posted 1 hr ago" as a time, against the read time.
export function guruAgo(text, now) {
  const m = /(\d+)\s*(min|hr|hour|day|week|month)/i.exec(String(text || ''));
  return m ? now - Number(m[1]) * AGO[m[2].toLowerCase()] : null;
}
// The list is server-rendered: one `jobRecord` block for each project. A page with no title in it is a changed layout, not an empty list.
export function parseGuru(html, now) {
  const out = [];
  for (const block of String(html).split(/<div class="record jobRecord"/).slice(1)) {
    const a = /<h2 class="jobRecord__title[^"]*">\s*<a [^>]*href="(\/jobs\/([^"/]+)\/(\d+))[^"]*"[^>]*>([^<]*)<\/a>/.exec(block);
    if (!a) continue;
    const posted = /Posted\s*<strong>([^<]*)<\/strong>/.exec(block);
    const budget = /<div class="jobRecord__budget">([\s\S]*?)<\/div>/.exec(block);
    const desc = /<p class="jobRecord__desc"[^>]*>([\s\S]*?)<\/p>/.exec(block);
    out.push({ id: a[3], path: a[1], title: plainText(a[4]), at: guruAgo(posted && posted[1], now), budget: budget ? plainText(budget[1]).replace(/\s*\|\s*/g, ' | ') : '', desc: desc ? plainText(desc[1]) : '' });
  }
  return out;
}
export async function readGuru({ fetch, words, since, now }) {
  const res = await get('https://www.guru.com/d/jobs/', fetch, 'text/html');
  if (res.status !== 200) throw new Error(`http ${res.status}`);
  const rows = parseGuru(await res.text(), now);
  if (!rows.length) throw new Error('the layout changed: no project title was found');
  let newest = since;
  const items = [];
  for (const r of rows) {
    if (r.at !== null) { if (r.at <= since) continue; newest = Math.max(newest, r.at); }
    const post = marketplacePosting({ site: NAMES.guru, title: r.title, url: `https://www.guru.com${r.path}`, postedAt: r.at === null ? null : iso(r.at), description: r.desc, employmentType: /hourly/i.test(r.budget) ? 'Freelance, hourly' : 'Freelance', note: r.budget ? `Budget: ${r.budget}.` : '' });
    if (post) items.push({ post, hits: matchCount(`${r.title} ${r.desc}`, words) });
  }
  return { items, newest };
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
// One feed for each category, read in turn. A feed answers with an ETag: the next read sends it back, and a 304 costs nothing.
export async function readWwr({ fetch, words, since, sleep = sleepMs, etags = {} }) {
  const found = new Map();
  const newTags = { ...etags };
  let newest = since;
  let answered = 0;
  const failed = [];
  for (const [i, cat] of graph().freelanceRead.wwrCategories.entries()) {
    if (i > 0) await sleep(graph().freelanceRead.paceMs);
    let res;
    try { res = await get(`https://weworkremotely.com/categories/${cat}.rss`, fetch, 'application/rss+xml', etags[cat]); } catch (e) { failed.push(`${cat}: ${e.message}`); continue; }
    if (res.status === 304) { answered++; continue; }
    if (res.status !== 200) { failed.push(`${cat}: http ${res.status}`); continue; }
    const rows = parseWwr(await res.text());
    answered++;
    const tagv = res.headers && typeof res.headers.get === 'function' ? res.headers.get('etag') : null;
    if (tagv) newTags[cat] = tagv;
    for (const r of rows) {
      if (r.at !== null) { if (r.at <= since) continue; newest = Math.max(newest, r.at); }
      if (r.type.toLowerCase() === 'full-time') continue; // the feed's own job type field: an exact check, and a post with no type is kept
      found.set(r.url, { hits: matchCount(`${r.title} ${r.text}`, words), post: { title: r.title, employer: r.company || 'We Work Remotely employer', city: '', region: '', country: '', remote: true, postedAt: r.at === null ? null : iso(r.at), employmentType: r.type, salary: null, applyLinks: [{ url: r.url, publisher: NAMES.wwr }], description: r.text.slice(0, 4000), sourceUrl: r.url } });
    }
  }
  if (!answered) throw new Error(failed[0] || 'no feed answered');
  return { items: [...found.values()], newest, etags: newTags, failed };
}

// Himalayas' terms ask for a visible link to the job on Himalayas as the source and the job's own applicationLink for the apply action.
export async function readHimalayas({ fetch, words, since, sleep = sleepMs }) {
  const found = new Map();
  let newest = since;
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
      newest = Math.max(newest, at);
      if (!/contract/i.test(String(j.employmentType))) continue;
      const desc = plainText(j.description || j.excerpt || '');
      const salary = typeof j.minSalary === 'number' || typeof j.maxSalary === 'number' ? { min: j.minSalary ?? null, max: j.maxSalary ?? null, currency: j.currency || 'USD', period: String(j.salaryPeriod || 'year').replace(/^annual$/, 'year') } : null;
      const place = Array.isArray(j.locationRestrictions) && j.locationRestrictions.length ? `Open to: ${j.locationRestrictions.join(', ')}. ` : '';
      found.set(j.applicationLink, { hits: matchCount(`${j.title} ${desc} ${(j.categories || []).join(' ')}`, words), post: { title: j.title, employer: j.companyName || 'Himalayas employer', city: '', region: '', country: '', remote: true, postedAt: iso(at), employmentType: 'Contract', salary, applyLinks: [{ url: j.applicationLink, publisher: NAMES.himalayas }], description: `${place}${desc.slice(0, 3800)}\n\nSource: Himalayas, ${String(j.guid || j.applicationLink).split('?')[0]}`, sourceUrl: j.applicationLink } });
    }
    cursor = body.nextCursor;
    if (reached || !cursor) break;
  }
  return { items: [...found.values()], newest };
}

// ---- one run ----
const READERS = { freelancer: readFreelancer, guru: readGuru, wwr: readWwr, himalayas: readHimalayas };

export const freelanceDue = (state, profile, now) => {
  if (!(profile.search && profile.search.role) || !['also', 'only'].includes(profile.freelance)) return false;
  const last = (state.freelance || {}).lastRunAt;
  return !last || sourceDue(Date.parse(last), now, frequencyOf(profile));
};

// The one posting ingest of the free reads (a free read is not a routed search round).
async function ingestFreelance({ postings, source, foundBy, profile, now, fetch, lines }) {
  const q = profile.search || {};
  const before = loadState().routed;
  const plan = await planIngest({ obj: { need: 'job_postings', status: 'fulfilled', query: { role: q.role, place: q.place || '', remote: remoteOf(profile) !== false, since: null }, postings }, state: loadState(), profile, overlay: loadOverlay(), fetch, now });
  for (const h of plan.held) lines.push(`freelance:${source}: ${h.detail.replace(/^routed:job_postings: /, '')}`);
  plan.held = [];
  plan.need = 'freelance';
  plan.foundBy = foundBy;
  plan.noClock = true;
  const r = persistIngest(plan, now);
  updateState((st) => { st.routed = before; });
  return r;
}

// The time of the last read of a Freelancer.com project, on its job (the one field the 24 hour check uses).
const stamp = (items) => updateState((st) => {
  for (const it of items) {
    const j = it.id && st.jobs[normalizeUrl(it.post.applyLinks[0].url)];
    if (j) { j.freelancerId = String(it.id); j.readAt = it.readAt; }
  }
});

// A stored Freelancer.com project that was not read in the last 24 hours (API terms, section 5) is read again by its id, oldest first, at
// the reader's pace and at most `refreshPerRun` for each pass: an open one goes through the one posting ingest (a changed text is a changed
// posting, as for any job: its review is asked again), one that is not found, deleted or closed ends the way a posting that left its board
// ends, and one that did not answer stays stale. A stale project is not handed to the check, a review or a list until a read works.
export async function refreshStored({ fetch, profile, now = Date.now(), sleep = sleepMs, ingest = null, gate = { used: false } }) {
  const lines = [];
  const finished = ['skipped', 'closed', ...graph().terminal];
  const due = Object.values(loadState().jobs).filter((j) => freelancerStale(j, now) && !finished.includes(j.status)).sort((a, b) => (Date.parse(a.readAt) || 0) - (Date.parse(b.readAt) || 0));
  if (!due.length) return { refreshed: 0, ended: 0, failed: 0, waiting: 0, lines };
  const got = await readEach(due.map((j) => j.freelancerId), { fetch, sleep, limit: graph().freelanceRead.refreshPerRun, gate });
  const open = [];
  const gone = [];
  let failed = 0;
  for (const j of due) {
    const r = got.get(j.freelancerId);
    if (!r) continue;
    if (r.error) { failed++; lines.push(`freelance:freelancer: refresh of project ${j.freelancerId} failed (${r.error}), it is held back`); } else if (r.gone) gone.push(j.key); else open.push({ key: j.key, post: r.post });
  }
  if (open.length) await (ingest || ((postings, source) => ingestFreelance({ postings, source, foundBy: 'freelance', profile, now, fetch, lines })))(open.map((x) => x.post), 'freelancer');
  const at = new Date(now).toISOString();
  updateState((st) => {
    for (const x of open) if (st.jobs[x.key]) st.jobs[x.key].readAt = at;
    for (const k of gone) {
      const j = st.jobs[k];
      if (!j) continue;
      if (graph().transitions[j.status] && graph().transitions[j.status].includes('closed')) { j.status = 'closed'; bump(j); j.statusAt = at; } else j.warnings = [...new Set([...(j.warnings || []), 'closed on its board'])];
    }
  });
  return { refreshed: open.length, ended: gone.length, failed, waiting: due.length - got.size, lines };
}

// For the work list: the refresh of the stored projects before a check, a review or a list reads them, and its failure lines as held lines.
export async function refreshFreelancer({ fetch, profile, now = Date.now(), sleep = sleepMs }) {
  if (!['also', 'only'].includes(profile.freelance)) return null;
  const r = await refreshStored({ fetch, profile, now, sleep });
  updateState((st) => { st.held = [...(st.held || []).filter((h) => !String(h.detail).startsWith('freelance:freelancer: refresh of')), ...r.lines.filter((l) => l.startsWith('freelance:freelancer: refresh of')).map((detail) => ({ reason: 'source_empty', detail }))]; });
  return r;
}

// Each source in turn, then each one's projects through the one posting ingest (a project is stored once, by its link). A source that fails
// writes one `freelance:<source>: <reason>` line and does not stop the others; its cursor stays.
export async function runFreelance({ fetch, profile, state = loadState(), now = Date.now(), sleep = sleepMs, words: given, only = null, foundBy = 'freelance', ingestImpl = null }) {
  const words = wordsOf(profile, given);
  const prev = state.freelance || {};
  const slice = foundBy !== 'freelance';
  const roleKey = JSON.stringify(words);
  const same = prev.roleKey === roleKey;
  const lines = [];
  const next = {};
  const results = {};
  const first = now - (profile.windowDays || 14) * DAY;
  let kept = 0;
  let fetched = 0;
  if (!words.length) return { words, fetched, kept, sources: {}, lines };
  const run = ingestImpl || ((postings, source) => ingestFreelance({ postings, source, foundBy, profile, now, fetch, lines }));
  const gate = { used: false };
  if (!only || only.includes('freelancer')) {
    const done = await refreshStored({ fetch, profile, now, sleep, ingest: run, gate });
    lines.push(...done.lines);
  }
  for (const [i, source] of SOURCES.entries()) {
    if (only && !only.includes(source)) continue;
    if (i > 0 && Object.keys(results).length) await sleep(graph().freelanceRead.paceMs);
    const mine = (!slice && same && prev[source]) || {};
    // Kept when the person's words change too. A carried project leaves only by age: when it is older than the look-back window (its post
    // date), or, with no post date, when it entered the carry that many days ago. No count limit.
    const carried = ((!slice && prev[source] && prev[source].carry) || []).filter((c) => {
      const at = c.post.postedAt ? Date.parse(c.post.postedAt) : Date.parse(c.since || '');
      return Number.isNaN(at) || at >= first;
    });
    const since = mine.lastAt ? Date.parse(mine.lastAt) : first;
    try {
      if (source === 'freelancer' && gate.used) await sleep(graph().freelanceRead.paceMs);
      const r = await READERS[source]({ fetch, words, since: Math.max(since, first), now, sleep, etags: same ? mine.etags || {} : {} });
      if (source === 'freelancer') gate.used = true;
      // A carried Freelancer.com project that was not read in the last 24 hours is read again by its id before it goes on: an open one
      // takes the new data, a gone one leaves, and one that did not answer (or waits for a later pass) stays in the carry, held back.
      let usable = carried;
      let heldBack = [];
      if (source === 'freelancer') {
        const stale = (c) => !c.id || !(Date.parse(c.readAt) > now - FREELANCER_FRESH_MS);
        const due = carried.filter(stale);
        if (due.length) {
          const got = await readEach(due.map((c) => c.id).filter(Boolean), { fetch, sleep, limit: graph().freelanceRead.refreshPerRun, gate });
          usable = [];
          for (const c of carried) {
            if (!stale(c)) { usable.push(c); continue; }
            const g = c.id && got.get(c.id);
            if (g && g.post) usable.push({ ...c, post: g.post, readAt: iso(now) }); else if (!g || g.error) heldBack.push(c);
            if (g && g.error) lines.push(`freelance:freelancer: refresh of project ${c.id} failed (${g.error}), it is held back`);
          }
        }
      }
      // The projects this read found and the ones an earlier run carried, minus the ones already stored: put in order (more of the
      // person's words first, then the newest), take the first of them, and carry the rest to the next run. None is dropped.
      const have = new Set(Object.keys(loadState().jobs || {}));
      const pool = new Map();
      for (const it of [...usable.map((c) => ({ since: c.since, id: c.id, readAt: c.readAt, post: c.post, hits: matchCount(`${c.post.title} ${c.post.description}`, words) })), ...r.items.map((x) => ({ ...x, readAt: iso(now) }))]) {
        const k = normalizeUrl(it.post.applyLinks[0].url);
        if (!have.has(k) && !pool.has(k)) pool.set(k, it);
      }
      const ordered = [...pool.values()].sort((a, b) => b.hits - a.hits || Date.parse(b.post.postedAt || 0) - Date.parse(a.post.postedAt || 0));
      const take = ordered.slice(0, graph().freelanceRead.perRun);
      const rest = ordered.slice(graph().freelanceRead.perRun);
      fetched += take.length;
      const out = take.length ? await run(take.map((x) => x.post), source) : { added: 0 };
      kept += out.added || 0;
      if (source === 'freelancer') stamp(take);
      results[source] = { found: r.items.length, added: out.added || 0, waiting: rest.length + heldBack.length, ...(out.keys && out.keys.length ? { keys: out.keys } : {}) };
      if (r.failed && r.failed.length) lines.push(`freelance:${source}: ${r.failed.length} feed${r.failed.length > 1 ? 's' : ''} did not answer (${r.failed[0]})`);
      next[source] = { lastAt: iso(r.newest), ...(r.etags ? { etags: r.etags } : {}), ...((rest.length || heldBack.length) && !slice ? { carry: [...rest, ...heldBack].map((x) => ({ since: x.since || iso(now), ...(x.id ? { id: x.id, readAt: x.readAt } : {}), post: { ...x.post, description: String(x.post.description || '').slice(0, 1500) } })) } : {}) };
    } catch (e) {
      lines.push(`freelance:${source}: ${e.message}`);
      results[source] = { error: e.message };
      next[source] = mine.lastAt || carried.length ? { ...mine, ...(carried.length ? { carry: carried } : {}) } : {};
    }
  }
  if (!slice) {
    updateState((s) => {
      s.freelance = { ...(s.freelance || {}), ...next, roleKey, lastRunAt: new Date(now).toISOString() };
      s.held = [...(s.held || []).filter((h) => !String(h.detail).startsWith('freelance:')), ...lines.map((detail) => ({ reason: 'source_empty', detail }))];
    });
  } else if (lines.length) {
    updateState((s) => { s.held = [...(s.held || []).filter((h) => !lines.includes(h.detail)), ...lines.map((detail) => ({ reason: 'source_empty', detail }))]; });
  }
  return { words, fetched, kept, sources: results, lines };
}
