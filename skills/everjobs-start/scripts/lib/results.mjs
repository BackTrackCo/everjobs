// A hand-in of results to stored jobs and waiting posts: the cut of the old ingest and merge. It drops no job for a word, its age, place or pay.
import crypto from 'node:crypto';
import { contentHash } from './content.mjs';
import { isNever, isPage, TRACKING } from './sites.mjs';
import { Refused } from './store.mjs';
import { ALL_SYSTEMS, boardTarget, fetchBoard, parseBoardUrl } from './boards.mjs';
import { boardRefsOf, isFakeJob, noteFoundBoards, pool, readBoardFacts } from './boardsearch.mjs';
import { classifyLinks } from './employer.mjs';
import { jobSiteOf, siteLinksOf } from './platforms.mjs';
import { wantsForm } from './block.mjs';
import { companyTitleKey, updateState, loadState } from './shim.mjs';
import { screenJob } from './verify.mjs';
import { periodStart } from './gates.mjs';

export const CAREERS = 'The company\'s careers page';
const HN = { job: 'Hacker News jobs', comment: 'Hacker News, Who is hiring' };
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export function normalizeUrl(u) {
  let url;
  try { url = new URL(u); } catch { return String(u).trim(); } // a link with no scheme is kept as it came, never thrown on
  url.hash = '';
  for (const k of [...url.searchParams.keys()]) if (TRACKING.test(k)) url.searchParams.delete(k);
  url.hostname = url.hostname.toLowerCase();
  return url.toString().replace(/\/application\/?$/, '/application').replace(/\/+$/, '');
}
// A link that names one posting by its own id.
const proven = (url) => Boolean((parseBoardUrl(url) || {}).jobId);
const onBoard = (j) => (j.board && j.sourceId ? `${j.board} ${j.sourceId}` : null);
// Twins are compared by city and region, as before. A job with neither field has only the words of its place.
const oldPlace = (j) => (j.city === undefined && j.region === undefined ? j.place : `${j.city || ''}|${j.region || ''}`);
const placeText = (j) => j.rawLocation || [j.city, j.region, j.country].filter(Boolean).join(', ');

// ---- where a posting was found ---------------------------------------------------------------------------------------------------
// A web search result is a board link, a post (X, Reddit, LinkedIn), or the rest, by its URL alone.
export function resultKind(url) {
  let host = '';
  let pathname = '';
  try { ({ hostname: host, pathname } = new URL(url)); } catch {}
  const x = /(^|\.)(x|twitter)\.com$/.test(host);
  const reddit = /(^|\.)reddit\.com$/.test(host);
  const linkedin = /(^|\.)linkedin\.com$/.test(host) && /^\/(posts|feed\/update|pulse)\//.test(pathname);
  return { board: boardTarget([{ url }]), x, reddit, linkedin, post: x || reddit || linkedin, platform: isNever(url) };
}
const hostname = (u) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; } };
// The words for a form: the site of the result. `website` is the employer's own site, when the result names it.
export function foundOf(url, website = null) {
  const k = resultKind(url);
  if (k.x) return 'A post on X';
  if (k.reddit) return 'A post on Reddit';
  if (k.linkedin) return 'A post on LinkedIn';
  const site = jobSiteOf(url);
  if (site) return site;
  const host = hostname(url);
  const own = website && hostname(website);
  return (parseBoardUrl(url) || {}).ats || (own && host && (host === own || host.endsWith(`.${own}`))) ? CAREERS : 'A web search';
}
const foundOfPost = (post) => (post.source === 'hn' ? HN[post.kind] : foundOf(post.url));
// `found` is set once. Answers that wait were written without it, so the writer looks again.
export function setFound(job, found) {
  if (job.found || !found) return;
  job.found = found;
  if (job.answers && job.answers.waits && job.answers.waits.length) delete job.answers;
}

// ---- merge -----------------------------------------------------------------------------------------------------------------------
// A posting whose text changed: the reader's holds judged the old text, and a job that was read is read again.
function changedText(job) {
  delete job.readHolds;
  if (job.fit !== undefined || job.form) job.reread = 'posting changed after it was read';
}
const sameJobOnBoard = (a, b) => a.board && a.board === b.board && a.sourceId && a.sourceId === b.sourceId;

