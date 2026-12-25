import fs from 'node:fs';
import path from 'node:path';
import { graph } from './graph.mjs';
import { isYc } from './platforms.mjs';
import { ensureDir, readJson, stateDir, stateFile, writeJsonAtomic } from './paths.mjs';
import { LATEST_NOTE } from './notes.mjs';
import { checkMessage, recordOf } from './message.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';
import { wantsVersion } from './wants.mjs';

export const SCHEMA_VERSION = 1;
// A job's version changes only on real news about it: new data, a re-verify result, a status change. The watcher and the
// "leave it" record compare versions, never clocks.
export const bump = (job) => { job.v = (job.v || 0) + 1; };
const CHANNELS = ['x', 'linkedin', 'email', 'other'];
// The judge gives a number from 0 to 100 and code makes the mark from it, here and nowhere else: at or over the upper line `fit` (the person would
// apply), at or over the lower line `possible` (a doubt is left, named in the line), under it null (the job is skipped, with the line as its
// reason). The lines are in graph.json and nothing else moves them. The number orders jobs inside a mark: every list shows fit jobs, then possible
// ones. It decides nothing about what happens to a job: that is the reader's action.
export const MARKS = ['fit', 'possible'];
export const markOf = (number) => { const j = graph().judge; return number >= j.fit ? 'fit' : number >= j.possible ? 'possible' : null; };
const markOrder = (j) => (j.mark === 'possible' ? 1 : 0);
export const byMarkThenScore = (a, b) => markOrder(a) - markOrder(b) || (b.fit ?? -1) - (a.fit ?? -1);
// A job that passed the check: it was reviewed (or went on) and the check kept it as fit or possible. Intros and emails go only to
// the contacts of such a job; the contacts of a new job wait for its check.
// Left out: new (not checked), skipped and closed (dropped or gone). `stopped` is in: the browser stopped a job that
// passed the check, and the person applies by hand. The slot holds (parked, referral hold, opened,
// filled, waiting for a yes) are not statuses: those jobs stay shortlisted, prepared or apply_ready.
const CHECKED_STATUSES = ['reviewed', 'shortlisted', 'prepared', 'apply_ready', 'submitted', 'stopped'];
export const passedCheck = (j) => Boolean(j) && CHECKED_STATUSES.includes(j.status) && MARKS.includes(j.mark);
// The first-run pick (`state.start.pick`, set by the first `J start record` only, never with `--no-pick`): the first search stops at the
// list, and only the jobs the person keeps (`J keep`) are worked on. While the pick is pending every job waits for it. After it, a job
// the person could see in it (checked by the time the list was shown, `shownAt`, else `doneAt`) and did not keep stays out; a job checked
// later follows the normal rules.
// With no pick (an existing person, or `--no-pick`) nothing waits. One predicate for every gate: the planned jobs, the shortlist, the
// page and contact work.
export const pickPending = (state) => ((state.start || {}).pick || {}).status === 'pending';
// A pending pick the person saw (`shownAt`) and did not answer before a new period began: the next committed round ends it with no
// answer (`J work --commit`), and until then the search counts its jobs as left out, so that round's search is due.
export const pickLapsed = (state, profile = {}, now = Date.now()) => {
  const pick = (state.start || {}).pick || {};
  return pick.status === 'pending' && Boolean(pick.shownAt) && periodStart(now, frequencyOf(profile)) > Date.parse(pick.shownAt);
};
// The jobs the person kept that are still live: passed the check and not done with (sent, closed or skipped).
export const keptLive = (state) => Object.values(state.jobs).filter((j) => j.kept && passedCheck(j) && !graph().terminal.includes(j.status));
export function awaitsKeep(state, job) {
  const pick = (state.start || {}).pick;
  if (!pick || !job || job.kept) return false;
  if (pick.status === 'pending') return true;
  // The list the person saw was saved when it was shown (`shownAt`): a job checked after that was never in it, nor in its counts.
  const checked = Date.parse(job.checkedAt || '');
  return Number.isFinite(checked) && checked <= Date.parse(pick.shownAt || pick.doneAt);
}
const CONTACT_TITLES_MAX = 4;

