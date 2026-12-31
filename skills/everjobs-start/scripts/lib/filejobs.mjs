import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { graph } from './graph.mjs';
import { parseBoardUrl, payOf, splitPlace, strip } from './boards.mjs';
import { boardFinder, countryNames, loadLists, pool, titleHas, wordsKey, parseWords, RETRY_AFTER_MS } from './boardsearch.mjs';
import { FILE_WARNINGS, fileImproves, mergeJobs, normalizeUrl } from './dedupe.mjs';
import { effectiveProfile } from './overlay.mjs';
import { INDEX_HOSTS, LIGHT_COLUMNS, NO_ZSTD, hasZstd, openJobFile, readManifest } from './jobindex.mjs';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { isNeverAutomated } from './platforms.mjs';
import { companyTitleKey } from './store.mjs';
import { isFakeJob } from './sweep.mjs';
import { screenJob } from './verify.mjs';

// The sweep's second part: postings that no live board read gives, taken from the daily public files. Three steps:
// the light columns of every system (one local copy each, fetched again only when the file changed), the link and company of the
// rows that the box selects, then the posting text of the new ones. Every stored job is marked as not confirmed open.
export const FILE_SOURCE = 'company career sites, from a public daily list';
export const FILES_AT_ONCE = 3;
const SHORT_TEXT = 200;
const PAY_COLUMNS = ['salary_min', 'salary_max', 'salary_currency', 'salary_period', 'salary_summary'];
const DAY = 86400000;

// Every system of the manifest but the job boards and public job services (graph.json): those repeat employers' postings under their
// own links. Of a system with a live reader only the rows that name no board are taken: no board read gives them.
export const fileSystems = (names) => names.filter((n) => !graph().fileJobBoards.includes(n)).sort();

