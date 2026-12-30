import crypto from 'node:crypto';
import { bump, companyTitleKey, normLabel, reopen } from './store.mjs';
import { ALL_SYSTEMS, parseBoardUrl } from './boards.mjs';
import { isNeverAutomated } from './platforms.mjs';

// gh_jid is kept: on an employer's own page it names the job.
const TRACKING = /^(utm_.*|gh_src|lever-source|lever-origin|ref|source|src|gclid|fbclid|mc_.*)$/i;

// A link that names one posting by its own id (a board link with a job id) is proven: it keeps its identity whatever the title wording.
const proven = (base) => { try { return Boolean(parseBoardUrl(base) && parseBoardUrl(base).jobId); } catch { return false; } };
// The posting a board link names: its board and job id, as the merge names a board job (`greenhouse:acme 777`). One Greenhouse posting
// has a link on boards.greenhouse.io and one on job-boards.greenhouse.io; an import saved with one is the job read with the other. A link
// with no board (a company page with only a gh_jid) and any other link name themselves.
const postingOf = (base) => { const p = parseBoardUrl(base); return p && p.token && p.jobId ? onBoard({ board: `${p.ats}:${p.token}`, sourceId: p.jobId }) : base; };
const onBoard = (j) => (j.board && j.sourceId ? `${j.board} ${j.sourceId}` : null);
// A link that more than one role uses (a generic application page): the store keeps the later roles under `link#hash` keys. The link
// is shared when the jobs on it, or the imported applications on it, name more than one company and title. One job and one import on a
// link with different wording are the same posting, reworded. A proven posting link is never shared.
const baseOf = (key) => String(key).split('#')[0];
export function sharedLink(state, base) {
  if (proven(base)) return false;
  const jobs = new Set();
  const imports = new Set();
  for (const j of Object.values(state.jobs || {})) if (baseOf(j.key) === base) jobs.add(companyTitleKey(j));
  for (const a of state.applications || []) if (a.source === 'import' && baseOf(a.key) === base && a.companyKey) imports.add(a.companyKey);
  return jobs.size > 1 || imports.size > 1;
}
// The jobs that could be this one, for the model that judges it: this only lists, it never merges, drops or blocks. Listed are saved jobs
// stored before it (so two copies never list each other) and past applications with the same title, a company name with the same first
// word, or the same opening text. The strongest likeness comes first: there a near title (one holds the other) counts beside the name.
const OPENING = 500;
const SAME_SHOWN = 6;
const first = (company) => normLabel(company).split(' ')[0];
const opening = (desc) => { const t = String(desc || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return t.length < 200 ? null : t.slice(0, OPENING); };
const near = (a, b) => Boolean(a && b) && (` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `));
export function maybeSame(state, job) {
  const title = normLabel(job.title);
  const name = first(job.company);
  const text = opening(job.desc);
  const found = [];
  const add = (other, desc, applied, entry) => {
    const sameText = Boolean(text) && opening(desc) === text;
    const sameName = Boolean(name) && first(other.company) === name;
    const theirs = normLabel(other.title);
    const sameTitle = Boolean(title) && title === theirs;
    if (sameText || sameName || sameTitle) found.push({ rank: sameText ? 0 : sameName && near(title, theirs) ? 1 : sameTitle ? 2 : 3, applied, entry });
  };
  const applied = new Set();
  for (const a of state.applications || []) {
    if (a.key === job.key) continue;
    applied.add(a.key);
    const j = state.jobs[a.key];
    const [company, role] = String(a.companyKey || '').split('|');
    const other = j || { company, title: role };
    add(other, j?.desc, 1, { company: other.company, title: other.title, ...(j ? { place: placeText(j) } : {}), date: String(a.at || '').slice(0, 10), status: 'applied' });
  }
  for (const [key, j] of Object.entries(state.jobs || {})) {
    if (key === job.key) break;
    if (!applied.has(key)) add(j, j.desc, 0, { company: j.company, title: j.title, place: placeText(j), date: String(j.posted || j.firstSeen || '').slice(0, 10), status: j.status });
  }
  found.sort((a, b) => a.rank - b.rank || b.applied - a.applied || String(b.entry.date).localeCompare(String(a.entry.date)));
  if (!found.length) return {};
  return { maybeSame: found.slice(0, SAME_SHOWN).map((f) => f.entry), ...(found.length > SAME_SHOWN ? { maybeSameMore: found.length - SAME_SHOWN } : {}) };
}
const placeText = (j) => j.rawLocation || [j.city, j.region, j.country].filter(Boolean).join(', ') || (j.remote ? 'Remote' : '');
// The import entry (never the skill's own applications) that matches a job, or null. The company and title always match; the link matches
// for a proven posting (by the posting it names), and for a link no other role shares.
export function importedMatch(state, job) {
  const k = companyTitleKey(job);
  const base = baseOf(job.key);
  const byLink = proven(base) || (!String(job.key).includes('#') && !sharedLink(state, base));
  const at = byLink && postingOf(base);
  return (state.applications || []).find((a) => a.source === 'import' && (a.companyKey === k || (byLink && postingOf(baseOf(a.key)) === at))) || null;
}
// importedMatch for many jobs of one state that does not change in between (a work list, a board view): the same answer, with the
// imports, the roles on each link and each link's shared test read once, so thousands of jobs cost one pass and not one each.
export function importMatcher(state) {
  const apps = state.applications || [];
  const first = (m, k, i) => { if (!m.has(k)) m.set(k, i); };
  const add = (m, k, v) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
  const byTitle = new Map();
  const byPosting = new Map();
  const importsAt = new Map();
  apps.forEach((a, i) => {
    if (a.source !== 'import') return;
    first(byTitle, a.companyKey, i);
    first(byPosting, postingOf(baseOf(a.key)), i);
    if (a.companyKey) add(importsAt, baseOf(a.key), a.companyKey);
  });
  if (!byTitle.size) return () => null;
  const jobsAt = new Map();
  for (const j of Object.values(state.jobs || {})) add(jobsAt, baseOf(j.key), companyTitleKey(j));
  const known = new Map();
  const once = (m, k, f) => { if (!m.has(k)) m.set(k, f()); return m.get(k); };
  const provenAt = new Map();
  const isProven = (b) => once(provenAt, b, () => proven(b));
  const isShared = (b) => once(known, b, () => !isProven(b) && ((jobsAt.get(b) || new Set()).size > 1 || (importsAt.get(b) || new Set()).size > 1));
  return (job) => {
    const base = baseOf(job.key);
    const byLink = isProven(base) || (!String(job.key).includes('#') && !isShared(base));
    const i = Math.min(byTitle.get(companyTitleKey(job)) ?? Infinity, byLink ? byPosting.get(postingOf(base)) ?? Infinity : Infinity);
    return i === Infinity ? null : apps[i];
  };
}
// A job that matches an import is marked once, as skipped (applied before), and keeps the status it had for an undo. Only a job that has not
// gone out is marked. A job in any other status is left as it is, also a status of an older version that upkeep has not mapped yet.
const NOT_SENT = ['new', 'reviewed', 'shortlisted', 'prepared', 'apply_ready', 'stopped'];
export function markAppliedBefore(job, match) {
  if (!match || !NOT_SENT.includes(job.status)) return false;
  job.appliedImport = { importId: match.importId, prevStatus: job.status };
  job.status = 'skipped';
  return true;
}
// Marks are decided for the whole set of jobs, after a batch is in and after an import lands: the identity of a link is only known once
// every role on it is. A job the import skipped that no longer matches (a later result showed the link is shared) is restored. One
// matcher serves the whole pass: a mark changes a status, never a key, a title or an import.
export function reconcileImports(state) {
  const match = importMatcher(state);
  for (const j of Object.values(state.jobs || {})) {
    const m = match(j);
    if (m) markAppliedBefore(j, m);
    else if (j.appliedImport && j.status === 'skipped') { j.status = j.appliedImport.prevStatus; delete j.appliedImport; }
    else if (j.appliedImport && j.status !== 'skipped') delete j.appliedImport;
  }
}

