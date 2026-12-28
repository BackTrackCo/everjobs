// Reading and scoring: what waits for a read, the files a helper reads, the results it hands back, and the list of what was found.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blockSay, wantsForm } from './block.mjs';
import { noteText, sectionText } from './content.mjs';
import { dropPages } from './find/filejobs.mjs';
import { evenGroups, packGroups, postFacts, postTextOf, READ_POST_MAX } from './find/postinfo.mjs';
import { needsPage as noPage } from './find/results.mjs';
import { holdsOf, look, needsYes, oldScore, periodStart, personNow, stageOf, wantsNow, wantsOf, yes } from './gates.mjs';
import { companyMatch, NEVER_HOSTS } from './sites.mjs';
import { documentFile, hashOf, loadState, readOr, Refused, resumeText, textFile } from './store.mjs';

const OPEN_MS = 30 * 60000; // a job in an open slice is not handed out again
const SEARCH_MS = 2 * 60 * 60000; // a search that is open for longer died
const FIT = 70;
const ACTIONS = ['skip', 'show', 'prepare', 'send'];
const SLICE_MAX = 20, POST_BATCH = 100, PAGE_GROUP = 5, PER_CALL = 8;
const LINE = 160;
const TITLES_MAX = 4;
const POSTS_READ = 'Read this whole file: each post\'s `text` is its lines in order. If the Read tool says the file is too long, read it in parts with offset and limit until its last line.';
const REVIEW_READ = 'Read this whole file before you judge any job: the person\'s part, then each job with its whole posting in `text` (one line after another). If the Read tool says the file is too long, read it in parts with offset and limit until its last line (`lines`). A job with `textCutAt` has more text than the file holds: judge it on the text you have.';

// The person as the main session read them out of the document: it is read again when a section that it came from changed.
export const personKey = () => hashOf([noteText(), sectionText('Answers I give')]);
// What is over stays over, whatever the document says now.
const stageWord = (state, j, ctx) => {
  if (j.step) return 'in work';
  if (['sent', 'unknown'].includes(j.end?.outcome)) return j.end.outcome;
  if (j.left || j.stop) return j.left ? 'left_out' : 'stopped';
  const stage = stageOf(state, j, ctx);
  return ['form', 'answers', 'fill'].includes(stage) ? 'can go' : stage;
};
const gone = (j) => Boolean(j.left || j.stop?.kind === 'closed' || j.step || j.filled || (j.end && ['sent', 'unknown'].includes(j.end.outcome)));
const never = (j, block) => block.ok && block.never.some((e) => companyMatch(e, j) === 'same');
const textLost = (j) => Boolean(j.text) && !fs.existsSync(textFile(j.text));
const due = (j, wants) => j.fit === undefined || Boolean(j.reread) || j.wants !== wants || textLost(j);
const waits = (j, wants, block) => Boolean(j.text || j.url) && !gone(j) && !never(j, block) && due(j, wants);
// A job that a form would be written for, with no page to apply on, and no word yet from a helper who looked for one.
const needsPage = (j, block) => wantsForm(j) && !j.step && noPage(j) && !never(j, block);

const marks = (jobs) => jobs.reduce((n, j) => { n[j.fit === undefined ? 'unread' : j.mark] += 1; return n; }, { fit: 0, possible: 0, no: 0, unread: 0 });
// What still waits for a read: the jobs that J read hands out, open slice or not, and the posts. Before anyone read who the person is, no score is for older words.
export function waiting(state, block) {
  const wants = wantsNow(state, block);
  return { jobs: Object.values(state.jobs).filter((j) => waits(j, wants || j.wants, block)), posts: (state.posts || []).filter((p) => p.status === 'new') };
}
export function foundCounts(state, block) {
  const jobs = Object.values(state.jobs).filter((j) => !j.left);
  const wants = wantsNow(state, block);
  return { ...marks(jobs), unread: waiting(state, block).jobs.filter((j) => j.fit === undefined).length, olderWishes: wants ? jobs.filter((j) => j.fit !== undefined && j.wants !== wants).length : 0, posts: waiting(state, block).posts.length, noPage: jobs.filter((j) => needsPage(j, block)).length };
}