// The platform's English names of a country, each as a whole word. A two-letter short name ("US", "UK") counts only in capitals, so
// that "join us" is no country. The code itself is not looked for: "CA" and "DE" are also US states.
const namedBy = (code) => ['long', 'short'].map((style) => new Intl.DisplayNames(['en'], { type: 'region', style, fallback: 'none' }).of(code)).filter(Boolean)
  .map((name) => new RegExp(`(?<!\\p{L})${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, name.length > 2 ? 'iu' : 'u'));

// The pay of a row's salary columns as the file holds it, or null: its numbers, else its own summary text. For a posting whose text
// gives no pay. Nothing is converted, and a number with no period says so.
export function filePay(row) {
  const [min, max] = [row.salary_min, row.salary_max].map((v) => (Number.isFinite(v) ? v : null));
  const { salary_currency: currency, salary_period: period } = row;
  if (min !== null || max !== null) {
    const range = min === null ? `max ${max}` : max === null ? `min ${min}` : min === max ? `${min}` : `${min}-${max}`;
    return `${[range, currency].filter(Boolean).join(' ')}${period ? `/${period}` : ' (period not given)'}`;
  }
  const summary = strip(row.salary_summary).slice(0, 300);
  const columns = [currency, period].filter(Boolean).join('/');
  return summary ? `${summary}${columns ? ` (${columns})` : ''}` : null;
}

// ---- which rows the box takes ----------------------------------------------------------------------------------------------------
// A row is {title, location, country, remote}. Returns a function of a row: does the box take it.
export function rowRule(w) {
  const listed = new Set(w.country || []);
  const names = new Set([...listed].flatMap(countryNames));
  const inText = [...listed].flatMap(namedBy);
  // the listed countries that the place words name: every row filed under one of them is in a wanted place
  const whole = new Set([...listed].filter((c) => countryNames(c).some((n) => w.place.includes(n))));
  return (row) => {
    if (!titleHas(row.title, w.title)) return false;
    const remote = row.remote === true || /remote/i.test(row.location);
    const hay = (w.country ? row.location : `${row.location} ${row.country}`).toLowerCase();
    const placed = w.place.some((p) => hay.includes(p));
    const anywhere = !w.place.length && !w.remote;
    let takes;
    if (!w.country) takes = placed || (w.remote && remote) || anywhere;
    else {
      const here = listed.has(row.country);
      const bare = row.location.trim().toLowerCase();
      takes = anywhere ? here : placed || whole.has(row.country) || (here && ((w.remote && remote) || !bare || names.has(bare)));
      // a remote row that carries another country's code and names a listed country in its place ("Remote - US or Canada")
      takes ||= !here && Boolean(row.country) && remote && row.remote !== false && (w.remote || anywhere) && inText.some((re) => re.test(row.location));
    }
    // a remote row with no country code can be open anywhere: the review reads where from its text
    return takes || (w.remote && remote && !row.country);
  };
}

// ---- the local copies ------------------------------------------------------------------------------------------------------------
const dir = () => path.join(stateDir(), 'daily-files');
const manifestFile = () => path.join(dir(), 'manifest.json');
const failedFile = () => path.join(dir(), 'failed.json');
const copyFile = (host) => path.join(dir(), `${host}.rows`);
const doneFile = () => path.join(dir(), 'done.json');
// The dictionary pages of the day (jobindex.mjs). Older ones are removed by the next sweep.
const pagesDir = () => path.join(dir(), 'pages');
const prunePages = (now) => {
  let names = [];
  try { names = fs.readdirSync(pagesDir()); } catch { return; }
  for (const n of names) { const f = path.join(pagesDir(), n); if (now - fs.statSync(f).mtimeMs > DAY) fs.rmSync(f, { force: true }); }
};

// The pages only save a download between the boxes of one search: each stored job has its text in the store.
// When they cannot be removed, the read goes on all the same.
export const dropPages = () => { try { fs.rmSync(pagesDir(), { recursive: true, force: true }); } catch { /* the next read tries again */ } };

// A copy is a run of blocks, each a length and a gzip of one JSON value: a head, then the rows of one row group as columns. So a
// reader holds one block at a time.
function* blocksOf(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const len = Buffer.alloc(4);
    while (fs.readSync(fd, len, 0, 4, null) === 4) {
      const body = Buffer.alloc(len.readUInt32BE(0));
      if (fs.readSync(fd, body, 0, body.length, null) !== body.length) throw new Error('the copy is cut short');
      yield JSON.parse(zlib.gunzipSync(body).toString('utf8'));
    }
  } finally {
    fs.closeSync(fd);
  }
}
const writeBlock = (fd, value) => {
  const body = zlib.gzipSync(JSON.stringify(value), { level: 4 });
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  fs.writeSync(fd, len);
  fs.writeSync(fd, body);
};
const headOf = (host) => { try { for (const b of blocksOf(copyFile(host))) return b; } catch { return null; } return null; };

// Reads the light columns of a system's whole file into its copy. Stale rows are left out.
async function copyRows(host, version, { fetch, now, stats }) {
  const file = await openJobFile(host, { fetch });
  const missing = file.missing([...LIGHT_COLUMNS, 'url']);
  if (missing.length) throw new Error(`the file has no column ${missing.join(', ')}`);
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const tmp = `${copyFile(host)}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    writeBlock(fd, { version, etag: file.etag, at: new Date(now).toISOString() });
    for (let i = 0; i < file.groups.length; i++) {
      const block = { n: [], title: [], location: [], country: [], remote: [], posted: [] };
      (await file.readGroup(i, LIGHT_COLUMNS)).forEach((r, k) => {
        if (r.is_stale === true || typeof r.title !== 'string') return;
        block.n.push(file.groups[i].start + k);
        block.title.push(r.title);
        block.location.push(r.location || '');
        block.country.push(String(r.country_iso || '').toUpperCase());
        block.remote.push(typeof r.is_remote === 'boolean' ? r.is_remote : null);
        block.posted.push(r.posted_at ? String(r.posted_at) : null);
      });
      writeBlock(fd, block);
    }
    fs.renameSync(tmp, copyFile(host));
  } finally {
    fs.closeSync(fd);
    stats.bytes += file.stats.bytes;
    fs.rmSync(tmp, { force: true });
  }
}

// The rows of a system's copy that the box takes.
function selectRows(host, rule) {
  const rows = [];
  let head = null;
  for (const b of blocksOf(copyFile(host))) {
    if (!head) { head = b; continue; }
    for (let i = 0; i < b.n.length; i++) {
      const row = { title: b.title[i], location: b.location[i], country: b.country[i], remote: b.remote[i], posted: b.posted[i] };
      if (rule(row)) rows.push({ ...row, host, n: b.n[i] });
    }
  }
  return { rows, etag: head.etag };
}