export function sha(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export function normalizeUrl(u) {
  let url;
  try {
    url = new URL(u);
  } catch {
    return String(u).trim(); // a link with no scheme is kept as it came, never thrown on
  }
  url.hash = '';
  for (const k of [...url.searchParams.keys()]) if (TRACKING.test(k)) url.searchParams.delete(k);
  url.hostname = url.hostname.toLowerCase();
  let s = url.toString();
  s = s.replace(/\/application\/?$/, '/application').replace(/\/+$/, '');
  return s;
}

// A review the merge made stale: the posting text changed after the review. It stays stale until a new rank replaces the verdict, also when a
// later read brings back the old text (`reviewAgain`).
export { reviewStale } from './store.mjs';

// The whole place text (`rawLocation`) counts too: a board that drops a second place changes the job, so its old verdict is stale.
// A job with no place text keeps the hash it had before the place text counted.
export function contentHash(job) {
  return sha([job.title, job.company, job.city, job.region, job.country, job.remote, job.type, job.salary, job.desc, ...(job.rawLocation ? [job.rawLocation] : [])].join('\u0001')).slice(0, 16);
}

// What a resolved job keeps when the same link comes back from a search that did not resolve it.
const RESOLVED = ['employerPosting', 'openConfirmed', 'ats', 'board', 'sourceId', 'applyLinks', 'employerWebsite', 'employerWebsiteSource', 'siteLinks'];
const sameJobOnBoard = (a, b) => a.board && a.board === b.board && a.sourceId && a.sourceId === b.sourceId;

// What a job from the daily files is marked with, and a board read of it takes back.
export const FILE_WARNINGS = ['not confirmed open', 'short posting text'];

// A job that a web search stored can hold only a short result, on a site that is never opened. A daily file row of the same job brings the
// posting text and the employer's own link: the longer text stays, and the employer's link wins. Not for a job of a board or of a file, nor
// for one that went further than its review.
export const fileImproves = (x) => !x.board && x.via !== 'files' && !x.marketplace && ['new', 'reviewed', 'shortlisted'].includes(x.status);
function takeFromFile(x, j) {
  if (!fileImproves(x)) return;
  const text = j.desc.length > String(x.desc || '').length;
  const link = !x.employerPosting && isNeverAutomated(x.url);
  if (!text && !link) return;
  if (link) {
    x.url = j.url;
    x.applyLinks = [j.url, ...(x.applyLinks || []).filter((l) => l !== j.url && !isNeverAutomated(l))];
  }
  x.warnings = [...new Set([...(x.warnings || []).filter((w) => w !== FILE_WARNINGS[1]), ...j.warnings.filter((w) => text || w !== FILE_WARNINGS[1])])];
  if (!text) return;
  x.desc = j.desc;
  x.salary = x.salary || j.salary;
  x.hash = contentHash(x);
  if (x.reviewedHash) x.reviewAgain = true;
  bump(x);
}

// Merge freshly swept jobs into state. A job dropped earlier never comes back.
export function mergeJobs(state, swept, nowIso) {
  const added = [];
  // The stored jobs by board and job id, built once per merge: a heavy state holds thousands of jobs and a sweep brings hundreds.
  const byBoard = new Map();
  const index = (x) => { const k = onBoard(x); if (k && !byBoard.has(k)) byBoard.set(k, x); };
  for (const x of Object.values(state.jobs)) index(x);
  for (const j of swept) {
    let key = normalizeUrl(j.url);
    // The same posting on the same board is the stored job under whatever link it came: a job stored under the old Greenhouse host keeps
    // its key, and a changed posting still goes back to review.
    let existing = state.jobs[key] || byBoard.get(onBoard(j));
    if (existing) key = existing.key;
    // Another job under the same link (a generic apply link, one comment that lists several roles, no link at all) is its own
    // record: only the same posting on the same board may change a title and a company.
    // A job stored from the daily files is replaced by the board's own read of the same link, also under another company name: its
    // system has a live reader now.
    const fileToLive = Boolean(existing && existing.via === 'files' && j.board && j.sourceId);
    if (existing && !fileToLive && companyTitleKey(existing) !== companyTitleKey(j) && !sameJobOnBoard(existing, j) && !(existing.marketplace && j.marketplace)) {
      key = `${key}#${sha(companyTitleKey(j)).slice(0, 10)}`;
      existing = state.jobs[key];
    }
    // A daily file never writes over a job from another source: it can only add to it.
    if (existing && j.via === 'files' && existing.via !== 'files') {
      takeFromFile(existing, j);
      existing.lastSeen = nowIso;
      continue;
    }
    if (existing) {
      // A read with no place text keeps the stored one. Pay is best effort: a read with pay sets it, a read with none keeps the saved
      // pay (one posting read two ways keeps its hash and its review). Saved pay can go stale. A hash stored before
      // the place text counted still matches while the place text is the same (or was not kept then), so an unchanged job keeps its
      // hash and its review after the upgrade.
      const loc = j.rawLocation !== undefined ? j.rawLocation : existing.rawLocation;
      const salary = j.salary || existing.salary || null;
      const h = contentHash({ ...j, salary, rawLocation: loc });
      const changed = h !== existing.hash && !(contentHash({ ...j, salary, rawLocation: '' }) === existing.hash && (existing.rawLocation === undefined || existing.rawLocation === loc));
      const kept = {};
      // A repeat that carries no employer posting does not wipe the one a board or a lookup gave.
      if (!j.employerPosting && existing.employerPosting) for (const f of RESOLVED) if (existing[f] !== undefined) kept[f] = existing[f];
      // A search can refresh the listing, but only a lookup or a new sheet can move the form.
      if (existing.employerPosting && (existing.sheet || existing.lookup?.done === 'link')) kept.employerPosting = existing.employerPosting;
      // A job two searches found is one job: it keeps the search that found it first, and names the others.
      const other = j.foundBy && existing.foundBy && j.foundBy !== existing.foundBy ? [...new Set([...(existing.alsoFoundBy || []), j.foundBy])] : existing.alsoFoundBy;
      Object.assign(existing, { ...j, salary, key, hash: changed ? h : existing.hash, lastSeen: nowIso, foundBy: existing.foundBy || j.foundBy, ...(other ? { alsoFoundBy: other } : {}), status: existing.status, firstSeen: existing.firstSeen, parked: existing.parked, fit: existing.fit, mark: existing.mark, contactTitles: existing.contactTitles, fitLine: existing.fitLine, warnings: existing.warnings, reviewedHash: existing.reviewedHash, statusAt: existing.statusAt, ...kept });
      if (fileToLive) {
        delete existing.via;
        existing.openConfirmed = true;
        existing.employerPosting = derivePosting(j, nowIso);
        existing.warnings = [...new Set([...(existing.warnings || []).filter((w) => !FILE_WARNINGS.includes(w)), ...(j.warnings || [])])];
      }
      index(existing);
      if (existing.closed && (existing.boardSays || {}).listed === false && (onBoard(j) || (j.employerPosting || {}).jobId)) reopen(existing, { listed: true });
      if (changed) {
        if (existing.reviewedHash) existing.reviewAgain = true;
        bump(existing); // new data for this job: a changed posting
      }
      continue;
    }
    // The same posting found again under another link: a job whose employer posting is this link, or the same company, title and
    // place already live. A different opening on the same board (another job id) and a repost after a close are separate jobs.
    // A marketplace project is its own link: two projects with the same title and the same client label are two jobs.
    const twin = j.marketplace ? null : Object.values(state.jobs).find((x) => !x.marketplace && ((x.employerPosting && normalizeUrl(x.employerPosting.url) === key) || (companyTitleKey(x) === companyTitleKey(j) && x.place === j.place && x.status !== 'closed' && !(x.sourceId && j.sourceId && x.sourceId !== j.sourceId) && !(x.board && j.board && x.board === j.board && x.sourceId !== j.sourceId))));
    if (twin) {
      twin.alsoAt = [...new Set([...(twin.alsoAt || []), key])];
      if (j.foundBy && twin.foundBy && j.foundBy !== twin.foundBy) twin.alsoFoundBy = [...new Set([...(twin.alsoFoundBy || []), j.foundBy])];
      twin.lastSeen = nowIso;
      if (j.via === 'files') takeFromFile(twin, j);
      continue;
    }
    state.jobs[key] = { ...j, v: 1, key, hash: contentHash(j), employerPosting: j.employerPosting !== undefined ? j.employerPosting : derivePosting(j, nowIso), openConfirmed: j.openConfirmed !== undefined ? j.openConfirmed : Boolean(j.sourceId && j.board && ALL_SYSTEMS.includes(j.ats)), status: 'new', firstSeen: nowIso, lastSeen: nowIso, warnings: j.warnings || [], parked: null };
    index(state.jobs[key]);
    added.push(key);
  }
  reconcileImports(state);
  return added;
}

// A job read from a company's board on a hiring system is the employer's own posting.
function derivePosting(j, nowIso) {
  if (!j.sourceId || !j.board || !ALL_SYSTEMS.includes(j.ats)) return null;
  return { url: j.url, system: j.ats, token: j.board.split(':')[1], jobId: j.sourceId, source: 'apply_link', checkedAt: nowIso };
}

export function duplicateWithin(state, job, now, days) {
  const k = companyTitleKey(job);
  const cutoff = now - days * 86400000;
  return state.applications.some((a) => a.companyKey === k && Date.parse(a.at) >= cutoff);
}

export { normLabel };