// Would this job go out with no word from the person? True, or what holds it.
function alone(j, ctx) {
  const { block } = ctx;
  if (j.end && ['sent', 'unknown'].includes(j.end.outcome)) return [j.end.outcome === 'sent' ? 'sent' : 'nobody can tell if it went out'];
  if (j.left) return [`left out: ${j.left.why}`];
  if (j.filled) return ['filled, waits for you in its tab'];
  if (j.stop) return [`stopped: ${j.stop.kind}. ${j.stop.words}`];
  if (!block.ok) return [block.say || blockSay(block)];
  const named = block.never.find((e) => companyMatch(e, j) === 'same');
  if (named) return [`"Never" names ${named.name}`];
  const { shown, why } = needsYes(j, ctx);
  const open = [...(block.send === 'paused' ? ['sending is paused'] : []), ...(j.reread ? [j.reread] : []), ...(yes(j) ? why.filter((w) => !j.ok.told.includes(w)) : [...shown, ...why])];
  return open.length ? open : true;
}

const wrap = (t) => {
  const out = [];
  let line = '';
  for (const w of String(t || '').split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + w.length > LINE) { out.push(line); line = ''; }
    line = line ? `${line} ${w}` : w;
  }
  return line ? [...out, line] : out;
};
// A long fact or resume goes into the file in short lines, as a posting does.
const inLines = (v) => (typeof v === 'string' && v.length > LINE ? v.split('\n').flatMap(wrap) : v);
// The text and the words that a read judges. The answer brings it back, so a late reply never counts for what it did not read.
const readRev = (hash, wants) => `${hash}.${wants}`;
// One job as the reader sees it. The text is read first: a text that is gone changes the job.
const view = (j, wants) => {
  const text = j.desc || '';
  return {
    key: j.key,
    status: j.fit === undefined ? 'new' : j.mark === 'no' ? 'skipped' : 'reviewed',
    title: j.title,
    company: j.company,
    place: [j.rawLocation || [j.city, j.region].filter(Boolean).join(', '), j.country].filter(Boolean).join(', ') || j.place || null,
    remote: j.remote === true,
    ...(j.office ? { officeLastTime: j.office } : {}),
    pay: j.salary || null,
    posted: j.posted || null,
    open: j.stop?.kind === 'closed' ? 'no' : j.openConfirmed === true ? 'yes' : 'unknown',
    warnings: j.warnings || [],
    text: wrap(text.slice(0, READ_POST_MAX)),
    url: j.url,
    ...(text.length > READ_POST_MAX ? { textCutAt: READ_POST_MAX, textChars: text.length } : {}),
    rev: readRev(j.hash, wants),
  };
};
export const short = (s) => String(s ?? '').slice(0, 200); // a title or a company name in printed output
// A new folder under one that is named `everjobs`: the skill's rule for reading files matches that name.
const newDir = (name) => { const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'everjobs-')), 'everjobs', name); fs.mkdirSync(dir, { recursive: true }); return dir; };
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const paidWords = (block) => (block.paid ? { paid: block.paid } : {}); // for the helper, as the person wrote them
const words = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

