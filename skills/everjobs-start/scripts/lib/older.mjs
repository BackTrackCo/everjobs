// The one move of an older setup (the folder job-search) into this skill. The old files are only read, and the old folder is the copy.
// Code brings what cannot be taken back: the sends, the jobs with their holds, and the resume. The model writes the person's
// document from `J older`. Until `J older --done` finds it no wider than the old setup, nothing is sent. The old skill's code is
// not used: the few rules needed are here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasWords, parseBlock, perText, sources } from './block.mjs';
import { boardId, boardsOf } from './boardsearch.mjs';
import { contentHash } from './content.mjs';
import { resumeFile, shaFile } from './form.mjs';
import { addOther, companyMatch, hostOf, onlyLegalForm, sameJobKey } from './sites.mjs';
import { documentFile, home, loadState, newId, readOr, resumeText, sends, sha, updateState, writeAtomic, writeRecord } from './store.mjs';

const root = () => path.dirname(home());
const oldDir = () => path.join(root(), 'job-search');
const oldFile = (name) => path.join(oldDir(), name);
const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []); // an empty entry says nothing
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const str = (v) => String(v ?? '').trim();
const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };

// A file that is not there is empty. A file that cannot be read is named in `bad`, and its part is left out.
function readOld(name, bad) {
  try {
    const v = JSON.parse(fs.readFileSync(oldFile(name), 'utf8'));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch (e) { if (e.code === 'ENOENT') return {}; }
  bad.push(name);
  return {};
}
// The old records of filled forms, and how many of them cannot be read.
function oldRecords() {
  let names = [];
  try { names = fs.readdirSync(oldFile('sent')).filter((n) => n.endsWith('.json')); } catch {}
  const records = names.flatMap((n) => { try { return [obj(JSON.parse(fs.readFileSync(path.join(oldFile('sent'), n), 'utf8')))]; } catch { return []; } });
  return { records, corrupt: names.length - records.length };
}

// The earlier skill had applications in work and finishes them on its own code, after an update too. It counts them as dead after two hours with
// no step, and so does this. A step with no usable time, and a state that cannot be read, count from the file's last change.
export function oldBatch(now = Date.now()) {
  const file = oldFile('state.json');
  let touched;
  try {
    const { batch } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!batch) return false;
    touched = Date.parse(batch.touchedAt);
  } catch (e) { if (e.code === 'ENOENT') return false; }
  if (!(touched <= now + 60000)) touched = mtime(file);
  return !(now - touched >= 2 * 3600000);
}

