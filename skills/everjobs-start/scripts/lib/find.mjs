// The search: the free reads, the hand-ins of the finders and of the post review, and the pages to apply on. help.mjs has each command.
import { waiting } from './read.mjs';
import { noteText } from './content.mjs';
import { wantsForm } from './block.mjs';
import { look, periodStart } from './gates.mjs';
import { companyKey, isNever, isPage } from './sites.mjs';
import { ALL_SYSTEMS, fetchBoard, parseBoardUrl } from './boards.mjs';
import { addAndStore, boardsOf, findBoardByName, noteFoundBoards, parseWords, persistBox, runBoxSweep } from './boardsearch.mjs';
import { runFreelance } from './freelance.mjs';
import { cleanWords, DEFAULT_BUDGET_MS, runHn } from './hn.mjs';
import { mergeJobs, needsPage, takeResults } from './results.mjs';
import { ownIn } from './own.mjs';
import { documentFile, readOr, Refused, resumeText } from './store.mjs';
import { loadState, normLabel, profileOf, updateState, YC_ROLES } from './shim.mjs';
import { isFakeJob } from './sweep.mjs';
import { DEFAULT_YC_BUDGET_MS, runYc } from './yc.mjs';

const DAY = 86400000;
const PAGE_REQUESTS = 9;
// A search that runs by itself lives as long as the session: J wake ends when the next one is due.
const PACES = { daily: 1440, twice_daily: 720, weekly: 10080 };
export function paceMs(pace) {
  const [, n, unit] = /^(?:every_)?(\d+)([mhd])$/.exec(pace || '') || [];
  const minutes = PACES[pace] || Number(n) * { m: 1, h: 60, d: 1440 }[unit];
  return minutes >= 60 && minutes <= 43200 ? minutes * 60000 : null;
}
// Never at once: a search that could not run must not wake the session again and again.
export const wakeAt = (history, ms, now) => Math.max(now + 900000, ...history.map((h) => Date.parse(h.at) + ms));

// What the person hears before their first search. `J searches` gives it until a search ran.
const FIRST_SEARCH = `Got it. Every day I'll look for (the roles) jobs (including freelance and contract work, only if they asked for it) in (the places), (in person, hybrid or remote): up to (20) jobs now, then up to (5) new ones a day. Applications go out the way you chose.

Looking now. It takes 10 to 25 minutes, and nothing gets sent. You can step away while your laptop stays awake. Type /rc to follow along on your phone. Then open /config and turn on "Push when actions required" and "Push when Claude decides", so questions and updates reach your phone.`;

// ---- the history: one entry for each search ----
const begin = (kind, input) => updateState((s) => {
  const id = `s${(s.search.seq = (s.search.seq || 0) + 1)}`;
  s.search.history.push({ id, kind, input, at: new Date().toISOString(), found: 0, new: 0, open: true }); // `open` until it ran to its end
  return id;
});
const drop = (id) => updateState((s) => { s.search.history = s.search.history.filter((h) => h.id !== id); });
// `fn(id)` returns {found, new, posts?, notes?, remaining?, ...}. A search that was refused leaves no entry.
async function search(kind, input, fn) {
  const id = begin(kind, input);
  let r;
  try { r = await fn(id); } catch (e) { drop(id); throw e; }
  if (r.ok === false) { drop(id); return r; }
  const { found = 0, new: fresh = 0, posts = 0, notes = [], remaining = 0, ...more } = r;
  updateState((s) => Object.assign(s.search.history.find((h) => h.id === id) || {}, { found, new: fresh, open: undefined }));
  return { ok: true, search: id, found, new: fresh, posts, notes, remaining, ...more };
}