export function emptyState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    notesSeen: LATEST_NOTE, // a new person has no update notes to catch up on
    jobs: {},
    approvals: {},
    applications: [],
    imports: {},
    money: {},
    paidCalls: [],
    contacts: {},
    held: [],
    repairs: { seq: 0, requests: {}, replays: {} },
    update: { lastCheckAt: null, status: null, installed: null, waiting: null },
    consent: { unattended: null, dryRun: { records: [], confirmedAt: null } },
    notified: {},
    shown: {},
    chrome: null,
    uploadLines: [],
    events: { items: {}, shown: [], lastAt: null },
    staged: {},
    rc: 'unknown',
    pushSent: false,
    rcPushSaid: false,
    hostsReported: [],
    rounds: [],
    stops: [],
    sendPause: null,
    answerV: 0,
    watcher: { sent: [], fingerprint: null, notify: null },
    yc: { done: [], sites: {}, lastAt: null, remaining: 0 },
    wakes: [],
    updateLines: [],
    leads: [],
    postOutcomes: {},
    handouts: [],
    consentLog: [],
    batch: null,
    tenjin: { status: null, version: null, checkedAt: null, askedAt: null, declinedAt: null },
    start: null,
    contactsRequested: [],
    posts: [],
    routed: { skipReason: null, lastSearchAt: null, lastCost: null, pendingIngest: [] },
    hn: { seen: [], lastAt: null, remaining: 0 },
    search: { boards: [], history: [], seq: 0 },
    emails: null,
    watcherEver: false,
    tenjinSetup: null,
    claims: {},
    claimEpochs: {},
    companySizes: {},
    lastCompactAt: null,
  };
}

const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
function sleep(ms) {
  Atomics.wait(sleepBuf, 0, 0, ms);
}
function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// A wave of helpers queues its writes on this lock, and each write of a large state holds it for a moment, so a wait of 15 s lost their
// work. A minute stays under the Bash tool's two-minute default timeout (a call that still cannot get the lock fails with its own error,
// not killed half-way) and under the watcher's STALE_MS (lib/lease.mjs), so one wait here does not make the watcher look stopped.
const LOCK_WAIT_MS = 60_000;
// Between tries a waiter sleeps a random time between half and all of a pause that doubles from 5 ms to 100 ms: many waiters do not poll
// the lock file in a tight loop, and they do not wake all at once.
const RETRY_FIRST_MS = 5;
const RETRY_MAX_MS = 100;

// `lockFile` names another lock of the same kind: the watcher's lease has its own (lib/lease.mjs).
export function withLock(fn, { timeoutMs = LOCK_WAIT_MS, lockFile = path.join(stateDir(), 'state.lock') } = {}) {
  ensureDir(path.dirname(lockFile));
  const start = Date.now();
  let pause = RETRY_FIRST_MS;
  for (;;) {
    try {
      const fd = fs.openSync(lockFile, 'wx', 0o600);
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let text;
      try {
        text = fs.readFileSync(lockFile, 'utf8');
      } catch (er) {
        if (er.code === 'ENOENT') continue; // released between our attempt and our read
        throw er;
      }
      const holder = Number(text);
      let stale = false;
      if (text.trim() && Number.isInteger(holder) && holder > 0) stale = !pidAlive(holder);
      else {
        // empty or garbage: a holder may be mid-write, so only an old file counts as stale
        try {
          stale = Date.now() - fs.statSync(lockFile).mtimeMs > 2000;
        } catch {}
      }
      if (stale) {
        try {
          if (fs.readFileSync(lockFile, 'utf8') === text) fs.unlinkSync(lockFile);
        } catch {}
        continue;
      }
      if (Date.now() - start > timeoutMs) throw new Error('state lock timeout');
      sleep(pause * (0.5 + Math.random() / 2));
      pause = Math.min(pause * 2, RETRY_MAX_MS);
    }
  }
  try {
    return fn();
  } finally {
    try {
      fs.unlinkSync(lockFile);
    } catch {}
  }
}

export { stateFile };

export function loadState() {
  const s = readJson(stateFile(), null);
  if (!s) return emptyState();
  return { ...emptyState(), ...s, notesSeen: s.notesSeen || 0 }; // a state saved before the notes has seen none
}