export const readCommands = ({ write, input, usage, jobOf, iso }) => {
  const ready = (state, block) => {
    const person = personNow(state, block);
    if (!person || state.person.fits !== personKey()) throw new Refused('person', 'Read who the person is from these texts, then hand it in with J read --person.', { section: noteText(), answers: sectionText('Answers I give') });
    return { head: { note: noteText(), person }, wants: wantsOf(noteText(), person) };
  };
  const count = (v, name) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw usage(`--${name} is a whole number.`); return n; };

  function person(where) {
    const { role, roleWords, remote, freelance, places, facts = {}, ...other } = input(where) || {};
    if (Object.keys(other).length) throw usage(`Nothing reads ${Object.keys(other).join(', ')}: a city goes in places, what else they said in facts.`);
    if (!(role === null || typeof role === 'string') || !words(roleWords) || ![true, false, null].includes(remote) || !['off', 'also', 'only', null].includes(freelance) || !words(places) || !facts || !words(Object.values(facts))) throw usage('J read --person takes {"role": "...", "roleWords": [], "remote": true, false or null, "freelance": "off", "also", "only" or null, "places": [], "facts": {"location": "...", "work_status": "..."}}.');
    return write((state) => { state.person = { role, roleWords, remote, freelance, places, facts, fits: personKey() }; return { ok: true, saved: true }; });
  }

  const cut = (o) => write((state, now, { block }) => {
    const { head, wants } = ready(state, block);
    if (!(state.search?.history || []).some((h) => h.open && now - Date.parse(h.at) < SEARCH_MS)) dropPages();
    const dir = o.dir ? path.resolve(o.dir) : newDir('read');
    fs.mkdirSync(dir, { recursive: true });
    const put = (kind, n, body, size) => { const file = path.join(dir, `${kind}-${n + 1}.json`); fs.writeFileSync(file, JSON.stringify(body, null, 2), { mode: 0o600 }); return { kind, file, count: size }; };
    const { jobs: due, posts: fresh } = waiting(state, block);
    const open = due.filter((j) => o.again || !(now - Date.parse(j.handedOut) < OPEN_MS));
    const size = new Map(open.map((j) => [j.key, String(j.desc || '').length]));
    const slices = evenGroups(open.map((j) => j.key), SLICE_MAX).flatMap((g) => packGroups(g, (k) => size.get(k), SLICE_MAX)).map((keys, n) => put('slice', n, keys, keys.length));
    for (const j of open) Object.assign(j, { handedOut: iso(now), handed: (j.handed || 0) + 1 });
    // A helper can end with no score. The job stays waiting, and from the second time it is named.
    const noScore = due.filter((j) => j.handed > 1).map((j) => ({ key: j.key, company: j.company, title: j.title, times: j.handed }));
    const role = { role: head.person.role, roleWords: head.person.roleWords };
    const posts = packGroups(fresh, (p) => postTextOf(p).length, POST_BATCH).map((batch, n) => put('posts', n, { read: POSTS_READ, person: role, posts: batch.map(postFacts).map((p) => ({ ...p, text: wrap(p.text) })) }, batch.length));
    const lost = Object.values(state.jobs).filter((j) => needsPage(j, block)).map((j) => ({ key: j.key, title: j.title, company: j.company, place: j.place || null, website: j.website || null, url: j.url || null, ...(j.stop ? { stoppedAs: j.stop.kind } : {}) }));
    const pages = chunks(lost, PAGE_GROUP).map((jobs, n) => put('pages', n, { never: NEVER_HOSTS, ...paidWords(block), jobs }, jobs.length));
    return {
      ok: true,
      calls: chunks([...slices, ...posts, ...pages], PER_CALL),
      jobs: open.length, slices: slices.length, posts: fresh.length, pages: lost.length,
      ...(open.length < due.length ? { inOpenSlice: due.length - open.length } : {}),
      ...(noScore.length ? { noScore } : {}),
    };
  });

  function show(file) {
    const given = input(file);
    if (!words(given) || !given.length || given.length > SLICE_MAX) throw usage(`A slice file is a JSON list of 1 to ${SLICE_MAX} job keys.`);
    return write((state, now, { block }) => {
      const { head, wants } = ready(state, block);
      const keys = [...new Set(given)].filter((k) => Object.hasOwn(state.jobs, k));
      const unknown = given.filter((k) => !Object.hasOwn(state.jobs, k));
      if (!keys.length) jobOf(state, unknown[0]);
      // A job that is not due gets no mark, so a second run of a slice cannot roll its result again.
      for (const k of keys) {
        const j = state.jobs[k];
        const rev = readRev(j.hash, wants);
        if (due(j, wants)) j.reviewRead = { rev, hash: j.hash, wants, at: iso(now), ...(j.reviewRead && (j.reviewRead.again || j.reviewRead.rev !== rev) ? { again: true } : {}) };
      }
      const jobs = keys.map((k) => view(state.jobs[k], wants));
      const person = { ...head.person, facts: Object.fromEntries(Object.entries(head.person.facts).map(([k, v]) => [k, inLines(v)])), resume: inLines(head.person.resume) };
      const to = path.join(newDir('review'), 'review.json');
      const body = JSON.stringify({ read: REVIEW_READ, ...head, ...paidWords(block), person, jobs }, null, 2);
      fs.writeFileSync(to, body, { mode: 0o600 });
      return { ok: true, file: to, lines: body.split('\n').length, read: REVIEW_READ, ...(unknown.length ? { unknown } : {}), jobs: jobs.map((j) => ({ key: j.key, title: j.title, company: j.company, rev: j.rev })).map((j) => ({ ...j, title: short(j.title), company: short(j.company) })) };
    });
  }

  function apply(state, op) {
    if (!op || !['rank', 'warn'].includes(op.op)) throw usage(`Unknown op: ${op && op.op}. J score takes rank and warn.`);
    const job = jobOf(state, op.key);
    if (op.op === 'warn') {
      if (op.hold !== undefined && typeof op.hold !== 'boolean') throw usage('warn hold is true or false.');
      const add = (list) => [...new Set([...(list || []), String(op.warning).slice(0, 120)])];
      // `ofRead`: it came with a second answer of one read, which does not count. It holds the job until the next answer.
      if (op.ofRead) { job.readHolds = add(job.readHolds); return; }
      job.warnings = add(job.warnings);
      if (op.hold) job.holdWarnings = add(job.holdWarnings);
      return;
    }
    if (typeof op.fit !== 'number' || op.fit < 0 || op.fit > 100) throw usage('rank needs fit from 0 to 100.');
    if (!ACTIONS.includes(op.action)) throw usage(`rank of ${op.key} needs an action: one of ${ACTIONS.join(', ')}.`);
    if (!String(op.line || '').trim()) throw usage(`rank of ${op.key} names its doubts or its reason in line.`);
    if (op.office != null && !(typeof op.office === 'string' && op.office.trim() && op.office.trim().length <= 80)) throw usage('rank office is the one place the answer is about, at most 80 characters, or null.');
    const titles = op.contactTitles;
    if (titles !== undefined && !(words(titles) && titles.length <= TITLES_MAX && titles.every((x) => x.trim() && x.trim().length <= 60))) throw usage(`rank contactTitles is up to ${TITLES_MAX} job titles of up to 60 characters.`);
    if (op.rev !== undefined && !(typeof op.rev === 'string' && op.rev.trim())) throw usage('rank rev is the rev that J read --file gave.');
    if (op.rev === undefined && (job.reviewRead.again || (job.reread && job.fit !== undefined))) throw usage(`rank of ${op.key} needs the rev that J read --file gave: its posting or their words changed since a read.`);
    // A job with work of its own on file is never a `no`: the person decides.
    const mark = op.action === 'skip' && !(job.form || job.answers || job.ok) ? 'no' : op.fit >= FIT ? 'fit' : 'possible';
    const office = op.office?.trim() || null;
    // What is on the form was written for one office: another one sends it back to the writer, and the yes for it ends.
    if (job.answers && (job.answers.office || null) !== office) delete job.ok;
    Object.assign(job, { fit: op.fit, mark, action: op.action, office, line: String(op.line).slice(0, 200), readHolds: (op.holds || []).map((w) => String(w).slice(0, 120)), contactTitles: titles && titles.length ? [...new Set(titles.map((x) => x.trim()))] : null, wants: job.reviewRead.wants });
    delete job.reviewRead;
    delete job.handed;
    delete job.handedOut;
    delete job.reread;
  }

  function score(o) {
    let ops = input(o._[0]);
    if (ops && !Array.isArray(ops) && typeof ops === 'object' && 'op' in ops) ops = [ops];
    if (!Array.isArray(ops)) throw usage('J score takes a JSON array of rank and warn ops.');
    return write((state, now, { wants }) => {
      const ranks = (x) => Boolean(x && x.op === 'rank' && Object.hasOwn(state.jobs, x.key));
      // Whether the answer is of the newest read, and of the text and the words as they are now. With no
      // read open, it is a second answer of a read that counted.
      const readsNow = ({ reviewRead: r, hash }, rev) => (r ? (rev === undefined || rev === r.rev) && r.hash === hash && r.wants === wants : rev === undefined || rev === readRev(hash, wants));
      // A score of a text or of words that changed since: nothing of that job in this hand-in is saved.
      const superseded = [...new Set(ops.filter((x) => ranks(x) && !readsNow(state.jobs[x.key], x.rev)).map((x) => x.key))];
      const seen = new Set(), ignored = new Set(), unread = new Set();
      const live = ops.filter((x) => {
        if (x && superseded.includes(x.key)) return false;
        if (!ranks(x)) return true;
        const j = state.jobs[x.key];
        const drop = seen.has(x.key) || !j.reviewRead;
        seen.add(x.key);
        if (drop) (j.fit === undefined && !j.reviewRead ? unread : ignored).add(x.key);
        return !drop;
      });
      // A hold that comes with a rank is part of that answer. When the rank does not count, a scam sign in it still does.
      const holds = (x) => Boolean(x && x.op === 'warn' && x.hold === true);
      const keysOf = (list) => new Set(list.filter(ranks).map((x) => x.key));
      const counted = keysOf(live), ranked = keysOf(ops.filter((x) => !superseded.includes(x?.key)));
      for (const x of live) { // one bad op throws, and then nothing is saved
        if (holds(x) && counted.has(x.key)) continue;
        apply(state, x?.op === 'rank' ? { ...x, holds: live.filter((w) => holds(w) && w.key === x.key).map((w) => w.warning) } : holds(x) && ranked.has(x.key) ? { ...x, ofRead: true } : x);
      }
      return {
        ok: true, applied: live.length, ranked: live.filter((x) => x.op === 'rank').length,
        ...(ignored.size ? { ignored: [...ignored] } : {}),
        ...(unread.size ? { needsFullRead: [...unread], readNext: 'These jobs were not read in full, so no score of theirs was saved. Read them with J read --file, then send their ranks again.' } : {}),
        ...(superseded.length ? { superseded, next: 'These jobs or their words changed after they were read, so nothing of theirs was saved. J read --again hands them out.' } : {}),
      };
    });
  }

  function list(o) {
    if (o.keys) { // for the progress line in the chat: no lock, and nothing is written
      const state = loadState({ wait: false });
      const ctx = look(state);
      return { ok: true, jobs: o._.filter((key) => Object.hasOwn(state.jobs, key)).map((key) => ({ key, stage: stageWord(state, state.jobs[key], ctx) })) };
    }
    if (o.mark !== undefined && !['fit', 'possible', 'no'].includes(o.mark)) throw usage('--mark is fit, possible or no.');
    const from = o.days === undefined ? null : periodStart(Date.now(), 'day') - (count(o.days, 'days') - 1) * 86400000;
    const state = loadState();
    const ctx = look(state);
    const all = Object.values(state.jobs).filter((j) => from === null || Date.parse(j.firstSeen) >= from);
    const match = all.filter((j) => o.mark === undefined || j.mark === o.mark).sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1));
    const jobs = (o.count === undefined ? match : match.slice(0, count(o.count, 'count'))).map((j) => ({ key: j.key, mark: j.mark, action: j.action, office: j.office, alone: alone(j, ctx), ...(oldScore(j, ctx.wants) ? { olderWishes: true } : {}), company: short(j.company), title: short(j.title), place: j.place, pay: j.salary, posted: j.posted, url: j.url, fit: j.fit, line: j.line, warnings: [...new Set([...(j.warnings || []), ...holdsOf(j)])], found: j.found }));
    return { ok: true, jobs, counts: { ...marks(all.filter((j) => !j.left)), shown: jobs.length, more: match.length - jobs.length } };
  }

  return {
    read: (o) => (o.person !== undefined ? person(o.person) : o.file !== undefined ? show(o.file) : cut(o)),
    score,
    list,
  };
};