// The sweep of the company boards.
async function boards(o, { input, usage }) {
  if (!o.words) throw usage('J find boards --words <file>: {"title": [...], "place": [...], "remote": true}');
  const words = input(o.words);
  try { parseWords(words); } catch (e) { throw usage(e.message); }
  const fetch = globalThis.fetch;
  const state = loadState();
  const base = { state, profile: profileOf(state), overlay: { rules: [] }, words, fetch };
  if (o.count !== undefined) {
    if (o.only) throw usage('--count goes without --only.');
    // a limit under zero stops the sweep before its first read of a board, with the number of boards
    const p = await runBoxSweep({ ...base, limit: -1 });
    return { ok: true, boards: p.estimate.boards, minutes: p.estimate.minutes, leftOut: p.leftOut, notes: p.line ? [p.line] : [] };
  }
  let only = null;
  let noBoard = [];
  if (o.only) {
    const names = input(o.only);
    if (!Array.isArray(names) || !names.length) throw usage('The --only file is a JSON list of company names or {"name", "board"}.');
    const r = await addAndStore(names, { fetch, load: loadState, update: updateState });
    noBoard = r.noBoard;
    const have = boardsOf(loadState());
    only = [...r.added, ...r.already].map((b) => have.find((x) => `${x.ats}:${x.token}` === b.board)).filter(Boolean);
    if (!only.length) return { ok: false, why: 'no_board', say: 'No board was found for these names.', noBoard };
  }
  return search('boards', { words, ...(only ? { only: only.map((b) => b.name) } : {}) }, async (id) => {
    const notes = [];
    let added = 0;
    let p = { jobs: [], unread: [] };
    try {
      // A board that was read for the same words today is not read again: a repeated sweep reads what failed or was stopped.
      p = await runBoxSweep({ ...base, only, pastLimit: o['past-limit'] === true, skipReadSince: only ? null : periodStart(Date.now(), 'day'), onSelected: (e) => process.stderr.write(`${e.boards} boards selected, about ${e.minutes[0]} to ${e.minutes[1]} minutes of reads\n`), onBatch: (part) => { added += updateState((s) => persistBox(s, { ...part, foundBy: id })).length; } });
    } catch (e) { notes.push(`the company boards could not be read: ${e.message}`); }
    if (p.stopped) return { ok: false, why: 'too_wide', say: p.stopped, boards: p.estimate.boards, minutes: p.estimate.minutes };
    if (p.line) notes.push(p.line);
    const failed = p.unread.filter((u) => u.reason !== 'no postings returned');
    if (failed.length) notes.push(`${failed.length} boards were not read: ${failed.slice(0, 10).map((u) => `${u.board} (${u.reason})`).join(', ')}${failed.length > 10 ? ` and ${failed.length - 10} more` : ''}`);
    if (p.unread.length > failed.length) notes.push(`${p.unread.length - failed.length} boards have no open jobs`);
    return { found: p.jobs.length, new: added, notes, boardsRead: p.boardsRead || 0, ...(p.leftOut ? { leftOut: p.leftOut } : {}), ...(noBoard.length ? { noBoard } : {}) };
  });
}

async function companies(o, { input, usage }) {
  const entries = input(o._[1]);
  if (!Array.isArray(entries) || !entries.length) throw usage('J find companies <file>: a JSON list of company names or {"name", "board"}');
  return search('companies', { companies: entries.length }, async () => {
    const r = await addAndStore(entries, { fetch: globalThis.fetch, load: loadState, update: updateState });
    return { found: r.added.length + r.already.length, new: r.added.length, added: r.added.map((b) => ({ name: b.name, board: b.board })), already: r.already, noBoard: r.noBoard, boards: r.boards };
  });
}

const budget = (o, ms, usage) => { if (o.budget === undefined) return ms; if (!(Number(o.budget) > 0)) throw usage('--budget is a number of seconds.'); return Number(o.budget) * 1000; };

async function hn(o, { usage }) {
  const words = cleanWords([o.words]);
  if (!words.length) throw usage('J find hn --words "<word>, <word>"');
  const budgetMs = budget(o, DEFAULT_BUDGET_MS, usage);
  return search('hn', { words }, async (id) => {
    const state = loadState();
    const r = await runHn({ fetch: globalThis.fetch, profile: profileOf(state), state, budgetMs, words, foundBy: id });
    return { found: r.kept, posts: r.kept, remaining: r.remaining, notes: r.notes };
  });
}

async function yc(o, { usage }) {
  if (!YC_ROLES.includes(o.role)) throw usage(`J find yc --role <one of ${YC_ROLES.join(', ')}>`);
  const budgetMs = budget(o, DEFAULT_YC_BUDGET_MS, usage);
  return search('yc', { role: o.role, ...(o.place ? { place: o.place } : {}) }, async (id) => {
    const state = loadState();
    const person = profileOf(state);
    const profile = { ...person, places: o.place ? [o.place] : [], search: { ...person.search, ycRole: o.role } };
    const r = await runYc({ fetch: globalThis.fetch, profile, state, budgetMs, foundBy: id });
    const mine = Object.values(loadState().jobs).filter((j) => j.foundBy === id).length;
    return { found: mine, new: mine, remaining: r.remaining, notes: r.lines };
  });
}