// Every read-modify-write goes through here.
export function updateState(fn) {
  return withLock(() => {
    const state = loadState();
    const out = fn(state);
    writeJsonAtomic(stateFile(), state);
    return out;
  });
}

// A job whose posting changed after its review, until a rank of the current text.
export const reviewStale = (j) => j.reviewAgain === true || (Boolean(j.reviewedHash) && j.reviewedHash !== j.hash);

// A hold keeps a job for the person's yes. The reader's own holds (`readHolds`) belong to its answer, and the next answer replaces them. Any other
// hold (`holdWarnings`: a scam sign on the live page) stays: a reader never saw what it rests on. Both count, and one text shows once.
export const holdsOf = (j) => [...new Set([...(j.holdWarnings || []), ...(j.readHolds || [])])];
export const warningsOf = (j) => [...new Set([...(j.warnings || []), ...(j.readHolds || [])])];
const addTo = (list, warning) => [...new Set([...(list || []), String(warning).slice(0, 120)])];

// What the reader can say about a job: not for this person, in the list only, its form written for their yes, or out with no yes.
export const ACTIONS = ['skip', 'show', 'prepare', 'send'];
export function applyOp(state, op, { byReader = false } = {}) {
  const g = graph();
  if (!op || !g.ops.includes(op.op)) throw new Error(`unknown op: ${op && op.op}`);
  const job = op.key ? state.jobs[op.key] : null;
  if (op.key && !job && op.op !== 'contact') throw new Error(`unknown job: ${op.key}`);
  switch (op.op) {
    case 'rank': {
      if (typeof op.fit !== 'number' || op.fit < 0 || op.fit > 100) throw new Error('rank needs fit 0..100');
      // Only a job that `J review show` showed in full takes a result: a mark an older check sends is ignored, code makes it from the number.
      if (!job.reviewRead) throw new Error(`rank of ${op.key} needs a full read: run J review show with it first`);
      // A job that is already reviewed or further keeps its place when it no longer fits: it is `possible`, and the person decides.
      // What to do with the job is the reader's answer from the person's words, never the score: a stretch they asked for stays, a strong match
      // they refused goes. A rank with no action decides nothing, so it is refused and the job stays due.
      if (!ACTIONS.includes(op.action)) throw new Error(`rank of ${op.key} needs an action: one of ${ACTIONS.join(', ')}`);
      const mark = op.action === 'skip' && job.status === 'new' ? null : markOf(op.fit) || 'possible';
      if (!String(op.line || '').trim()) throw new Error(`rank of ${op.key} names its doubts or its reason in line`);
      // The office the answer is about, in the posting's words, when the posting names more than one place.
      if (op.office !== undefined && op.office !== null && !(typeof op.office === 'string' && op.office.trim() && op.office.trim().length <= 80)) throw new Error('rank office is the one place the answer is about, at most 80 characters, or null');
      // The titles of the people on this job's own team, for the contact search: the check judges them from the posting.
      if (op.contactTitles !== undefined && !(Array.isArray(op.contactTitles) && op.contactTitles.length <= CONTACT_TITLES_MAX && op.contactTitles.every((x) => typeof x === 'string' && x.trim() && x.trim().length <= 60))) throw new Error(`rank contactTitles is up to ${CONTACT_TITLES_MAX} job titles of up to 60 characters`);
      job.fit = op.fit;
      job.mark = mark;
      job.fitLine = String(op.line || '').slice(0, 200);
      job.contactTitles = op.contactTitles && op.contactTitles.length ? [...new Set(op.contactTitles.map((x) => x.trim()))] : null;
      const changed = job.action !== op.action;
      job.action = op.action;
      job.office = op.office ? op.office.trim() : null;
      job.readHolds = []; // the warnings of this read come in the same hand-in, after its rank
      // The wants the read judged (`J review show` saved their version on the job): the verdict names them.
      job.wantsFor = job.reviewRead.wants || null;
      // A yes ends for good when the person's words since then leave the job in the list only, or out, and so does a yes or a pick when the
      // posting became one their words refuse.
      const refused = op.action === 'skip' && reviewStale(job);
      const yes = state.approvals[op.key];
      if (yes && (refused || (['show', 'skip'].includes(op.action) && yes.saidFor !== job.wantsFor))) delete state.approvals[op.key];
      if (refused) delete job.saidFor;
      // The report names a job to look at once, from this time: when the answer is new, or when newer words ended their pick.
      if (changed || (job.kept && job.saidFor !== job.wantsFor)) job.actionAt = new Date().toISOString();
      const { again } = job.reviewRead;
      delete job.reviewRead;
      delete job.handedOut;
      // The review covers the text and the words it read: the `rev` that `J review show` gave with the job (applyOps drops a rank of an older
      // read). A job due again, or one that two reads were given, takes a rank only with its `rev`.
      if (op.rev === undefined && (reviewStale(job) || again)) throw new Error(`rank of ${op.key} needs the rev that J review show gave with it: its posting changed since its last review`);
      job.reviewedHash = job.hash;
      delete job.reviewAgain;
      // A new job moves with its mark: reviewed, or skipped with the line as its reason.
      if (job.status === 'new') {
        job.status = mark ? 'reviewed' : 'skipped';
        bump(job);
        job.statusAt = new Date().toISOString();
        if (!mark) job.skipReason = job.fitLine.slice(0, 160);
      }
      // The time of the first check, kept through any later review: the first-run pick reads it to tell a job the person could see in
      // the pick from one a later search found.
      job.checkedAt ||= new Date().toISOString();
      break;
    }
    case 'titles':
      // The contact lookup's titles for a job's own team: nothing else changes, so a review that is due stays due.
      if (!(Array.isArray(op.contactTitles) && op.contactTitles.length >= 1 && op.contactTitles.length <= CONTACT_TITLES_MAX && op.contactTitles.every((x) => typeof x === 'string' && x.trim() && x.trim().length <= 60))) throw new Error(`titles needs contactTitles: 1 to ${CONTACT_TITLES_MAX} titles of at most 60 characters`);
      job.contactTitles = [...new Set(op.contactTitles.map((x) => x.trim()))];
      break;
    case 'warn':
      if (op.hold !== undefined && typeof op.hold !== 'boolean') throw new Error('warn hold must be true or false');
      // hold: a warning the person sees before the job goes out. A yes they gave before it was no yes to it.
      if (op.hold === true) delete state.approvals[op.key];
      if (op.hold === true && byReader) { job.readHolds = addTo(job.readHolds, op.warning); break; }
      job.warnings = addTo(job.warnings, op.warning);
      if (op.hold === true) job.holdWarnings = addTo(job.holdWarnings, op.warning);
      break;
    case 'transition': {
      const allowed = g.transitions[job.status] || [];
      if (!g.statuses.includes(op.to) || !allowed.includes(op.to)) throw new Error(`illegal transition ${job.status} -> ${op.to} for ${op.key}${job.status === 'new' ? '' : ': a job that is already reviewed or further gets a rank op and any warn op it needs, never a transition (its action says what to do now, its line why)'}`);
      if (op.to === 'shortlisted' && awaitsKeep(state, job)) throw new Error(`${job.company}, ${job.title} waits for the person to keep it (J keep ${op.key}); nothing is prepared before that`);
      job.status = op.to;
      bump(job);
      job.statusAt = op.at || new Date().toISOString();
      if (op.to === 'submitted') { job.fillReady = null; job.submitNow = null; job.inFlight = null; }
      if (op.to === 'skipped') job.skipReason = String(op.reason || 'no reason given').slice(0, 160);
      if (op.to === 'submitted') {
        state.applications.push({ key: job.key, companyKey: companyTitleKey(job), at: job.statusAt });
      }
      break;
    }
    case 'contact':
      // A contact needs a source link, how to reach them and one thing they care about. A likely person is shown only
      // when marked not confirmed. Never a guess, and never the YC company page or a fetched LinkedIn page.
      if (!op.sourceUrl || !/^https?:\/\//.test(op.sourceUrl)) throw new Error('a contact needs a source link');
      if (isYc(op.sourceUrl) && !/news\.ycombinator\.com\/user|hn:/.test(op.sourceUrl)) throw new Error('a Y Combinator page is not a contact source');
      if (!String(op.how || '').trim()) throw new Error('a contact needs how to reach them');
      if (!String(op.cares || '').trim()) throw new Error('a contact needs one thing they care about');
      if (op.basis === 'likely' && op.notConfirmed !== true) throw new Error('a likely person is shown only when marked not confirmed');
      if (op.channel !== undefined && !CHANNELS.includes(op.channel)) throw new Error(`a contact's channel is one of ${CHANNELS.join(', ')}`);
      (state.contacts[op.key] ||= []).push({ name: op.name, title: op.title, sourceUrl: op.sourceUrl, how: op.how, cares: op.cares, channel: op.channel || null, notConfirmed: op.notConfirmed === true, ...(typeof op.place === 'string' && op.place.trim() ? { place: op.place.trim().slice(0, 120) } : {}), ...(op.weak === true ? { weak: true } : {}) });
      break;
    case 'intro': {
      // An example intro for a contact who can be messaged. A draft, never sent. It fits its channel.
      const c = (state.contacts[op.key] || []).find((x) => x.name === op.name);
      if (!c) throw new Error('no such contact');
      if (!c.channel) throw new Error('a contact with no channel gets no intro');
      const text = String(op.text || '').trim();
      if (!text) throw new Error('an intro needs text');
      if (c.channel === 'email') {
        if (!String(op.subject || '').trim()) throw new Error('an email intro needs a subject line');
        if (text.split(/\s+/).length > 120) throw new Error('an email intro must be at most 120 words');
      } else if (text.length > 300) throw new Error('an X or LinkedIn intro is under 300 characters');
      // The draft check: `op.facts` is the profile's facts, set by the callers that have the profile. A contact made from a post has only a
      // username, so its greeting names no one.
      const bad = checkMessage(text, { channel: c.channel, subject: op.subject, profile: { facts: op.facts || {}, resumeText: op.resumeText }, record: recordOf({ name: c.fromPost ? '' : c.name, handles: c.fromPost ? [c.name] : [] }) });
      if (bad.length) throw new Error(`the intro is refused: ${bad.join('; ')}`);
      c.intro = { channel: c.channel, subject: c.channel === 'email' ? String(op.subject) : null, text, writtenAt: op.at || new Date().toISOString(), sources: [c.sourceUrl] };
      break;
    }
    case 'draft':
      job.drafts = { ...(job.drafts || {}), [op.field]: String(op.text) };
      break;
    case 'approve':
      if (!job.sheet || job.sheet.hash !== op.sheetHash) throw new Error('the yes must name this job and its current sheet hash');
      if (job.sheet.passed !== true) throw new Error('the yes needs a complete sheet that passed its check');
      // `changed`: the person changed something after the page first showed it (the offer to send on their own counts only yeses with none).
      state.approvals[op.key] = { sheetHash: op.sheetHash, saidFor: op.saidFor, at: op.at || new Date().toISOString(), ...(op.changed === true ? { changed: true } : {}) };
      break;
  }
}


export function normLabel(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
export function companyTitleKey(job) {
  return `${normLabel(job.company)}|${normLabel(job.title)}`;
}

// The name of one read of a job: the text and the wants that `J review show` gave. The answer brings it back, so a late reply never counts for
// words it did not read.
export const readRev = (hash, wants) => `${hash}.${wants}`;
// Whether an answer is of the newest read, and of the text and the words as they are now: the newest read can be of words that changed since.
// A paid read by the reader itself moves `reviewRead.hash` with the text. With no read open, it is a second answer of a read that counted.
const readsNow = (job, rev, wants) => (job.reviewRead
  ? (rev === undefined || rev === job.reviewRead.rev) && job.reviewRead.hash === job.hash && job.reviewRead.wants === wants
  : rev === undefined || rev === readRev(job.hash, wants));

// `check` reads the state before an op changes it, and `after` once it has.
export function applyOps(ops, after = () => {}, check = () => {}) {
  if (!Array.isArray(ops)) throw new Error('ops must be a JSON array of op objects');
  return updateState((state) => {
    // A review of a text or of words that changed since is superseded: none of that job's ops in the hand-in land (its rank, its warnings, its
    // transition), so a newer review stays and a job due for review stays due.
    const wants = wantsVersion(readJson(path.join(stateDir(), 'profile.json'), {}));
    const superseded = [...new Set(ops.filter((o) => o && o.op === 'rank' && state.jobs[o.key] && !readsNow(state.jobs[o.key], o.rev, wants)).map((o) => o.key))];
    const kept = superseded.length ? ops.filter((o) => !(o && superseded.includes(o.key))) : ops;
    // A rank for a job that is past `new` and was not read for it (another slice ranked it first, or it is not due) changes nothing: only that rank is dropped.
    // The second rank of one job in one hand-in is dropped the same way.
    const seen = new Set();
    const ignored = [];
    // A rank for a `new` job that was not read in full is dropped alone too and named, so the slice can read it and send it again.
    const unread = [];
    const live = !Array.isArray(kept) ? kept : kept.filter((o) => {
      if (!(o && o.op === 'rank' && state.jobs[o.key])) return true;
      const j = state.jobs[o.key];
      const drop = seen.has(o.key) || !j.reviewRead;
      seen.add(o.key);
      if (drop) (j.status === 'new' && !j.reviewRead ? unread : ignored).push(o.key);
      return !drop;
    });
    // The holds that come with a rank are the reader's own, and they land after it.
    const ranked = new Set(ops.filter((o) => o && o.op === 'rank').map((o) => o.key));
    const byReader = (o) => Boolean(o) && o.op === 'warn' && o.hold === true && ranked.has(o.key);
    const inOrder = [...live.filter((o) => !byReader(o)), ...live.filter(byReader)];
    // validate the whole batch on a copy first, so a bad op lands nothing
    const copy = JSON.parse(JSON.stringify(state));
    for (const op of inOrder) { check(copy, op); applyOp(copy, op, { byReader: byReader(op) }); }
    for (const op of inOrder) { applyOp(state, op, { byReader: byReader(op) }); after(state, op); }
    return { applied: live.length, ranked: live.filter((o) => o && o.op === 'rank').length, ...(ignored.length ? { ignored: [...new Set(ignored)] } : {}), ...(unread.length ? { needsFullRead: [...new Set(unread)], readNext: 'these jobs were not read in full, so no result of theirs was saved: read them with J review show, then send their ranks again' } : {}), ...(superseded.length ? { superseded, next: 'these jobs changed after the review read them: nothing of theirs was saved; J work lists any of them that still needs a review' } : {}) };
  });
}

export function view(state, { keys, limit = 30 } = {}) {
  const counts = {};
  for (const j of Object.values(state.jobs)) counts[j.status] = (counts[j.status] || 0) + 1;
  const pick = (j) => ({ key: j.key, title: j.title, company: j.company, status: j.status, mark: j.mark ?? null, fit: j.fit ?? null, parked: j.parked ? j.parked.reasons : null });
  let jobs = Object.values(state.jobs).filter((j) => !graph().terminal.includes(j.status));
  if (keys) jobs = keys.map((k) => state.jobs[k]).filter(Boolean);
  return {
    counts,
    jobs: jobs.slice(0, limit).map(pick),
    truncated: Math.max(0, jobs.length - limit),
    held: state.held,
    update: { status: state.update.status, waiting: state.update.waiting },
  };
}

// Keep state.json bounded over long runs without dropping a ledger entry, a live job or an applied one.
const PRUNE_STATUSES = new Set(['skipped', 'closed']);
const PRUNE_JOB_MS = 90 * 86400000;
// An ended job keeps the start and the end of its posting, 2,000 characters, until it is pruned: only a live job needs the whole text.
// Its hash stays, so a read of the same posting later is not a change.
const ENDED_TEXT_KEEP = 2000;
// Each side, so that the two sides and the " ... " between them fit the cap and a later compaction leaves the text alone.
const ENDED_SIDE = Math.floor((ENDED_TEXT_KEEP - 5) / 2);
const PRUNE_POST_MS = 30 * 86400000;
const MAX_HN_SEEN = 2000;
const MAX_LOG_ENTRIES = 500;
export function compactState(state, now = Date.now()) {
  let jobsPruned = 0;
  let postsPruned = 0;
  let hnTrimmed = 0;
  const prunedKeys = new Set();
  // A lead keeps the whole post only while it waits for its intro.
  for (const l of state.leads || []) if (l && l.status !== 'new' && 'postText' in l) delete l.postText;
  for (const [key, j] of Object.entries(state.jobs || {})) {
    if (!j || !PRUNE_STATUSES.has(j.status)) continue;
    if (!j.appliedImport && typeof j.desc === 'string' && j.desc.length > ENDED_TEXT_KEEP) j.desc = `${j.desc.slice(0, ENDED_SIDE).trimEnd()} ... ${j.desc.slice(-ENDED_SIDE).trimStart()}`;
    const ts = Date.parse(j.statusAt || j.lastSeen || j.firstSeen || '');
    if (!Number.isFinite(ts) || now - ts <= PRUNE_JOB_MS) continue;
    delete state.jobs[key];
    prunedKeys.add(key);
    jobsPruned++;
  }
  if (prunedKeys.size) {
    for (const key of prunedKeys) {
      if (state.approvals) delete state.approvals[key];
      if (state.contacts) delete state.contacts[key];
      for (const map of [state.shown, state.notified]) {
        if (!map) continue;
        for (const prefix of ['park:', 'yes:', 'fill:']) delete map[`${prefix}${key}`];
      }
    }
    if (Array.isArray(state.contactsRequested)) {
      state.contactsRequested = state.contactsRequested.filter((k) => !prunedKeys.has(k));
    }
  }
  if (Array.isArray(state.posts)) {
    const before = state.posts.length;
    state.posts = state.posts.filter((p) => {
      if (!p || p.status === 'new') return true;
      const ts = Date.parse(p.reviewedAt || p.seenAt || p.at || p.postedAt || '');
      return !Number.isFinite(ts) || now - ts <= PRUNE_POST_MS;
    });
    postsPruned = before - state.posts.length;
  }
  if (state.hn && Array.isArray(state.hn.seen) && state.hn.seen.length > MAX_HN_SEEN) {
    hnTrimmed = state.hn.seen.length - MAX_HN_SEEN;
    state.hn.seen = state.hn.seen.slice(-MAX_HN_SEEN);
  }
  for (const k of ['wakes', 'runs', 'handouts']) {
    if (Array.isArray(state[k]) && state[k].length > MAX_LOG_ENTRIES) state[k] = state[k].slice(-MAX_LOG_ENTRIES);
  }
  state.lastCompactAt = new Date(now).toISOString();
  return { jobsPruned, postsPruned, hnTrimmed };
}


// ---- the writing ledger -------------------------------------------------------------------------------------------------------------
// One entry for each writer round: who wrote it (`neon` or `opus`), the counts of answers and intros, the settled cost of a Neon round in cents
// (null when it was not read), and the cause when Opus wrote a round that the paid writer was meant to. The money asks and the report read it.
const WRITING_KEEP_MS = 60 * 86400000;
const WRITING_MAX = 300;
export function recordWriting(state, { writer, answers = 0, applications = 0, intros = 0, cents = null, fallback = null }, now = Date.now()) {
  const w = (state.writing ||= { rounds: [] });
  w.rounds.push({ at: new Date(now).toISOString(), writer, answers, applications, intros, cents, fallback, reported: false });
  w.rounds = w.rounds.filter((r) => now - Date.parse(r.at) <= WRITING_KEEP_MS).slice(-WRITING_MAX);
  return w.rounds[w.rounds.length - 1];
}
export function writingWeek(state, now = Date.now()) {
  const sum = { opus: { rounds: 0, answers: 0, applications: 0, intros: 0 }, neon: { rounds: 0, answers: 0, applications: 0, intros: 0, cents: 0 } };
  for (const r of ((state.writing || {}).rounds || [])) {
    if (now - Date.parse(r.at) > 7 * 86400000 || !sum[r.writer]) continue;
    sum[r.writer].rounds += 1;
    sum[r.writer].answers += r.answers || 0;
    sum[r.writer].applications += r.applications || 0;
    sum[r.writer].intros += r.intros || 0;
    if (r.writer === 'neon') sum.neon.cents += r.cents || 0;
  }
  return sum;
}