// The manifest, fetched at most once a day, the last good one kept.
async function loadManifest({ fetch, now, notes }) {
  const saved = readJson(manifestFile(), {});
  const copy = () => (saved.systems ? `, using the list of ${saved.at.slice(0, 10)}` : ', so the daily files are not read');
  if (saved.at && now - Date.parse(saved.at) < DAY) return saved;
  if (saved.failedAt && now - Date.parse(saved.failedAt) < RETRY_AFTER_MS) { notes.push(`the list of daily files (${saved.reason})${copy()}`); return saved; }
  const r = await readManifest({ fetch });
  const next = r.ok ? { at: new Date(now).toISOString(), systems: r.systems, stale: r.stale } : { ...saved, failedAt: new Date(now).toISOString(), reason: r.reason };
  writeJsonAtomic(manifestFile(), next);
  if (!r.ok) notes.push(`the list of daily files (${r.reason})${copy()}`);
  return next;
}

// The copy of one system, up to date when it can be. Returns false when there is no copy. A failed read keeps the old copy, is tried
// again after RETRY_AFTER_MS, and every run that goes on without the new file says so.
async function freshCopy(host, version, { fetch, now, stats, failures, failed }) {
  const head = headOf(host);
  if (head && head.version === version) return true;
  const was = failed[host];
  let reason = was && now - Date.parse(was.at) < RETRY_AFTER_MS ? was.reason : null;
  if (!reason) {
    try {
      await copyRows(host, version, { fetch, now, stats });
      delete failed[host];
      return true;
    } catch (e) {
      reason = e.message;
      failed[host] = { at: new Date(now).toISOString(), reason };
    }
  }
  failures.push({ host, reason, copy: head ? head.at.slice(0, 10) : null });
  return Boolean(head);
}

// One line for each reason, with the systems it hit.
function failureNotes(failures) {
  const groups = new Map();
  for (const f of failures) { const k = `${f.reason}|${f.copy}`; groups.set(k, [...(groups.get(k) || []), f]); }
  return [...groups.values()].map((g) => {
    const names = g.map((f) => f.host);
    const which = names.length > 5 ? `${names.slice(0, 5).join(', ')} and ${names.length - 5} more` : names.join(', ');
    return `the daily file of ${which} (${g[0].reason})${g[0].copy ? `, using the copy of ${g[0].copy}` : ', not searched'}`;
  });
}

// ---- storing ---------------------------------------------------------------------------------------------------------------------
const placeOf = (location) => { const p = splitPlace(location); return { ...p, place: `${p.city}|${p.region}` }; };
// What the state already has: its links, and the company, title and place of its jobs that are not closed. A job that a file row can still
// improve (`fileImproves`) blocks no row of its place, and on its links only a row under another company or title (`open`).
function storedJobs(state) {
  const links = new Set();
  const open = new Map();
  const here = new Set();
  const ids = new Set(); // hiring system and posting id: a live read and a file can give one posting two links
  for (const j of Object.values(state.jobs || {})) {
    if (j.sourceId && j.ats) ids.add(`${j.ats} ${j.sourceId}`.toLowerCase());
    const improves = fileImproves(j);
    for (const u of [String(j.key).split('#')[0], j.url, j.employerPosting && j.employerPosting.url, ...(j.alsoAt || []), ...(j.applyLinks || [])]) {
      if (u) improves ? open.set(normalizeUrl(u), companyTitleKey(j)) : links.add(normalizeUrl(u));
    }
    if (j.status !== 'closed' && !improves) here.add(`${companyTitleKey(j)}|${j.place}`);
  }
  return { links, open, here, ids };
}

// The job record of a row. `others` are the rows of the same company, title and place: their links and place texts join the job's.
function jobOf(row, others = []) {
  const { city, region, place } = placeOf(row.location);
  const places = [...new Set([row.location, ...others.map((r) => r.location)].filter(Boolean))];
  return {
    url: row.url, title: row.title, company: row.company, city, region, place, rawLocation: places.join(' | '), country: row.country,
    remote: row.remote === true || /remote/i.test(row.location), posted: row.posted, type: '', salary: null, desc: '',
    applyLinks: [row.url], alsoAt: others.map((r) => normalizeUrl(r.url)),
    ats: null, board: null, via: 'files', employerPosting: null, openConfirmed: false,
  };
}