const freelance = () => search('freelance', {}, async (id) => {
  const r = await runFreelance({ fetch: globalThis.fetch, profile: profileOf(loadState()), foundBy: id });
  return { found: r.fetched, new: r.kept, notes: r.lines };
});

// A paid search names no one.
function unnamed(input) {
  const facts = Object.entries(loadState().person?.facts || {}).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`);
  const own = ownIn(input, readOr(resumeText()) || '', [readOr(documentFile()) || '', ...facts].join('\n'));
  if (own) throw new Refused('own_data', `The input holds the person's ${own}. A paid call never does: take it out, and make no call with it.`);
}
async function web(o, { input, usage }) {
  const slice = String(o.slice || '').trim();
  if (!slice) throw usage('J find web <file> --slice "<what was searched>"');
  const given = input(o._[1]);
  const obj = given && typeof given === 'object' ? { raw: given.raw, results: given.results, postings: given.postings } : {};
  if (/^paid\b/i.test(slice)) { unnamed(slice); unnamed([].concat(obj.raw || []).map((r) => r?.query)); }
  return search('web', { slice }, async (id) => {
    const r = await takeResults({ obj, foundBy: id });
    return { found: r.items, new: r.added, posts: r.posts, notes: r.notes, ...(r.refused.length ? { refused: r.refused.slice(0, 50) } : {}), ...(r.dropped ? { unusable: r.dropped } : {}) };
  });
}

// A page to apply on, set on the job. The old link stays known.
function setPage(j, url) {
  if (url !== j.url) j.alsoAt = [...new Set([...(j.alsoAt || []), j.url].filter(Boolean))];
  j.url = url;
  const p = parseBoardUrl(url);
  if (p && p.token && p.jobId) Object.assign(j, { ats: p.ats, board: `${p.ats}:${p.token}`, sourceId: String(p.jobId) });
  if (j.stop && ['sign_in', 'account', 'no_form'].includes(j.stop.kind)) delete j.stop; // not the form that stopped us
  delete j.form;
  j.paged = { at: new Date().toISOString(), url };
}

// For one company: the board that its name gives. Free, at most 9 requests.
async function boardJobs(company) {
  const seen = new Map();
  let asked = 0;
  let answered = 0;
  let failed = false;
  const fetch = async (url, opts) => {
    let have = seen.get(url);
    if (!have) {
      if (asked >= PAGE_REQUESTS) throw new Error('no more requests for this company');
      asked++;
      const res = await globalThis.fetch(url, opts);
      answered++;
      if (res.status === 429 || res.status >= 500) failed = true;
      have = { status: res.status, headers: res.headers, body: await res.text() };
      seen.set(url, have);
    }
    return new Response([204, 304].includes(have.status) ? null : have.body, { status: have.status, headers: have.headers });
  };
  const { pick } = await findBoardByName(company, fetch);
  const r = pick ? await fetchBoard({ ats: pick.ats, token: pick.token, region: 'us', name: company }, fetch) : null;
  // `offline` marks a company with no real answer, from no request or from a board that failed: it is tried again another time
  return { jobs: r && r.ok ? r.jobs.filter((j) => !isFakeJob(j)) : [], offline: (asked > 0 && !answered) || (failed && !r?.ok) };
}