// Stores freshly read jobs. A job that is stored keeps its key. Returns the new keys. A job with no `found` came from a read of the employer.
export function mergeJobs(state, swept, nowIso) {
  dropEnded(state, Date.parse(nowIso) || Date.now());
  const added = [];
  // The stored jobs by board and job id, built once per merge.
  const byBoard = new Map();
  const index = (x) => { const k = onBoard(x); if (k && !byBoard.has(k)) byBoard.set(k, x); };
  for (const x of Object.values(state.jobs)) index(x);
  for (const raw of swept) {
    const { found = CAREERS, employerWebsite, via, place, applyLinks, sourceUrl, fromPost, platformLinks, employerPosting, employerWebsiteSource, hiringSystem, ...j } = raw;
    if (employerWebsite) j.website = employerWebsite;
    let key = normalizeUrl(j.url);
    // The same posting on the same board is the stored job under whatever link it came.
    let existing = state.jobs[key] || byBoard.get(onBoard(j));
    if (existing) key = existing.key;
    // Another job under the same link is its own record: only the same posting on the same board may change a title and a company.
    if (existing && companyTitleKey(existing) !== companyTitleKey(j) && !sameJobOnBoard(existing, j) && !(existing.marketplace && j.marketplace)) {
      key = `${key}#${sha(companyTitleKey(j)).slice(0, 10)}`;
      existing = state.jobs[key];
    }
    if (existing) {
      // A search snippet never replaces a whole text that is stored.
      if (j.snippet && !existing.snippet && existing.desc) { j.desc = existing.desc; delete j.snippet; }
      // A read with no place text or no pay keeps the stored one.
      const loc = j.rawLocation !== undefined ? j.rawLocation : existing.rawLocation;
      const salary = j.salary || existing.salary || null;
      const h = contentHash({ ...j, salary, rawLocation: loc });
      const changed = h !== existing.hash && !(contentHash({ ...j, salary, rawLocation: '' }) === existing.hash && (existing.rawLocation === undefined || existing.rawLocation === loc));
      // A page that was given for the job stays. A repeat that names no board does not wipe the one a board gave.
      const kept = {};
      if ((existing.paged && existing.paged.url) || (existing.board && !j.board)) for (const f of ['url', 'ats', 'board', 'sourceId', 'openConfirmed']) if (existing[f] !== undefined) kept[f] = existing[f];
      const other = j.foundBy && existing.foundBy && j.foundBy !== existing.foundBy ? [...new Set([...(existing.alsoFoundBy || []), j.foundBy])] : existing.alsoFoundBy;
      Object.assign(existing, { ...j, ...kept, salary, key, hash: changed ? h : existing.hash, firstSeen: existing.firstSeen || nowIso, lastSeen: nowIso, foundBy: existing.foundBy || j.foundBy, ...(other ? { alsoFoundBy: other } : {}), warnings: existing.warnings || j.warnings || [] });
      if (!j.snippet) delete existing.snippet;
      if (changed || !existing.place) existing.place = placeText(existing); // the place a form gave stays while the posting is the same
      index(existing);
      if (changed) changedText(existing);
      if (isClosed(existing) && existing.boardSays?.listed === false && onBoard(j)) reopen(existing, { listed: true });
      setFound(existing, found);
      continue;
    }
    // The same posting under another link: this link names a posting that a stored job is on, or the same company, title and place. A
    // different opening on the same board is a separate job. A marketplace project is its own link.
    const twin = j.marketplace ? null : Object.values(state.jobs).find((x) => !x.marketplace && ((proven(key) && x.url && normalizeUrl(x.url) === key) || (!isClosed(x) && companyTitleKey(x) === companyTitleKey(j) && oldPlace(x) === oldPlace(j) && !(x.sourceId && j.sourceId && x.sourceId !== j.sourceId) && !(x.board && j.board && x.board === j.board && x.sourceId !== j.sourceId))));
    if (twin) {
      twin.alsoAt = [...new Set([...(twin.alsoAt || []), key])];
      if (j.foundBy && twin.foundBy && j.foundBy !== twin.foundBy) twin.alsoFoundBy = [...new Set([...(twin.alsoFoundBy || []), j.foundBy])];
      twin.lastSeen = nowIso;
      setFound(twin, found);
      continue;
    }
    state.jobs[key] = { ...j, key, hash: contentHash(j), place: placeText(j), openConfirmed: j.openConfirmed !== undefined ? j.openConfirmed : Boolean(j.sourceId && j.board && ALL_SYSTEMS.includes(j.ats)), found, firstSeen: nowIso, lastSeen: nowIso, warnings: j.warnings || [] };
    index(state.jobs[key]);
    added.push(key);
  }
  return added;
}