// ---- what went out, or may have ----
const SENT = ['submitted', 'confirmed', 'interview', 'offer', 'rejected', 'withdrawn'];
const when = (...all) => all.find((x) => Date.parse(x)) || new Date().toISOString();
const applyUrl = (j) => [obj(j.employerPosting).url, j.url].find((u) => /^https?:\/\//.test(u || '')) || null;
function outcomeOf(j, applications) {
  const send = j.send;
  if (SENT.includes(j.status) || j.applied || j.appliedImport || obj(send).outcome === 'sent' || applications.some((a) => a.source !== 'import' && a.key === j.key)) return 'sent';
  return j.unknownSend || j.mayAt || j.inFlight || j.fillReady || (send && (send.kept || send.outcome !== 'not_sent')) ? 'unknown' : null;
}
// A send that the old skill made itself takes a place in today's `Most`. One that the person imported or sent themselves takes none.
const skillSent = (j, applications) => !j.appliedImport && obj(j.applied).source !== 'person' && Boolean((j.send && j.send.outcome !== 'not_sent') || j.mayAt || j.inFlight || j.unknownSend || applications.some((a) => !a.source && a.key === j.key));
const sendId = (key) => `before-${sha(String(key)).slice(0, 12)}`;
function oldSends(state) {
  const { records } = oldRecords();
  // What was written in an application, where the earlier version kept a record of its form.
  const written = (key) => { const fields = list(obj(records.find((r) => r.key === key && list(r.fields).length)).fields).filter((f) => f && f.label).map((f) => ({ label: f.label, value: f.value ?? null })); return fields.length ? { fields } : {}; };
  const jobs = obj(state.jobs);
  const applications = list(state.applications).filter(Boolean);
  const out = [];
  const add = (key, company, title, url, at, outcome, more = {}) => out.push({ step: sendId(key), key: String(key), company: str(company), title: str(title), url, at, outcome, ...more });
  for (const [key, j] of Object.entries(jobs)) {
    const outcome = outcomeOf({ ...j, key }, applications);
    const ledger = applications.find((a) => a.key === key) || {};
    if (outcome) add(key, j.company, j.title, applyUrl(j), when(obj(j.send).at, obj(j.applied).at, ledger.at, j.statusAt, j.mayAt, obj(j.inFlight).at, obj(j.fillReady).at, j.unknownSend), outcome, { ...written(key), ...(skillSent({ ...j, key }, applications) ? { by: 'skill' } : {}), ...(j.mayAt ? { checked: true } : {}) });
  }
  for (const a of applications) {
    const [company, title] = String(a.companyKey || '').split('|');
    const j = Object.hasOwn(jobs, a.key) ? jobs[a.key] : null;
    if (!a.key && !company) continue;
    if (j && (a.source !== 'import' || !company || (outcomeOf({ ...j, key: a.key }, applications) && sameJobKey(j) === sameJobKey({ company, title })))) continue;
    // Two imported applications can share one link, also with a job that did not go out: each keeps a record of its own.
    add(!a.key || out.some((s) => s.key === a.key) || j ? `before:${a.companyKey}` : a.key, company, title, /^https?:/.test(a.key) ? a.key : null, when(a.at), 'sent', a.source ? {} : { by: 'skill' });
  }
  // A record of a filled form whose job is gone: nobody can tell.
  for (const r of oldRecords().records) if (r.key && !Object.hasOwn(jobs, r.key) && !out.some((s) => s.key === r.key)) add(r.key, r.company, r.title, r.url || null, when(r.checkedAt), 'unknown', { by: 'skill' });
  const emails = obj(state.emails);
  const addresses = { ...obj(emails.sent) };
  for (const d of Object.values(obj(emails.drafts))) if (obj(d).to && (d.handedAt || d.status === 'approved')) addresses[str(d.to).toLowerCase()] ||= d.handedAt || d.approvedAt || d.addedAt;
  for (const [to, at] of Object.entries(addresses)) add(`email:${to}`, '', '', null, when(at), list(emails.log).some((l) => str(l.to).toLowerCase() === to && l.how === 'sent') ? 'sent' : 'unknown', { email: to });
  return out;
}
// Records first, then the jobs. A record that is there stays, except that "unknown" can become "sent".
function bringSends(state, coming) {
  const have = new Map(sends().map((s) => [s.step, s]));
  let n = 0;
  for (const s of coming) {
    let r = have.get(s.step);
    if (!r || (r.outcome === 'unknown' && s.outcome === 'sent')) { r = { by: 'before', ...s, outcomeAt: new Date().toISOString() }; writeRecord(r); n++; }
    const j = Object.hasOwn(state.jobs, s.key) ? state.jobs[s.key] : null;
    // Also after a stop in the middle, where the record is there and the job does not know it yet. A "did not go out" of the person stays.
    if (!j || j.step || r.outcome === 'not_sent' || (j.end && !['not_sent', 'stopped'].includes(j.end.outcome) && !(r.outcome === 'sent' && j.end.outcome !== 'sent'))) continue;
    j.end = { step: s.step, at: r.at, checkedAt: s.checked ? r.at : null, outcome: r.outcome, words: r.outcome === 'unknown' ? 'the earlier version could not tell if this went out' : '', by: r.by };
  }
  return n;
}

// ---- jobs ----
const CARRIED = ['title', 'company', 'city', 'region', 'country', 'rawLocation', 'remote', 'salary', 'posted', 'type', 'warnings', 'openConfirmed', 'ats', 'board', 'sourceId', 'siteLinks', 'foundBy', 'alsoFoundBy', 'alsoAt', 'firstSeen', 'lastSeen'];
const SITES = { 'linkedin.com': 'LinkedIn', 'indeed.com': 'Indeed', 'glassdoor.com': 'Glassdoor', 'ziprecruiter.com': 'ZipRecruiter', 'monster.com': 'Monster', 'simplyhired.com': 'SimplyHired', 'careerbuilder.com': 'CareerBuilder', 'dice.com': 'Dice', 'wellfound.com': 'Wellfound', 'upwork.com': 'Upwork', 'ycombinator.com': "Y Combinator's job pages", 'workatastartup.com': "Y Combinator's job pages", 'weworkremotely.com': 'We Work Remotely', 'himalayas.app': 'Himalayas', 'x.com': 'A post on X', 'twitter.com': 'A post on X', 'reddit.com': 'A post on Reddit' };
// Where the posting was found, in words a form can take. When the old record does not show it, nothing is said.
function foundOf(j, posts) {
  const from = String(j.fromPost || j.sourceUrl || j.url || j.key);
  const host = hostOf(from) || '';
  if (from.startsWith('hn:') || host === 'news.ycombinator.com') return posts.some((p) => p.url === from && p.kind === 'job') ? 'Hacker News jobs' : 'Hacker News, Who is hiring';
  if (/linkedin\.com\/(posts|feed)\b/i.test(from)) return 'A post on LinkedIn';
  const site = Object.keys(SITES).find((d) => host === d || host.endsWith(`.${d}`));
  if (site) return SITES[site];
  if (j.board && (j.openConfirmed || !j.via)) return "The company's careers page";
  return ['web', 'routed'].includes(j.via) ? 'A web search' : undefined;
}
const STOPS = { captcha: 'bot_check', login: 'sign_in', sign_in: 'sign_in', account: 'account', email_code: 'email_code', injection_suspected: 'page_gives_orders' };
const ASKS = ['needs_facts', 'unknown_field', 'eeo_missing', 'needs_resume_file']; // the question comes again from the writer
// A form that waited for the person, as the earlier version told them apart: a finished one, one that also waits for a fact of theirs, and
// any that has their yes.
const waited = (j, approval) => (j.status === 'apply_ready' && j.sheet) || (j.status === 'prepared' && j.awaitingApproval) || (approval && ['shortlisted', 'prepared', 'apply_ready'].includes(j.status));
// What it held: the answers, for the writer and for the yes, which holds only for the same ones (form.mjs, changedSince).
function keptForm(o, approval, resume) {
  const fields = list(obj(o.sheet).fields).filter((f) => f.label && ![undefined, null, ''].includes(f.value)).map((f) => ({ label: f.label, ...(f.parent ? { parent: f.parent } : {}), value: f.value }));
  return { fields, resume: resume?.sha ?? null, ...(approval && approval.sheetHash === obj(o.sheet).hash ? { yes: { at: approval.at } } : {}) };
}
function moveJob(o, key, state, resume) {
  const desc = typeof o.desc === 'string' ? o.desc : '';
  const j = { key };
  for (const f of CARRIED) if (o[f] !== undefined && o[f] !== null) j[f] = o[f];
  Object.assign(j, { url: applyUrl(o) || o.url, desc, hash: o.hash || contentHash(o), addedAt: o.firstSeen || new Date().toISOString() });
  j.place = o.rawLocation || [o.city, o.region, o.country].filter(Boolean).join(', ') || (o.remote ? 'Remote' : undefined);
  if (o.employerWebsite) j.website = o.employerWebsite;
  if (o.via === 'web') j.snippet = true;
  for (const f of ['kept', 'askFirst', 'readHolds']) if (o[f] !== undefined) j[f] = o[f];
  if (bySite(o.applyVia) === 'site') j.askFirst = true; // their choice for this one job
  if (o.applyVia === 'employer') j.viaEmployer = true;
  const found = foundOf({ ...o, key }, list(state.posts));
  if (found) j.found = found;

  const declined = Object.keys(obj(o.declined)).length;
  const hold = [...list(o.holdWarnings), ...(o.fillOnly ? ['you said to fill this one and not to send it'] : []), ...(list(o.warnings).includes('injection_suspected') ? ['the posting has text aimed at AI tools'] : []), ...(declined ? ['you declined a legal box on this form'] : [])];
  const own = str(o.resumeFile) ? path.basename(o.resumeFile) : '';
  if (own && own !== resume?.name) hold.push(`you had chosen another resume file for this job: ${own}`);
  if (hold.length) j.holdWarnings = hold;
  if (outcomeOf({ ...o, key }, list(state.applications))) return j;
  const approval = obj(state.approvals)[key];
  if (waited(o, approval)) {
    j.before = keptForm(o, approval, resume);
    // With no yes, what was held for more than the person's way of applying stays held.
    if (!j.before.yes && (o.action !== 'send' || o.mark === 'possible' || o.awaitingApproval)) j.holdWarnings = [...list(j.holdWarnings), 'it waited for your yes before the update'];
  }

  const leave = (why) => { j.left = { why, at: o.statusAt || new Date().toISOString() }; };
  const stop = (kind, words) => { j.stop = { kind, words, at: o.statusAt || new Date().toISOString() }; };
  const pick = obj(obj(state.start).pick);
  const shown = Date.parse(pick.shownAt || pick.doneAt);
  const lowScore = typeof o.fit === 'number' && (o.action === 'skip' || o.fit < 50) && str(o.skipReason) === str(String(o.fitLine || '').slice(0, 160));
  const leftAs = obj(o.left).reason;
  const parked = list(obj(o.parked).reasons);
  if (o.status === 'closed') leave('the posting closed');
  else if (o.status === 'skipped') { if (!lowScore) leave(o.skipReason || 'you skipped it'); }
  else if (['not_a_job', 'duplicate'].includes(leftAs)) leave(leftAs === 'duplicate' ? 'the same job as another one' : 'not a job');
  else if (o.openedAt || o.siteShownAt || o.linkedinShownAt) leave('its page was opened for you to apply yourself');
  else if (pick.status === 'done' && !o.kept && Date.parse(o.checkedAt) <= shown) leave('you did not keep it at your pick');
  if (parked.includes('injection_suspected')) stop('page_gives_orders', 'the posting or page has text aimed at AI tools');
  else if (leftAs === 'sign_in') stop('sign_in', 'it needs a sign-in');
  else if (leftAs === 'other_system') stop('no_form', 'its form is on a system that could not be filled');
  else if (o.status === 'stopped') {
    const last = obj(list(state.stops).filter((s) => s.key === key).pop()).kind || parked.find((r) => STOPS[r]);
    if (!ASKS.includes(last) && !(last === undefined && parked.some((r) => ASKS.includes(r)))) stop(STOPS[last] || 'no_form', `the earlier version stopped here${last ? ` (${last.replace(/_/g, ' ')})` : ''}`);
  }
  return j;
}

// A hiring post that asks for a message was saved apart from the jobs. It comes over as a job, with the address that stands in the post.
function leadJob(l, key) {
  const post = str(l.postText || l.excerpt), address = str(l.emailFromPost);
  const desc = address && !post.toLowerCase().includes(address.toLowerCase()) ? `${post}\n${address}` : post;
  const j = { key, url: str(l.url) || key, title: str(l.role) || 'Hiring post', company: str(l.employer) || (str(l.author) ? `${str(l.author)}, employer not named` : 'Employer not named'), desc, addedAt: l.foundAt || new Date().toISOString(), lead: true };
  j.hash = contentHash(j);
  if (str(l.place)) j.place = str(l.place);
  if (['done', 'not_interested'].includes(l.status)) j.left = { why: l.status === 'done' ? 'you were done with this post' : 'you were not interested', at: j.addedAt };
  return j;
}
const leadsOf = (state) => list(state.leads).filter((l) => l && typeof l === 'object' && !l.joinedJob && str(l.key || l.url)).map((l) => [str(l.key || l.url), l]);

// ---- the search ----
// The followed company boards, which each sweep reads, and the searches that ran. Jobs keep their search's id, so the ids go on from the last one.
// A board counts as not read yet: the next sweep reads it.
function moveSearch(state, old) {
  const boards = boardsOf(state);
  for (const b of list(old.boards)) if (b.ats && b.token && !boards.some((x) => boardId(x) === boardId(b))) boards.push({ name: b.name, ats: b.ats, token: b.token, region: b.region, from: b.from, lastRead: null });
  const mine = list(state.search.history);
  const theirs = list(old.history).filter((h) => h.id && !mine.some((x) => x.id === h.id));
  state.search.history = [...theirs, ...mine];
  state.search.seq = Math.max(0, ...[state.search.seq, old.seq, ...state.search.history.map((h) => String(h.id).slice(1))].map(Number).filter(Number.isFinite));
}

// ---- the old setup's own rules, copied ----
const bySite = (v) => (v === 'linkedin' ? 'site' : v); // an older name of the job-site choice
const INTERVALS = { daily: 1440, twice_daily: 720, weekly: 10080 };
// The number for each round of their search, with the same period. The first round's own number is for that round alone.
function mostOf(rules, frequency) {
  const rule = rules.filter((r) => r.effect === 'period_max').pop();
  const v = rule ? rule.value : 5; // 5 is the size the old setup recommended and used when none was set
  const each = v && typeof v === 'object' ? v.perRound ?? v.perDay : v;
  if (!(Number(each) >= 0)) return { most: null };
  const minutes = INTERVALS[frequency] || Number((/^every_(\d+)m$/.exec(frequency) || [])[1]) || 1440;
  const named = { 60: 'hour', 1440: 'day', 10080: 'week' }[minutes];
  const [per, size] = [['day', 1440], ['hour', 60], ['minute', 1]].find(([, m]) => minutes % m === 0);
  return { most: { n: Number(each), ...(named ? { per: named } : { per, every: minutes / size }) } };
}
const FEATURES = { sources: 'searches', contacts: 'contacts' };
function paidOn(state) {
  const m = obj(state.money);
  const picked = Array.isArray(m.features) ? m.features : { add5: ['sources'], add10: ['sources', 'contacts'] }[m.answer] || [];
  return Object.keys(FEATURES).filter((f) => picked.includes(f) && !(f === 'sources' && m.sourcesOff === true)).map((f) => FEATURES[f]);
}
const isSite = (s) => /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(s);
const siteOf = (s) => (hostOf(/^https?:/i.test(str(s)) ? str(s) : `https://${str(s)}`) || '').replace(/^www\./, '');
// The companies they excluded, with their sites, and those where they fill and never send.
function exclusions(rules, profile) {
  const guard = (v) => (typeof v === 'string' ? { name: v } : obj(v));
  const named = (effect) => rules.filter((r) => r.effect === effect).map((r) => guard(r.value)).filter((g) => str(g.name));
  // The block holds no name with brackets or a comma: "Meta (Facebook)" is two names, and ", Inc." goes.
  const plain = (name) => { const [, one, two] = /^([^()]*?)\s*\(([^()]*)\)\s*$/.exec(name) || []; return (one ? [one, two] : [name]).map((x) => x.replace(/,\s*(inc|llc|ltd|corp|co)\.?$/i, '').trim()).filter(Boolean); };
  const each = (g) => { const sites = [].concat(g.domains ?? g.domain ?? []).map(siteOf).filter(Boolean); return [g.name, ...list(g.aliases)].filter(str).flatMap(plain).map((name, i) => ({ name, sites: i ? [] : sites })); };
  const excluded = list(obj(profile.unattended).excludeCompanies).filter(str).map((name) => ({ name }));
  const held = (guards, more = {}) => guards.flatMap(each).map((e) => ({ name: e.name, sites: e.sites.filter(isSite), ...more }));
  return { never: held([...named('exclude_company'), ...excluded]), fill: held(named('fill_only').filter((g) => g.name !== 'all'), { fill: true }) };
}

// ---- the widest that the old setup allowed ----
// What the earlier version held in code when it sent on its own, beside the lines that the block has for everyone.
const allowed = (profile) => (profile.applyMode === 'auto_write' ? ['terms', 'answers'] : list(profile.autoAllow));
const SHOWN = { 'legal boxes': 'a form with legal terms to agree to', 'written answers': 'a form with an answer that I wrote' };
const showFirstOf = (profile) => [['terms', 'legal boxes'], ['answers', 'written answers']].filter(([k]) => !allowed(profile).includes(k)).map(([, line]) => line);
// Their own limits from a still older setup. The earlier version sent nothing alone until they stood in the person's words, so the document needs them too.
const limitsOf = ({ minScore, excludeLevels, hosts }) => [
  ...(minScore > 0 ? [{ word: String(minScore), say: `only from a score of ${minScore}` }] : []),
  ...list(excludeLevels).filter(str).map((x) => ({ word: x, say: `no job at the level ${x}` })),
  ...(list(hosts).includes('*') ? [] : list(hosts).filter(str).map((x) => ({ word: x, say: `forms on ${x}` }))),
];
// Why sending alone does not go on, as the person hears it. The earlier version held these too.
function notAlone(state, profile) {
  const u = obj(profile.unattended), search = obj(profile.search);
  const same = (a, b) => JSON.stringify([...list(a)].sort()) === JSON.stringify([...b].sort());
  const places = Array.isArray(profile.places) ? profile.places : search.place ? [search.place] : [];
  const remote = typeof search.remote === 'boolean' ? search.remote : profile.remote;
  if (!obj(obj(state.consent).dryRun).confirmedAt) return 'you had allowed me to send on my own, but the first form was never confirmed, so no form went out that way';
  if ((u.places !== undefined && !same(u.places, places)) || (u.remote !== undefined && (u.remote === true) !== (remote === true)) || (u.roles !== undefined && !list(u.roles).some((r) => str(r).toLowerCase() === str(search.role).toLowerCase()))) return 'I sent on my own only for places or roles that are not the ones of your search now';
  return null;
}
function aloneText(state, profile, off) {
  const first = showFirstOf(profile), limits = limitsOf(obj(profile.unattended)), floor = profile.emailMinScore ?? obj(profile.unattended).emailMinScore;
  return [`Before, ${off || 'I sent on my own what fits you'}.`,
    first.length && `Shown to you first, before and now: ${first.map((x) => SHOWN[x]).join(', and ')}.`,
    limits.length && `Your own limits for it: ${limits.map((x) => x.say).join(', ')}. I go by them as your document says them, so please look: ${documentFile()}`,
    obj(state.consent).email && `Emails could go out while you were away${typeof floor === 'number' ? ` from a score of ${floor}` : ''}. Now I show you each one until you say that emails go out too.`].filter(Boolean).join(' ');
}
// What the person has to hear after the move, for their note.
const changes = (forms, leads, wake, own = [], filled = 0) => [...(filled ? [`${filled} ${filled === 1 ? 'form is filled and waits' : 'forms are filled and wait'} for your submit: did you press it? Until you say, they count as not known.`] : []), ...(own.length ? [`Companies where you press submit yourself stay so: ${own.join(', ')}.`] : []), 'Your saved jobs came over and are read and scored again.', ...(wake ? ['Your search still runs by itself while a session is open.'] : []), ...(leads ? [`Your saved hiring posts came over as jobs: ${leads}.`] : []), ...(forms ? [`Forms that waited for you: ${forms}. Their answers came over, and the forms are read again from their pages. A yes that you gave holds when a form still takes the same answers.`] : []), 'One thing is gone: the paid writer.'];
const NOW = { 'on my own': 'I still send on my own', paused: 'Sending is paused', 'you press submit': 'I fill the forms and you press submit', 'show you first': 'I show you each form until you tell me to send on my own' }; // by the line "Send" of the document
const fillsAll = (rules) => rules.some((r) => r.effect === 'fill_only' && (r.value === true || r.value === 'all'));
function widest({ bad, state, profile, rules, lessons }) {
  const { most } = mostOf(rules, profile.frequency);
  const why = bad.length ? ['a part of your earlier setup could not be read'] : [];
  // "open_only" filled no form at all, so it never becomes "you press submit", which fills without a yes.
  const fills = profile.applyMode === 'fill_only' || (fillsAll(rules) && profile.applyMode !== 'open_only');
  const auto = Boolean(obj(state.consent).unattended) && ['auto_no_new', 'auto_write'].includes(profile.applyMode) && !fills;
  const off = auto && notAlone(state, profile);
  const send = state.sendPause ? 'paused' : fills ? 'you press submit' : auto && !off && !bad.length ? 'on my own' : 'show you first';
  const alone = auto ? aloneText(state, profile, off) : null;
  if (list(obj(state.money).features).includes('writing')) why.push('paid writing was on, and it no longer exists: I write the texts myself');
  const on = paidOn(state);
  if (on.length) why.push(`paid ${on.join(' and ')} stay on, as before, within the limits that EverVerb holds for a call and for a day`);
  const pause = obj(state.sendPause);
  if (pause.why === 'unchecked_send') why.push(`sending is paused: the application to ${pause.company} went out, and I have no record that its form passed the last check. Look at what it got (your confirmation email, or the tab in Chrome) before you tell me to go on`);
  else if (state.sendPause) why.push(`sending is paused, as you asked.${str(pause.words) ? ` You said: "${pause.words}"` : ''}`);
  const { never, fill } = exclusions(rules, profile);
  const pending = Object.entries(obj(profile.referrals)).filter(([, r]) => obj(r).status === 'pending').map(([k, r]) => r.company || k);
  const askFirst = [...fill, ...pending.map((name) => ({ name, sites: [], referral: true })), ...lessons.filter((l) => l.effect === 'company_attended').map((l) => ({ name: l.subject, sites: [] }))];
  const real = (e) => /[\p{L}\p{N}]/u.test(str(e.name)); // a name with no letter or digit names nobody
  const pick = obj(obj(state.start).pick).status === 'pending' && profile.applyMode !== 'open_only'; // their pick from the first list still waits
  const jobSites = { site: 'you apply', ask: 'ask me' }[bySite(obj(profile.apply).where)];
  return { ...(jobSites ? { jobSites } : {}), send, alone, showFirst: !auto ? [] : showFirstOf(profile).length ? showFirstOf(profile) : ['nothing'], limits: auto ? limitsOf(obj(profile.unattended)).map((x) => x.word) : [], ...(pick ? { pick } : {}), most, paid: { on }, never: never.filter(real), askFirst: askFirst.filter(real), why };
}

function moveResume(state, profile) {
  if (state.resume) return false;
  const file = str(profile.resumeUploadPath || profile.resumePath);
  try {
    const text = str(profile.resumeText) || str(readOr(oldFile('resume.txt')));
    if (text) writeAtomic(resumeText(), text);
    if (!file && text) { // pasted: it is their resume, as J resume takes a text file
      const to = resumeFile({ name: 'resume.txt' });
      fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
      writeAtomic(to, text);
      state.resume = { name: path.basename(to), sha: shaFile(to) };
    }
    if (!file) return false;
    if (!/\.(pdf|docx?|odt|rtf|txt)$/i.test(file) || !mtime(file)) return true;
    const to = resumeFile({ name: path.basename(file) });
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    fs.copyFileSync(file, to);
    state.resume = { name: path.basename(to), sha: shaFile(to) };
    return false;
  } catch { return true; } // a resume that cannot be copied is missing, and the move goes on
}

// ---- all of the old setup, read anew each time ----
function readAll() {
  const bad = [];
  const [state, profile, overlay, prefs] = ['state.json', 'profile.json', 'rules.json', 'prefs.json'].map((f) => readOld(f, bad));
  const answers = list(readOld('answers.json', bad).entries).filter(Boolean);
  return { bad, state, profile, prefs, rules: list(overlay.rules).filter(Boolean), lessons: list(overlay.lessons).filter((l) => l && Date.parse(l.expires) > Date.now()), answers };
}
function summary({ bad, state, profile }) {
  const coming = oldSends(state);
  const gone = new Set(coming.map((s) => s.key));
  const waiting = Object.entries(obj(state.jobs)).filter(([key, j]) => j && !gone.has(key) && waited(j, obj(state.approvals)[key])).length;
  const count = (outcome) => coming.filter((s) => s.outcome === outcome).length;
  return {
    counts: { jobs: Object.values(obj(state.jobs)).filter((j) => j && typeof j === 'object').length, sent: count('sent'), mayHaveBeenSent: count('unknown'), waitingForms: waiting, unreadableRecords: oldRecords().corrupt, unreadableFiles: bad },
    toWrite: { contacts: Object.values(obj(state.contacts)).flat().length, events: Object.keys(obj(obj(state.events).items)).length }, // the model writes them into tools/people.md
    hiringPosts: leadsOf(state).length,
    filled: Object.entries(obj(state.jobs)).filter(([key, j]) => j && j.fillReady && outcomeOf({ ...j, key }, list(state.applications)) === 'unknown').length,
    ...(state.watcherEver && mtime(oldFile('profile.json')) ? { wake: str(profile.frequency) || 'daily' } : {}), // their search ran by itself
    notMoved: {},
  };
}

// A setup that holds nothing of theirs is no earlier setup: the skill was opened and left.
function nothingThere() {
  if (mtime(oldFile('profile.json')) || oldRecords().records.length) return false;
  const bad = [];
  const [state, rules, answers] = ['state.json', 'rules.json', 'answers.json'].map((f) => readOld(f, bad));
  const held = [state.jobs, state.applications, state.leads, state.contacts, rules.rules, answers.entries];
  return !bad.length && held.every((v) => !Object.keys(v || {}).length);
}
const hasOld = () => [oldFile('state.json'), oldFile('profile.json')].some(mtime) && !nothingThere();
export function moveOlder() {
  if (!hasOld()) return null;
  const from = mtime(oldFile('state.json'));
  const size = from === null ? null : fs.statSync(oldFile('state.json')).size;
  const mine = loadState();
  if (mine.moved && (from === null || (mine.moved.from === from && mine.moved.size === size))) return null;
  if (mine.moved) { // a session of the earlier version still ran: only what went out since comes over
    const bad = [];
    const old = readOld('state.json', bad);
    if (bad.length) return null;
    return updateState((state) => { Object.assign(state.moved, { from, size }); return { brought: bringSends(state, oldSends(old)) }; });
  }
  const all = readAll();
  const older = widest(all);
  // The gate is shut before anything else is written, so a stop in the middle leaves it shut. This first write makes the check value too.
  updateState((state) => { if (!state.moved) state.older = older; });
  return updateState((state) => {
    if (state.moved) return null;
    if (moveResume(state, all.profile)) state.older.noResume = true;
    for (const [key, o] of Object.entries(obj(all.state.jobs))) {
      if (!o || typeof o !== 'object') continue;
      const moved = moveJob(o, key, all.state, state.resume);
      const there = Object.hasOwn(state.jobs, key) ? state.jobs[key] : null;
      if (!there) state.jobs[key] = moved;
      else for (const f of ['left', 'stop', 'holdWarnings', 'readHolds', 'askFirst', 'before']) if (moved[f]) there[f] ||= moved[f]; // found again before the move: the holds still apply
    }
    for (const [key, l] of leadsOf(all.state)) if (!Object.hasOwn(state.jobs, key)) state.jobs[key] = leadJob(l, key);
    bringSends(state, oldSends(all.state));
    moveSearch(state, obj(all.state.search));
    for (const r of all.rules) if (['exclude_company', 'fill_only'].includes(r.effect)) {
      const v = obj(r.value);
      for (const company of list(v.notCovered).filter(str)) for (const name of [v.name, ...list(v.aliases)].filter(str)) addOther(state, name, company);
    }
    state.moved = { at: new Date().toISOString(), from, size };
    return { moved: true };
  });
}

// ---- J older ----
// The old settings as plain data, for the model that writes the document. It judges nothing.
function settings() {
  const all = readAll();
  const { resumeText: _, ...profile } = all.profile;
  const kept = loadState().older;
  const older = kept && bothWays(kept, all);
  // Only what they typed: a text that the skill wrote is not their words, also after their yes. A job's own copy of an answer that they gave for
  // every job says nothing more.
  const typed = all.answers.filter((e) => e.how === 'typed');
  const general = typed.filter((e) => !e.perJob);
  const isFirst = (e) => list(e.options).length > 0 && e.answer === e.options[0];
  const answers = typed.filter((e) => !(e.perJob && general.some((g) => g.q === e.q && g.answer === e.answer && isFirst(g) === isFirst(e)))).map((e) => {
    const job = obj(obj(all.state.jobs)[e.source]);
    const givenFor = [job.company, e.office || job.rawLocation || [job.city, job.country].filter(Boolean).join(', ')].filter(Boolean).join(', ') || (e.perJob && e.source);
    return { q: e.q, answer: e.answer, ...(e.perJob ? { perJob: true } : {}), ...(givenFor ? { givenFor } : {}), ...(isFirst(e) ? { firstOption: true } : {}) };
  });
  // Samples that they kept private are not handed over.
  const writing = ['rules', ...(obj(obj(all.state.consent).excerpts).hash ? ['samples'] : [])].map((n) => path.join(root(), 'writing', `${n}.md`)).filter(mtime);
  return { ok: true, document: documentFile(), widest: older || null, profile, rules: all.rules, lessons: all.lessons, note: str(all.prefs.note) || null, answers, textsLeftOut: all.answers.length - typed.length, writing, contacts: obj(all.state.contacts), leads: leadsOf(all.state).filter(([, l]) => l.intro).map(([key, l]) => ({ key, status: l.status, draft: l.intro })), events: obj(obj(all.state.events).items), ...(hasOld() ? summary(all) : {}), ...(older?.noResume ? { resume: 'missing' } : {}) };
}

const LISTING = ['you apply', 'ask me']; // the stricter one first
const RANK = ['paused', 'you press submit', 'show you first', 'on my own'];
const PER_DAYS = { minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7 };
const rate = (most) => most.n / (PER_DAYS[most.per] * (most.every || 1));
// The stricter of what the move kept and what the old files say now, line by line. With the old folder gone, the kept one alone.
function bothWays(was, all) {
  if (!hasOld()) return was;
  const now = widest(all);
  const [slow, fast] = [was.most, now.most].filter(Boolean).sort((a, b) => rate(a) - rate(b));
  const union = (line) => [...new Map([...was[line], ...now[line]].map((e) => [JSON.stringify(e), e])).values()];
  return {
    ...was, send: RANK[Math.min(RANK.indexOf(was.send), RANK.indexOf(now.send))], alone: now.alone, showFirst: [...new Set([...list(was.showFirst), ...now.showFirst])].filter((x, _, all) => x !== 'nothing' || all.length === 1), limits: now.limits, most: slow ? { ...slow, n: Math.min(slow.n, (fast || slow).n) } : null,
    pick: Boolean(was.pick && now.pick), ...(LISTING.find((x) => [was.jobSites, now.jobSites].includes(x)) ? { jobSites: LISTING.find((x) => [was.jobSites, now.jobSites].includes(x)) } : {}), paid: { on: was.paid.on.filter((k) => now.paid.on.includes(k)) }, never: union('never'), askFirst: union('askFirst'), why: [...new Set([...was.why, ...now.why])],
  };
}
// One sentence for each line of the block that allows more than the old setup did.
function wider(block, was) {
  const out = [];
  const add = (line, stands, most) => out.push(`"${line}" is "${stands}". The most is "${most}".`);
  if (!(was.send === 'on my own' ? RANK : ['paused', was.send]).includes(block.send)) add('Send', block.send, was.send);
  const shown = list(was.showFirst).filter((x) => x !== 'nothing' && !list(block.showFirst).includes(x));
  if (shown.length && block.send !== 'you press submit') out.push(`"Show first" does not name: ${shown.join(', ')}. The earlier version sent no such form on its own.`);
  if (was.jobSites && !(block.jobSites === 'you apply' || block.jobSites === was.jobSites)) out.push(`The line "Job site listings: ${was.jobSites}" is missing.`);
  if (was.pick && !block.pick) out.push('Their pick from the first list still waits, and the line "First list: you pick" is missing.');
  const { most } = block;
  // Neither a faster rate nor a bigger lot at once.
  if (was.most && (!most || Math.max(most.n, most.first || 0) > was.most.n || rate(most) > rate(was.most))) add('Most', most ? perText(most) : 'no number', perText(was.most));
  const text = sources().document.toLowerCase();
  const unsaid = list(was.limits).filter((x) => !text.includes(x.toLowerCase()));
  if (unsaid.length && ['on my own', 'paused'].includes(block.send)) out.push(`The words below the block do not say their own limits for sending alone: ${unsaid.join(', ')}.`);
  // A name that no line can hold passes when it stands in the words and nothing goes out on its own.
  // A referral that they wait for stands as one, or the company is under "Never".
  const named = (entries, { name, referral, fill }) => (onlyLegalForm(name) ? !block.send.startsWith('on my own') && hasWords(text, name.toLowerCase())
    : entries.some((e) => (!referral || e.referral || block.never.includes(e)) && (!fill || e.fill || block.never.includes(e) || block.send === 'you press submit') && companyMatch(e, { company: name }) === 'same'));
  const sited = (entries, sites) => sites.every((d) => entries.some((e) => e.sites.some((s) => d === s || d.endsWith(`.${s}`))));
  for (const [line, names, entries] of [['Never', was.never, block.never], ['Ask first', was.askFirst, [...block.never, ...block.askFirst]]]) {
    const lost = names.filter((e) => !(named(entries, e) && sited(entries, e.sites)));
    if (!lost.length) continue;
    out.push(`"${line}" does not hold: ${lost.map((e) => { const inside = [...e.sites, ...(e.fill ? ['only fill'] : [])]; return inside.length ? `${e.name} (${inside.join(', ')})` : e.name; }).join('; ')}.`);
    for (const e of lost.filter((x) => onlyLegalForm(x.name))) out.push(`No line can hold "${e.name}": write it below the block, and set "Send" to "${was.send === 'on my own' ? 'show you first' : was.send}".`);
  }
  return out;
}

function done() {
  const all = readAll();
  const kept = loadState().older;
  const was = kept && bothWays(kept, all)
  return updateState((state) => {
    if (!state.older) return { ok: true, older: 'done' };
    const text = readOr(documentFile());
    if (text === null) return { ok: false, why: 'no_document', say: 'There is no document yet. Write it first.' };
    const block = parseBlock(text);
    if (!block.ok) return { ok: false, why: 'block', say: `The block cannot be read: ${block.problem}.`, line: block.line, allowed: block.allowed };
    const lines = wider(block, was);
    if (lines.length) return { ok: false, why: 'wider', say: lines.join(' ') };
    const { counts, toWrite, notMoved, hiringPosts, wake, filled } = hasOld() ? summary(all) : {}; // with the folder gone there is nothing to count
    // Asked here once, unless the document or their earlier answer has it already. A job there waits for them before it is sent.
    const ask = !block.askFirst.length && !obj(obj(all.profile).referralList).answeredAt;
    const note = { id: newId(), at: new Date().toISOString(), counts, tell: changes(counts?.waitingForms, hiringPosts, wake, was.askFirst.filter((e) => e.fill).map((e) => e.name), filled), ...(ask ? { ask: 'Which companies do you know someone at who can refer you, or none? I ask you before I send there.' } : {}), why: [...was.why, ...(was.alone ? [`${was.alone} ${NOW[block.send]}.`] : [])], toWrite, notMoved: { ...notMoved, ...(was.noResume && !state.resume ? { resume: 'missing' } : {}) } };
    (state.notes ||= []).push(note);
    delete state.older;
    return { ok: true, note };
  });
}

export function olderCommand(o) {
  moveOlder();
  if (!hasOld() && !loadState().older) return { ok: false, why: 'no_older', say: 'There is no older setup here.' };
  return o.done ? done() : settings();
}

// An old copy of the skill that is still installed: a look for its files, no command run.
export function oldCopy() {
  const config = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const project = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const folders = [path.join(os.homedir(), '.agents'), config, path.join(project, '.agents'), path.join(project, '.claude')].map((d) => path.join(d, 'skills', 'job-search'));
  const found = [...new Set(folders)].filter((d) => fs.existsSync(path.join(d, 'scripts', 'lib', 'move.mjs')));
  return found.length ? found : null;
}