async function pages() {
  const state = loadState();
  const tried = state.search.pagesTried || {};
  const byCompany = new Map();
  const { block } = look(state);
  for (const j of Object.values(state.jobs)) {
    const c = companyKey(j);
    if (wantsForm(j) && !j.step && needsPage(j) && c && !tried[c]) byCompany.set(c, [...(byCompany.get(c) || []), j]);
  }
  return search('pages', { companies: byCompany.size }, async () => {
    const set = [];
    const notes = [];
    let asked = 0;
    for (const [c, jobs] of byCompany) {
      const r = await boardJobs(jobs[0].company);
      asked += jobs.length;
      if (r.offline) { notes.push(`no answer from the boards of ${jobs[0].company}`); continue; }
      updateState((s) => {
        (s.search.pagesTried ||= {})[c] = new Date().toISOString();
        for (const { key } of jobs) {
          const j = s.jobs[key];
          if (!j || j.step || !needsPage(j) || !normLabel(j.title)) continue;
          const marks = (t) => String(t).replace(/[^+#]/g, ''); // "C++" is not "C#", which the plain label cannot tell
          const same = r.jobs.filter((x) => normLabel(x.title) === normLabel(j.title) && marks(x.title) === marks(j.title));
          // only one of the same city: unless one side is remote or its city is not known. Of several, only the one of the same city.
          const inCity = (x) => Boolean(j.city && normLabel(x.city) === normLabel(j.city));
          const near = same.filter((x) => inCity(x) || j.remote || x.remote || !j.city || !x.city);
          const here = near.length > 1 ? near.filter(inCity) : near;
          if (here.length !== 1 || isNever(here[0].url)) continue;
          setPage(j, here[0].url);
          j.openConfirmed = true;
          set.push(key);
          noteFoundBoards(s, [here[0]]);
        }
      });
    }
    return { found: set.length, notes, remaining: asked - set.length, pages: set };
  });
}

const FINDS = { boards, companies, hn, yc, freelance, web, pages };

export const findCommands = (kit) => ({
  find: (o) => {
    const [what] = o._;
    if (!Object.hasOwn(FINDS, what || '')) throw kit.usage(`J find ${Object.keys(FINDS).join('|')}`);
    return FINDS[what](o, kit);
  },

  posts: async (o) => {
    const obj = kit.input(o._[0]);
    if (!obj || obj.batch === undefined) throw kit.usage('J posts <file>: {"batch": [...], "outcomes": [{"url", "outcome"}], "postings": [...]}');
    const r = await takeResults({ obj });
    return { ok: true, new: r.added, keys: r.keys, waiting: loadState().posts.length, notes: r.notes, ...(r.refused.length ? { refused: r.refused.slice(0, 50) } : {}) };
  },

  paid: (o) => {
    const given = kit.input(o._[0]);
    if (!given || typeof given !== 'object' || !Object.keys(given).length) throw kit.usage('J paid <file>: the whole input of the call, as JSON');
    unnamed(given);
    return { ok: true, clear: true };
  },

  page: (o) => kit.write((state) => {
    const [key, url] = o._;
    const j = kit.jobOf(state, key);
    if (j.step || j.filled || (j.end && ['sent', 'unknown'].includes(j.end.outcome))) return { ok: false, why: 'in_work_or_sent', say: 'This job is in work or was sent.' };
    if (!['sign_in', 'account'].includes(j.stop?.kind)) kit.sticky(j); // another page of the employer may need no sign-in
    if (url === 'none') {
      if (!o.why) throw kit.usage('J page <key> none --why "<why there is none>"');
      j.paged = { at: new Date().toISOString(), why: o.why };
      return { ok: true, key, page: null };
    }
    if (!isPage(url) || isNever(url)) throw kit.usage('J page <key> <https url>, on a site that I open, or none');
    setPage(j, url);
    return { ok: true, key, page: url };
  }),

  wake: (o) => {
    const ms = paceMs(o._[0]);
    if (!ms) throw kit.usage('J wake <pace>: daily, twice_daily, weekly, every_<n>m, <n>h or <n>d, from one hour to 30 days');
    const floor = Date.now() + 900000;
    const due = () => Math.max(floor, wakeAt(loadState().search.history, ms, 0));
    return new Promise((done) => {
      const look = () => {
        const left = due() - Date.now(); // read again each time: a search that ran meanwhile moves it, and a computer that slept is not late
        if (left <= 0) return done({ ok: true, due: true, say: `The search is due: search what is older than their pace, then start J wake ${o._[0]} again.` });
        setTimeout(look, Math.min(left, 60000));
      };
      look();
    });
  },

  searches: () => {
    const state = loadState();
    const now = Date.now();
    const jobs = Object.values(state.jobs);
    const { block } = look(state, now);
    const due = waiting(state, block);
    const still = new Set(due.jobs);
    const unread = (j) => still.has(j);
    const history = state.search.history.filter((h) => now - Date.parse(h.at) <= 30 * DAY).map((h) => {
      const mine = jobs.filter((j) => j.foundBy === h.id);
      return { ...h, input: JSON.stringify(h.input).slice(0, h.kind === 'web' ? 500 : 110), fit: mine.filter((j) => j.mark === 'fit' && !j.left).length, possible: mine.filter((j) => j.mark === 'possible' && !j.left).length, waiting: mine.filter(unread).length + due.posts.filter((p) => p.foundBy === h.id).length };
    });
    const { fits, ...person } = state.person || {};
    return { ok: true, ...(state.search.history.length ? {} : { tell: FIRST_SEARCH }), person: state.person ? person : null, note: noteText(), history, boards: boardsOf(state).length, waiting: { jobs: due.jobs.length, posts: due.posts.length }, now: new Date(now).toISOString(), paid: block.paid || null, readFree: ALL_SYSTEMS };
  },
});