// The best placed of the rows of one company and title: a place word, then a listed country, then remote, then the newest.
function rank(w) {
  const score = (r) => [w.place.some((p) => r.location.toLowerCase().includes(p)), (w.country || []).includes(r.country), r.remote === true || /remote/i.test(r.location), Date.parse(r.posted) || 0].map(Number);
  return (a, b) => { const x = score(a); const y = score(b); const i = x.findIndex((v, k) => v !== y[k]); return i < 0 ? 0 : y[i] - x[i]; };
}

// Rows already decided for one box and one version of a file are not read again, so a second sweep of the day costs no request.
const loadDone = (key, now) => {
  const all = readJson(doneFile(), {});
  for (const [k, v] of Object.entries(all)) if (now - Date.parse(v.at) > 7 * DAY) delete all[k];
  all[key] = { at: new Date(now).toISOString(), hosts: (all[key] || {}).hosts || {} };
  return all;
};

// `store(jobs)` writes the jobs of one system and returns the links that are new.
export async function runFileSweep({ words, state, profile, overlay, fetch, now = Date.now(), zstd = hasZstd(), store = (jobs) => mergeJobs(state, jobs, new Date(now).toISOString()), onSystems = null }) {
  const w = parseWords(words);
  const notes = [];
  const stats = { bytes: 0 };
  const out = { source: FILE_SOURCE, systems: 0, rows: 0 };
  const done = () => ({ ...out, megabytes: Math.round(stats.bytes / 1e5) / 10, ...(notes.length ? { notes } : {}) });
  if (!zstd) { notes.push(NO_ZSTD); return done(); }
  const manifest = await loadManifest({ fetch, now, notes });
  if (!manifest.systems) return done();
  const systems = fileSystems(Object.keys(manifest.systems));
  prunePages(now);
  if (onSystems) onSystems(systems.length);

  // step 1: the light columns, then the rows that the box takes
  const rule = rowRule(w);
  const failed = readJson(failedFile(), {});
  const failures = [];
  const selected = new Map();
  await pool(systems, FILES_AT_ONCE, async (host) => {
    if (!(await freshCopy(host, manifest.systems[host], { fetch, now, stats, failures, failed }))) return;
    try {
      const s = selectRows(host, rule);
      out.systems++;
      out.rows += s.rows.length;
      if (s.rows.length) selected.set(host, s);
      if (manifest.stale && manifest.stale[host]) notes.push(`the daily file of ${host} is from ${manifest.stale[host]}: the dataset says it is not fresh`);
    } catch (e) {
      fs.rmSync(copyFile(host), { force: true }); // a copy that cannot be read is fetched again by the next sweep
      failures.push({ host, reason: e.message, copy: null });
    }
  });
  writeJsonAtomic(failedFile(), failed);
  const finish = () => { notes.push(...failureNotes(failures)); return done(); };

  // step 2: the link and company of each selected row not yet decided
  const key = wordsKey(w);
  const seen = loadDone(key, now);
  const hosts = seen[key].hosts;
  const versionOf = (host) => (hosts[host] && hosts[host].version === manifest.systems[host] ? hosts[host] : (hosts[host] = { version: manifest.systems[host], rows: [] }));
  const decided = (row) => versionOf(row.host).rows.push(row.n);
  const stored = storedJobs(state);
  const eff = effectiveProfile(profile, overlay);
  const byJob = new Map(); // the rows of one company, title and place
  // for the systems with a live reader: the lists, as the board read selects its boards from them
  const { lists } = [...selected.keys()].some((h) => INDEX_HOSTS.includes(h)) ? await loadLists({ fetch, now }) : {};
  Object.assign(out, { added: 0, alreadyStored: 0, doubles: 0, textNotMatched: 0 });
  await pool([...selected.keys()].sort(), FILES_AT_ONCE, async (host) => {
    const was = new Set(versionOf(host).rows);
    if (selected.get(host).rows.every((r) => was.has(r.n))) return;
    let file;
    try {
      file = await openJobFile(host, { fetch });
      // A file that moved on since its copy was made has other row numbers: it is copied again and its rows selected again.
      if (file.etag !== selected.get(host).etag) {
        await copyRows(host, manifest.systems[host], { fetch, now, stats });
        selected.set(host, selectRows(host, rule));
        delete hosts[host];
        was.clear();
        file = await openJobFile(host, { fetch });
      }
      const rows = selected.get(host).rows.filter((r) => !was.has(r.n));
      const links = await file.readRows(rows.map((r) => r.n), ['url', 'company']);
      // A row of a system with a live reader that names a board, in the lists or the state, is left to the board read. So is every row
      // of an employer with such a row: its board gives the postings on its own domain too.
      const board = INDEX_HOSTS.includes(host) && boardFinder(host, [...lists[host], ...(state.search?.boards || []).filter((b) => b.ats === host).map((b) => [b.name, b.token, b.region])]);
      const onBoard = new Set(board ? [...links.values()].filter((l) => board(l)).map((l) => l.company).filter(Boolean) : []);
      for (const r of rows) {
        const { url, company } = links.get(r.n);
        const row = { ...r, url, company: company || '' };
        if (typeof url !== 'string' || !/^https?:\/\//.test(url) || isNeverAutomated(url) || isFakeJob(row)) { decided(r); continue; }
        if (board && (onBoard.has(company) || board(row))) { decided(r); continue; }
        const posting = parseBoardUrl(url);
        const link = normalizeUrl(url);
        const name = row.company ? companyTitleKey(row) : link;
        const at = `${name}|${placeOf(row.location).place}`;
        if (stored.links.has(link) || stored.ids.has(`${posting?.ats} ${posting?.jobId}`.toLowerCase()) || (stored.open.has(link) && stored.open.get(link) !== name) || stored.here.has(at)) { out.alreadyStored++; decided(r); continue; }
        // a job that the person's rules drop needs no text, the next sweep judges it again, when the rule may be gone
        if (screenJob(jobOf(row), eff, overlay, now, { source: 'watched' }).drop.length) continue;
        byJob.set(at, [...(byJob.get(at) || []), row]);
      }
    } catch (e) {
      failures.push({ host, reason: e.message, copy: null });
    } finally {
      if (file) stats.bytes += file.stats.bytes;
    }
  });

  // one job for each company, title and place, the best of its rows, then step 3: its posting text
  const winners = new Map();
  const order = rank(w);
  const taken = new Set(); // link and title: the same posting under two spellings of the employer's name
  for (const [, rows] of [...byJob].sort(([a], [b]) => a.localeCompare(b))) {
    const [best, ...others] = rows.sort((a, b) => order(a, b) || a.url.localeCompare(b.url));
    out.doubles += others.length;
    const same = `${normalizeUrl(best.url)}|${best.title.trim().toLowerCase()}`;
    if (taken.has(same)) { out.doubles++; for (const row of [best, ...others]) decided(row); continue; }
    taken.add(same);
    winners.set(best.host, [...(winners.get(best.host) || []), { best, others }]);
  }
  await pool([...winners.keys()].sort(), FILES_AT_ONCE, async (host) => {
    const list = winners.get(host).sort((a, b) => a.best.n - b.best.n);
    let file;
    try {
      file = await openJobFile(host, { fetch, keep: pagesDir() });
      if (file.etag !== selected.get(host).etag) throw new Error('the file changed during the read');
      const texts = await file.readRows(list.map((x) => x.best.n), ['description', ...PAY_COLUMNS]);
      const jobs = [];
      for (const { best, others } of list) {
        const desc = strip(texts.get(best.n).description);
        if (w.text.length && !w.text.some((t) => desc.toLowerCase().includes(t))) { out.textNotMatched++; continue; }
        const job = { ...jobOf(best, others), desc, salary: payOf(desc) || filePay(texts.get(best.n)) };
        job.warnings = [...new Set([FILE_WARNINGS[0], ...(desc.length < SHORT_TEXT ? [FILE_WARNINGS[1]] : []), ...screenJob(job, eff, overlay, now, { source: 'watched' }).warnings])];
        jobs.push(job);
      }
      out.added += jobs.length ? store(jobs).length : 0;
      for (const { best, others } of list) for (const row of [best, ...others]) decided(row);
    } catch (e) {
      failures.push({ host, reason: e.message, copy: null });
    } finally {
      if (file) stats.bytes += file.stats.bytes;
    }
  });
  writeJsonAtomic(doneFile(), seen);
  return finish();
}