// ---- posts -----------------------------------------------------------------------------------------------------------------------
// A post that left the queue is remembered by its text: it comes back only when its text changes.
const postHash = (p) => sha(String(p.text || '')).slice(0, 12);
export const postSeen = (state, p) => Boolean(state.postsDone && state.postsDone[p.url] && state.postsDone[p.url] === postHash(p));
const textNorm = (text) => String(text || '').toLowerCase().replace(/https?:\/\/\S+/gi, ' ').replace(/(?:^|\s)(?:@|u\/|r\/)[\w-]+/gi, ' ').replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
// The same post text under another link: equal once links, handles, case and punctuation are set aside.
function isCrossPostText(aText, bText) {
  const a = textNorm(aText);
  const b = textNorm(bText);
  if (a.length < 40 || b.length < 40) return false;
  if (a.split(' ').length < 7 || b.split(' ').length < 7) return false;
  return a === b;
}

// ---- the hand-in -----------------------------------------------------------------------------------------------------------------
const OUTCOMES = ['job', 'not_hiring', 'no_fit'];
const URL_OK = /^https?:\/\//i;
const objects = (name, list) => (list.some((x) => !x || typeof x !== 'object' || Array.isArray(x)) ? `${name} must hold objects only: rewrite the entry that is empty or not an object` : null);
// The raw results of every query as one list: a URL once, its first fields kept.
function flattenRaw(raw) {
  const seen = new Set();
  const out = [];
  for (const q of raw) for (const r of q.results || []) {
    if (!r || typeof r.url !== 'string' || !URL_OK.test(r.url)) continue;
    const key = r.url.replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}
// Code reads the URLs, drops repeats, keeps board links first, then posts, then the rest. A result that is none of the first two and has no
// title and company cannot be used.
function rawResults(raw) {
  if (!Array.isArray(raw) || !raw.every((q) => q && typeof q.query === 'string' && Array.isArray(q.results))) return { why: 'raw must be a list of {query, results[]}' };
  const bad = objects('a raw query result list', raw.flatMap((q) => q.results));
  if (bad) return { why: bad };
  const rank = (r) => { const k = resultKind(r.url); return k.board ? 0 : k.post ? 1 : 2; };
  const all = flattenRaw(raw);
  const usable = all.filter((r) => rank(r) < 2 || (isStr(r.title) && isStr(r.company)));
  return { results: usable.sort((a, b) => rank(a) - rank(b)), dropped: all.length - usable.length };
}
function badResults(results) {
  if (!Array.isArray(results)) return 'results must be a list';
  if (!results.length) return 'the list is empty';
  const none = objects('results', results);
  if (none) return none;
  for (const [i, r] of results.entries()) {
    const at = `result ${i}`;
    if (!isStr(r.url) || !URL_OK.test(r.url)) return `${at}: url is required`;
    for (const k of ['title', 'company', 'city', 'region', 'country', 'snippet', 'author']) if (r[k] !== undefined && typeof r[k] !== 'string') return `${at}: ${k} must be text`;
    if (r.remote !== undefined && typeof r.remote !== 'boolean') return `${at}: remote must be true or false`;
    if (r.postedAt !== undefined && r.postedAt !== null && (!isStr(r.postedAt) || Number.isNaN(Date.parse(r.postedAt)))) return `${at}: postedAt must be a date or null`;
    if (r.links !== undefined && !(Array.isArray(r.links) && r.links.every(isStr))) return `${at}: links must be a list of links`;
  }
  return null;
}
// Each fault of each posting is named in one answer.
function badPostings(list) {
  const none = objects('postings', list);
  if (none) return none;
  const bad = [];
  for (const [i, p] of list.entries()) {
    const at = `posting ${i}`;
    const f = [];
    if (p.employerWebsite !== undefined && p.employerWebsite !== null && typeof p.employerWebsite !== 'string') f.push(`${at}: employerWebsite must be text`);
    if (!isStr(p.title) || !isStr(p.employer)) f.push(`${at}: title and employer are required`);
    for (const k of ['city', 'region', 'country', 'employmentType']) if (typeof p[k] !== 'string') f.push(`${at}: ${k} must be a string`);
    if (typeof p.remote !== 'boolean') f.push(`${at}: remote must be true or false`);
    if (!(p.postedAt === null || isStr(p.postedAt)) || (p.postedAt && Number.isNaN(Date.parse(p.postedAt)))) f.push(`${at}: postedAt must be a date or null`);
    const s = p.salary;
    if (s !== null && !(s && typeof s === 'object' && ['min', 'max'].every((k) => s[k] === null || typeof s[k] === 'number') && typeof s.currency === 'string' && typeof s.period === 'string')) f.push(`${at}: salary must be null or {min, max, currency, period}`);
    if (!Array.isArray(p.applyLinks) || p.applyLinks.some((l) => !l || !isStr(l.url) || typeof l.publisher !== 'string')) f.push(`${at}: applyLinks must be a list of {url, publisher}`);
    else if (p.applyLinks.some((l) => !URL_OK.test(l.url))) f.push(`${at}: every apply link must start with http:// or https://`);
    if (typeof p.description !== 'string') f.push(`${at}: description must be text`);
    if (!isStr(p.sourceUrl)) f.push(`${at}: sourceUrl is required`);
    if (f.length) bad.push(f.join('; '));
  }
  return bad.length ? bad.join('; ') : null;
}
// Each post in a batch has at most one outcome, and a job needs its posting.
function badBatch(obj, posts) {
  if (!Array.isArray(obj.batch) || !obj.batch.every(isStr)) return 'batch must be a list of post links';
  if (!Array.isArray(obj.outcomes)) return 'outcomes must be a list: every post in the batch needs one';
  const bad = [];
  const seen = new Set();
  for (const o of obj.outcomes) {
    if (!o || !isStr(o.url) || !OUTCOMES.includes(o.outcome)) return `each outcome needs a url and one of ${OUTCOMES.join(', ')}`;
    if (seen.has(o.url)) return `post ${o.url} has two outcomes`;
    seen.add(o.url);
    if (!posts.has(o.url)) bad.push(`outcome for a post that is not in the queue: ${o.url}`);
    if (o.outcome === 'job' && !(obj.postings || []).some((p) => p && p.sourceUrl === o.url)) bad.push(`post ${o.url} is marked job but has no posting with that sourceUrl: the sourceUrl of a job is the link of its post`);
  }
  return bad.length ? bad.join('; ') : null;
}

const salaryText = (s) => (s ? `${s.min !== null && s.min === s.max ? s.min : `${s.min ?? ''}-${s.max ?? ''}`} ${s.currency}/${s.period}` : null);

// A web search result becomes a posting or a post for review. A platform result is used only from the result itself.
function webPostings(results, state, foundBy) {
  const out = { postings: [], posts: [] };
  const known = new Set(state.posts.map((p) => p.url));
  // `text`, the first 1,000 characters, is only the key of the duplicate check and of the seen-post hash. The whole text stays on the post.
  const queue = (r, source) => {
    const full = source === 'web' ? [r.title, r.snippet].filter(Boolean).join('\n') : String(r.snippet || r.title || '');
    const text = full.slice(0, 1000);
    if (known.has(r.url) || postSeen(state, { url: r.url, text })) return;
    known.add(r.url);
    out.posts.push({ url: r.url, author: r.author || '', postedAt: r.postedAt || null, text, ...(full.length > text.length ? { body: full } : {}), ...(Array.isArray(r.links) && r.links.length ? { links: r.links } : {}), status: 'new', source, ...(foundBy ? { foundBy } : {}) });
  };
  for (const r of results) {
    const k = resultKind(r.url);
    if (k.post) queue(r, k.x ? 'x' : k.reddit ? 'reddit' : 'linkedin');
    else if (!isStr(r.company)) queue(r, 'web');
    else out.postings.push({ title: r.title, employer: r.company, city: r.city || '', region: r.region || '', country: r.country || '', remote: r.remote === true, postedAt: r.postedAt || null, employmentType: '', salary: null, applyLinks: k.platform ? [] : [{ url: r.url, publisher: '' }], description: String(r.snippet || '').slice(0, 2000), sourceUrl: r.url, snippet: true });
  }
  return out;
}

// One posting to a job: a link to a board is read there, else the job is kept at its own link and marked as not confirmed open.
async function jobOfPosting(p, { getBoard, post, now }) {
  const salary = salaryText(p.salary);
  const asJob = { title: p.title, company: p.employer, city: p.city, region: p.region, country: p.country, ...(isStr(p.rawLocation) ? { rawLocation: p.rawLocation } : {}), remote: p.remote, posted: p.postedAt, type: p.employmentType, salary, desc: p.description };
  // only the warnings: what the old window dropped stays, with its date
  const screen = screenJob(asJob, {}, null, now);
  const old = screen.drop.includes('outside_date_window') && p.postedAt && !(post && post.source === 'hn') ? `posted ${String(p.postedAt).slice(0, 10)}` : null;
  const cl = classifyLinks(p.applyLinks);
  const links = { siteLinks: siteLinksOf(p.applyLinks), ...(p.employerWebsite ? { employerWebsite: p.employerWebsite } : {}) };
  // A project on a freelance marketplace has no employer name and no employer board.
  if (isStr(p.marketplace)) return { job: { ...asJob, url: (p.applyLinks[0] || { url: p.sourceUrl }).url, ats: null, board: null, ...links, warnings: [...screen.warnings, ...(old ? [old] : [])], openConfirmed: false, marketplace: p.marketplace } };
  if (cl.target) {
    const t = cl.target;
    const b = await getBoard(t);
    if (!b.ok) return { why: `its board ${t.ats}:${t.token} was not readable (${b.reason})`, note: `the board ${t.ats}:${t.token} was not read: ${b.reason}` };
    const job = b.jobs.find((j) => j.sourceId === String(t.jobId));
    if (!job) return { why: `the job is not on its board ${t.ats}:${t.token} any more (closed)`, closed: true };
    return { job: { ...job, ...links, openConfirmed: true, company: job.company && job.company !== t.token ? job.company : p.employer, salary: job.salary || salary, posted: job.posted || p.postedAt, warnings: [...screen.warnings, ...(old ? [`${old}, still open`] : [])] } };
  }
  // A job made from a post carries the post's own text. With no page to apply on, the text is the post: an address in it can be written to.
  const said = post ? String(post.body || post.text || '').replace(/\s+/g, ' ').trim() : '';
  const desc = said && (!p.applyLinks.length || said.length > p.description.length) ? said : p.description;
  const snippet = p.snippet || ['web', 'linkedin'].includes(post?.source);
  return { open: true, job: { ...asJob, desc, ...(snippet ? { snippet: true } : {}), url: (p.applyLinks.find((l) => !isNever(l.url)) || p.applyLinks[0] || { url: p.sourceUrl }).url, ats: null, board: null, ...links, warnings: [...screen.warnings, old ? `${old}, not confirmed open` : 'not confirmed open'], openConfirmed: false } };
}

// A hand-in: {raw: [{query, results}]} or {results} from a web finder, {postings} from a reader, or {batch, outcomes, postings} from the
// review of posts. A file of another shape is refused and nothing of it is stored. `found` sets where all of it was found, when the
// caller knows better than the link does.
export async function takeResults({ obj: given, fetch = globalThis.fetch, now = Date.now(), foundBy = null, found = null }) {
  const refuse = (why) => { throw new Refused('bad_file', why); };
  if (!given || typeof given !== 'object' || Array.isArray(given)) refuse('The file is one JSON object.');
  const obj = { ...given };
  // a model may write null for a remote flag that it does not know, and "" for a date that it does not know
  if (Array.isArray(obj.postings)) obj.postings = obj.postings.map((p) => (p && typeof p === 'object' ? { ...p, ...(p.remote === null ? { remote: false } : {}), ...(p.postedAt === '' ? { postedAt: null } : {}) } : p));
  const state = loadState();
  const batch = obj.batch !== undefined || obj.outcomes !== undefined;
  let postings = obj.postings || [];
  let web = { postings: [], posts: [] };
  let dropped = 0;
  if (!batch && (obj.raw !== undefined || obj.results !== undefined)) {
    let { results } = obj;
    if (obj.raw !== undefined) { const r = rawResults(obj.raw); if (r.why) refuse(r.why); ({ results, dropped } = r); }
    const why = badResults(results);
    if (why) refuse(why);
    web = webPostings(results, state, foundBy);
    postings = [];
  } else {
    if (!Array.isArray(postings)) refuse('postings must be a list');
    const why = badPostings(postings) || (batch ? badBatch(obj, new Set(state.posts.map((p) => p.url))) : !postings.length ? 'the list is empty' : null);
    if (why) refuse(why);
  }
  const out = { added: 0, keys: [], known: 0, posts: 0, items: postings.length + web.postings.length + web.posts.length, noBoardLink: 0, closedOnBoard: 0, dropped, refused: [], notes: [] };
  const refused = (p, why) => out.refused.push({ title: p.title || '', company: p.employer || '', url: p.sourceUrl || '', why });
  if (batch) {
    // A posting waits when its post has no outcome here: without one, the job would not get the text of the post.
    const waiting = new Set(obj.batch);
    for (const o of obj.outcomes) waiting.delete(o.url);
    for (const p of postings) if (waiting.has(p.sourceUrl)) refused(p, 'its post has no outcome in this file, so both wait for the next review');
    postings = postings.filter((p) => !waiting.has(p.sourceUrl));
  }
  postings = [...postings, ...web.postings];
  // Spacing alone is no change of a posting from a web or paid hand-in.
  if (!found) postings = postings.map((p) => ({ ...p, description: String(p.description ?? '').replace(/\s+/g, ' ').trim() }));
  const posts = new Map(state.posts.map((p) => [p.url, p]));
  const boards = new Map();
  const getBoard = (t) => {
    const id = `${t.ats}:${t.token}`;
    if (!boards.has(id)) boards.set(id, fetchBoard({ ats: t.ats, token: t.token, region: t.region || 'us', name: '' }, fetch));
    return boards.get(id);
  };
  const slots = [];
  await pool(postings.map((p, i) => [p, i]), 10, async ([p, i]) => {
    // A posting never gets the text of another post.
    const post = batch && obj.outcomes.some((o) => o.url === p.sourceUrl && o.outcome === 'job') ? posts.get(p.sourceUrl) : null;
    const r = await jobOfPosting(p, { getBoard, post, now });
    if (r.note && !out.notes.includes(r.note)) out.notes.push(r.note);
    if (r.closed) out.closedOnBoard++;
    if (!r.job) return refused(p, r.why);
    if (isFakeJob(r.job)) return refused(p, 'a demo board or a demo job, not a real job');
    if (r.open) out.noBoardLink++;
    const from = posts.get(p.sourceUrl);
    slots[i] = { ...r.job, found: found || (post ? foundOfPost(post) : foundOf(p.sourceUrl, p.employerWebsite)), foundBy: (from && from.foundBy) || foundBy || undefined };
  });
  const jobs = slots.filter(Boolean);
  updateState((s) => {
    out.keys = mergeJobs(s, jobs, new Date(now).toISOString());
    out.added = out.keys.length;
    out.known = jobs.length - out.added;
    noteFoundBoards(s, jobs);
    const urls = new Set(s.posts.map((p) => p.url));
    const texts = s.posts.map((p) => p.text).filter(Boolean);
    for (const p of web.posts) {
      if (urls.has(p.url) || texts.some((t) => isCrossPostText(t, p.text))) continue;
      urls.add(p.url);
      texts.push(p.text);
      s.posts.push(p);
      out.posts++;
    }
    if (batch) {
      // the posts with an outcome leave the queue
      const done = new Set(obj.outcomes.map((o) => o.url));
      for (const p of s.posts) if (done.has(p.url)) s.postsDone[p.url] = postHash(p);
      s.posts = s.posts.filter((p) => !done.has(p.url));
    }
  });
  return out;
}

// No page to apply on: no link off the never list, or a stop at the job's own link that no page there can end. A page result is final.
// J page refuses a job with one of these stops, so no helper gets it.
// The posting itself closed: the same role at a new link is a new job.
const isClosed = (j) => j.stop?.kind === 'closed' || j.left?.why === 'the posting closed';

// ---- a saved job that closed -------------------------------------------------------------------------------------------------------
// "Its board stopped listing it" and "its own page says it is closed" are facts, and code applies them: the job gets a `closed` stop.
// Nothing else closes a job, and a board that cannot be read closes none. The way back is J ok --again, or its board listing it again.
const mayBeOut = (j) => Boolean(j.end && ['sent', 'unknown'].includes(j.end.outcome));
export const isShut = (j) => j.stop?.kind === 'closed' && !mayBeOut(j);
// What the person did with it decides whether J status names it. Their yes goes: nothing is sent for a job that was taken out.
export function shut(job) {
  if (!isShut(job)) return;
  const asked = job.kept ? 'picked' : job.ok ? 'said yes to' : job.shown || job.answers ? 'were asked about' : null;
  if (asked) job.stop.asked = asked;
  delete job.ok;
  delete job.before?.yes;
}
// The same "not listed" does not close it again. After a page said "closed", the form is read again.
export function reopen(job, { listed = false } = {}) {
  if (listed) job.boardSays = { ...job.boardSays, says: 'listed', listed: true };
  else if (job.boardSays?.listed === false) job.boardSays.anyway = true;
  if (!job.stop?.board) delete job.form;
  delete job.stop;
}
// A form that is being filled, is filled, or may be out is never touched, nor a stop that holds an open tab or what a page asked for.
const mayClose = (j) => !(j.step || j.filled || j.left || mayBeOut(j) || ['closed', 'harmful_page', ...CLOSED_STOPS].includes(j.stop?.kind));
// Once a day, before jobs are listed or handed out: the boards of the saved jobs that can still be used, and of each closed one that the
// person picked or was asked about, are read. Then a job that its board no longer lists is closed. Gives null with nothing to do.
export function boardCheck(now = Date.now()) {
  const since = periodStart(now, 'day');
  const unlisted = (j) => mayClose(j) && j.boardSays?.says === 'not_listed' && !j.boardSays.anyway && Date.parse(j.boardSays.at) >= since;
  const due = (j) => ((mayClose(j) && (j.mark !== 'no' || wantsForm(j)) && !(Date.parse(j.firstSeen) >= since)) || (!j.left && isShut(j) && j.stop.asked))
    && !(Date.parse(j.boardSays?.at) >= since) && boardRefsOf(j).length > 0;
  const jobs = Object.values(loadState().jobs);
  const keys = jobs.filter(due).map((j) => j.key);
  if (!keys.length && !jobs.some(unlisted)) return null;
  return readBoardFacts({ keys, fetch: globalThis.fetch, since, load: loadState, update: updateState, now }).then(() => updateState((s) => {
    for (const j of Object.values(s.jobs).filter(unlisted)) {
      j.stop = { kind: 'closed', words: 'its board no longer lists it', at: new Date(now).toISOString(), board: true };
      shut(j);
    }
  }));
}
// As the earlier version did: a job that was left, closed or skipped goes after 90 days. What was sent is in its own record.
const KEEP_MS = 90 * 86400000;
export function dropEnded(state, now = Date.now()) {
  for (const [key, j] of Object.entries(state.jobs)) {
    if (j.step || j.filled || j.end || !(j.left || j.stop?.kind === 'closed' || (j.action === 'skip' && !wantsForm(j)))) continue;
    if (now - Date.parse(j.left?.at || j.stop?.at || j.lastSeen || j.firstSeen || j.addedAt) > KEEP_MS) delete state.jobs[key];
  }
}
export const CLOSED_STOPS = ['private_data', 'not_sent', 'email_code', 'bot_check', 'page_gives_orders', 'refused'];
export const needsPage = (j) => !j.paged && !j.left && !(j.end && ['sent', 'unknown'].includes(j.end.outcome)) && !(j.form && j.form.email) && (!isPage(j.url) || isNever(j.url) || Boolean(j.stop && ['sign_in', 'account', 'no_form'].includes(j.stop.kind))) && !['closed', ...CLOSED_STOPS].includes(j.stop?.kind);
