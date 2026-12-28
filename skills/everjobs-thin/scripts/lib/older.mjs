// The one move of an older setup (the folder job-search) into this skill. The old files are only read, and the old folder is the copy.
// Nothing here may allow more than the old setup allowed, and nothing that went out, or may have, may go out again. Where the old setup
// held something that no line can hold, the document says "show you first". The old skill's code is not used: the few rules needed are here.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED, parseBlock } from './block.mjs';
import { contentHash } from './content.mjs';
import { resumeFile, shaFile } from './form.mjs';
import { companyMatch, hostOf } from './sites.mjs';
import { periodStart, wantsNow } from './gates.mjs';
import { personKey } from './read.mjs';
import { documentFile, home, loadState, newId, readOr, resumeText, sends, sha, toolsDir, updateState, writeAtomic, writeRecord } from './store.mjs';
import { graph } from './find/graph.mjs';

export const SHOW_WRITTEN = 'Show me a form first when you wrote an answer on it yourself.';
const SHOW_TERMS = 'Show me required terms before you accept them.';
const TICK_TERMS = 'I said yes to this: tick the legal boxes that a form requires (privacy notices, terms, arbitration).';

const root = () => path.dirname(home());
const oldDir = () => path.join(root(), 'job-search');
const oldFile = (name) => path.join(oldDir(), name);
const list = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const str = (v) => String(v ?? '').trim();
const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
const andList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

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
  const jobs = obj(state.jobs);
  const applications = list(state.applications).filter(Boolean);
  const out = [];
  const add = (key, company, title, url, at, outcome, more = {}) => out.push({ step: sendId(key), key: String(key), company: str(company), title: str(title), url, at, outcome, ...more });
  for (const [key, j] of Object.entries(jobs)) {
    const outcome = outcomeOf({ ...j, key }, applications);
    const ledger = applications.find((a) => a.key === key) || {};
    if (outcome) add(key, j.company, j.title, applyUrl(j), when(obj(j.send).at, obj(j.applied).at, ledger.at, j.statusAt, j.mayAt, obj(j.inFlight).at, obj(j.fillReady).at, j.unknownSend), outcome, skillSent({ ...j, key }, applications) ? { by: 'skill' } : {});
  }
  for (const a of applications) {
    if (!a.key || Object.hasOwn(jobs, a.key)) continue;
    const [company, title] = String(a.companyKey || '').split('|');
    add(a.key, company, title, /^https?:/.test(a.key) ? a.key : null, when(a.at), 'sent', a.source ? {} : { by: 'skill' });
  }
  // A record of a filled form whose job is gone: nobody can tell.
  for (const r of oldRecords().records) if (r.key && !Object.hasOwn(jobs, r.key) && !out.some((s) => s.key === r.key)) add(r.key, r.company, r.title, r.url || null, when(r.checkedAt), 'unknown', { by: 'skill' });
  const emails = obj(state.emails);
  const addresses = { ...obj(emails.sent) };
  for (const d of Object.values(obj(emails.drafts))) if (d.to && (d.handedAt || d.status === 'approved')) addresses[str(d.to).toLowerCase()] ||= d.handedAt || d.approvedAt || d.addedAt;
  for (const [to, at] of Object.entries(addresses)) add(`email:${to}`, '', '', null, when(at), list(emails.log).some((l) => str(l.to).toLowerCase() === to && l.how === 'sent') ? 'sent' : 'unknown', { email: to });
  return out;
}
// Records first, then the jobs. A record that is there stays, except that "unknown" can become "sent".
function bringSends(state, coming) {
  const have = new Map(sends().map((s) => [s.step, s]));
  let n = 0;
  for (const s of coming) {
    let r = have.get(s.step);
    if (!r || (r.outcome === 'unknown' && s.outcome === 'sent')) { r = { by: 'before', ...s }; writeRecord(r); n++; }
    const j = Object.hasOwn(state.jobs, s.key) ? state.jobs[s.key] : null;
    // Also after a stop in the middle, where the record is there and the job does not know it yet. A "did not go out" of the person stays.
    if (!j || j.step || r.outcome === 'not_sent' || (j.end && !['not_sent', 'stopped'].includes(j.end.outcome) && !(r.outcome === 'sent' && j.end.outcome !== 'sent'))) continue;
    j.end = { step: s.step, at: r.at, checkedAt: null, outcome: r.outcome, words: r.outcome === 'unknown' ? 'the earlier version could not tell if this went out' : '', by: r.by };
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
function moveJob(o, key, { state, profile, counts, wants }) {
  const desc = typeof o.desc === 'string' ? o.desc : '';
  const j = { key };
  for (const f of CARRIED) if (o[f] !== undefined && o[f] !== null) j[f] = o[f];
  Object.assign(j, { url: applyUrl(o) || o.url, desc, hash: o.hash || contentHash(o), addedAt: o.firstSeen || new Date().toISOString() });
  j.place = o.rawLocation || [o.city, o.region, o.country].filter(Boolean).join(', ') || (o.remote ? 'Remote' : undefined);
  if (o.employerWebsite) j.website = o.employerWebsite;
  if (o.via === 'web') j.snippet = true;
  for (const f of ['kept', 'askFirst', 'readHolds']) if (o[f] !== undefined) j[f] = o[f];
  if (onSite(o, profile)) j.askFirst = true; // the old setup left it to the person to apply on the job site
  const found = foundOf({ ...o, key }, list(state.posts));
  if (found) j.found = found;

  const counted = wants !== null && typeof o.fit === 'number' && Boolean(o.action) && counts(o); // a score with no action is read again
  if (counted) Object.assign(j, { fit: o.fit, mark: o.mark || 'no', action: o.action, office: o.office || null, line: o.fitLine || '', wants, ...(o.contactTitles ? { contactTitles: o.contactTitles } : {}) });
  const declined = Object.keys(obj(o.declined)).length;
  const hold = [...list(o.holdWarnings), ...(o.fillOnly ? ['you said to fill this one and not to send it'] : []), ...(list(o.warnings).includes('injection_suspected') ? ['the posting has text aimed at AI tools'] : []), ...(declined ? ['you declined a legal box on this form'] : [])];
  if (hold.length) j.holdWarnings = hold;
  if (outcomeOf({ ...o, key }, list(state.applications))) return j;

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

// ---- the old setup's own rules, copied ----
const bySite = (v) => (v === 'linkedin' ? 'site' : v); // an older name of the job-site choice
const whereOf = (p) => bySite(obj(p.apply).where);
const onSite = (o, profile) => bySite(o.applyVia) === 'site' || (bySite(o.applyVia) !== 'employer' && list(o.siteLinks).length > 0 && ['site', 'ask'].includes(whereOf(profile)));
const placesOf = (p) => (Array.isArray(p.places) ? p.places : obj(p.search).place ? [p.search.place] : []);
const remoteOf = (p) => (typeof obj(p.search).remote === 'boolean' ? p.search.remote : typeof p.remote === 'boolean' ? p.remote : null);
const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v));
const samePlaces = (a, b) => JSON.stringify(a.map(String).sort()) === JSON.stringify(b.map(String).sort());
// Does the old score still count: it judged the person and the text as they are now.
function verdictTest(profile, prefs) {
  const facts = obj(profile.facts);
  const person = { role: obj(profile.search).role || null, roleWords: [...list(obj(profile.search).roleWords), ...list(obj(profile.search).variants)], remote: remoteOf(profile), freelance: profile.freelance || null, applying: { auto_no_new: 'automatic', open_only: 'never' }[profile.applyMode] || 'ask', places: placesOf(profile), resume: str(profile.resumeText).trim() || null, location: facts.location || null, work: facts.work_status || null };
  const now = sha(canonical({ note: prefs.wantsRev || 0, person })).slice(0, 12);
  return (j) => j.reviewAgain !== true && !(j.reviewedHash && j.reviewedHash !== j.hash) && j.wantsFor === now;
}
const INTERVALS = { daily: 1440, twice_daily: 720, weekly: 10080 };
// The size of a round and how often, as a number a day or a week. `under`: fewer than one a week, which no line can hold.
function mostOf(rules, frequency) {
  const rule = rules.filter((r) => r.effect === 'period_max').pop();
  const v = rule ? rule.value : 5; // 5 is the size the old setup recommended and used when none was set
  const each = v && typeof v === 'object' ? v.perRound ?? v.perDay : v;
  if (!(Number(each) >= 0)) return { line: 'no number' };
  const minutes = INTERVALS[frequency] || Number((/^every_(\d+)m$/.exec(frequency) || [])[1]) || 1440;
  const per = minutes <= 1440 ? 1440 : 10080;
  const n = Math.floor((Number(each) * per) / minutes);
  return { line: `${Math.max(1, n)} a ${per === 1440 ? 'day' : 'week'}`, under: n < 1 };
}
const FEATURES = { sources: 'searches', contacts: 'contacts', writing: 'writing' };
function paidOn(state) {
  const m = obj(state.money);
  const picked = Array.isArray(m.features) ? m.features : { add5: ['sources'], add10: ['sources', 'contacts'] }[m.answer] || [];
  return Object.keys(FEATURES).filter((f) => picked.includes(f) && !(f === 'sources' && m.sourcesOff === true)).map((f) => FEATURES[f]);
}
// The wallet's own daily limit, from the installed command. Read only.
function dailyLimit() {
  const dirs = [...String(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin')].filter(Boolean);
  const bin = ['eververb', 'tenjin'].flatMap((n) => dirs.map((d) => path.join(d, n))).find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } });
  if (!bin) return null;
  try {
    const j = JSON.parse(spawnSync(bin, ['config', 'get', 'sessionBudget', '--json'], { encoding: 'utf8', timeout: 30000 }).stdout);
    const d = obj(j.data);
    const v = d.value !== undefined ? d.value : obj(d.sessionBudget).value;
    const usd = parseFloat(String(obj(v).usd ?? v).replace(/[^0-9.]/g, ''));
    return j.ok === true && usd > 0 ? Number(usd.toFixed(6)) : null;
  } catch { return null; }
}

// ---- company names for the block ----
const isSite = (s) => /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(s);
const siteOf = (s) => (hostOf(/^https?:/i.test(str(s)) ? str(s) : `https://${str(s)}`) || '').replace(/^www\./, '');
const clean = (s) => str(s).replace(/[(),]/g, ' ').replace(/;/g, ' ').replace(/\s+and\s+/gi, ' & ').replace(/\s+or\s+/gi, '-or-').replace(/\.\s+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
// Entries {name, sites, why}. Each is tried alone on the block's own reader: one that it cannot hold goes into the text.
function companyLine(name, entries) {
  const good = new Map();
  const failed = [];
  for (const e of entries) {
    const n = clean(e.name);
    const inside = e.why || e.sites.filter(isSite).join(', ');
    const item = inside ? `${n} (${inside})` : n;
    const read = parseBlock(`CHECKED BEFORE EACH SEND AND PAYMENT\nSend: paused\nMost: no number\nPaid: free only\nNever:${name === 'Never' ? ` ${item}` : ''}\nAsk first:${name === 'Never' ? '' : ` ${item}`}\nEND`);
    const got = read.ok ? (name === 'Never' ? read.never : read.askFirst) : [];
    if (got.length === 1 && got[0].name === n) good.set(item.toLowerCase(), item);
    else failed.push([str(e.name), ...e.sites].join(' '));
  }
  return { line: [...good.values()].join(', '), failed };
}
function exclusions(rules, profile) {
  const guard = (v) => (typeof v === 'string' ? { name: v } : obj(v));
  const named = (effect) => rules.filter((r) => r.effect === effect).map((r) => guard(r.value)).filter((g) => str(g.name));
  const each = (g) => { const sites = [].concat(g.domains ?? g.domain ?? []).map(siteOf).filter(Boolean); return [g.name, ...list(g.aliases)].filter(str).map((name, i) => ({ name, sites: i ? [] : sites })); };
  const excluded = list(obj(profile.unattended).excludeCompanies).filter(str).map((name) => ({ name }));
  return { never: [...named('exclude_company'), ...excluded].flatMap(each), fill: named('fill_only').flatMap((g) => [g.name, ...list(g.aliases)].map((name) => ({ name, sites: [], why: 'you fill there and do not send' }))) };
}

// ---- the person's words ----
// Their words never act as a heading, a line of the block or a hidden comment.
const own = (text) => str(text).replace(/<!--|-->/g, ' ').split(/\r?\n/).map((l) => (/^\s*(#|CHECKED BEFORE|(Send|Most|Paid|Never|Ask first)\s*:)/i.test(l) ? `> ${l.trim()}` : l.trimEnd())).join('\n');
const item = (text) => `- ${own(text).replace(/\n+/g, '\n  ')}`;
const FACT_NAMES = { first_name: 'First name', last_name: 'Last name', full_name: 'Full name', linkedin: 'LinkedIn', github: 'GitHub' };
const PAY_Q = /salary|pay|compensation|remuneration/i;
const WORK_Q = /\b(visa|sponsor|work permit|authori[sz]ed to work|right to work|legally (?:authori[sz]ed|eligible)|eligib\w* to work|relocat|citizen|clearance)/i;
// Only an answer that they typed or chose comes over. One for the right to work, a visa or pay that was given for one job stays behind.
function answersOf(state, profile, entries) {
  const lines = [];
  let held = 0;
  const facts = obj(profile.facts);
  for (const [k, v] of Object.entries(facts)) {
    if (!str(v) || k === 'salary_expectation') continue;
    if (k !== 'work_status') { lines.push(item(`${FACT_NAMES[k] || k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}: ${v}`)); continue; }
    // A line "question (company, place): answer" was one job's answer.
    for (const line of String(v).split('\n').filter(str)) { if (/\([^()]*\):\s/.test(line)) held++; else lines.push(item(line)); }
  }
  const pay = str(facts.salary_expectation);
  if (pay && !entries.some((e) => e.how === 'typed' && !e.perJob && e.source && PAY_Q.test(str(e.q)) && str(e.answer) === pay)) lines.push(item(`Pay to ask for on forms: ${pay}, by the year.`));
  else if (pay) held++;
  for (const e of entries) {
    const job = obj(obj(state.jobs)[e.source]);
    const mapped = obj(obj(job.fieldMap)[e.field]).source;
    const oneJob = e.how === 'approved' || e.perJob;
    const barred = WORK_Q.test(str(e.q)) || (oneJob && (['work', 'wanted_pay', 'other_pay'].includes(mapped) || PAY_Q.test(str(e.q))));
    if (e.how !== 'typed' || barred || (list(e.options).length && e.answer === e.options[0])) held++;
    else lines.push(item(`${e.q}${oneJob ? ` (asked for one job${job.company ? ` at ${job.company}` : ''} only)` : ''}: ${e.answer}`));
  }
  return { lines, held };
}
const eeoOf = (p) => {
  if (str(p.eeoText)) return p.eeoText;
  if (p.eeo === 'decline_all') return 'Decline to answer every voluntary self-identification (EEO) question.';
  if (typeof p.eeo === 'string') return p.eeo;
  return Object.entries(obj(obj(p.eeo).answers)).filter(([, v]) => str(v)).map(([k, v]) => `${k}: ${v}`).join('\n');
};
function writingOf() {
  return [['rules', 'My writing rules'], ['samples', 'Texts I gave as examples']].flatMap(([name, head]) => {
    const text = str(readOr(path.join(root(), 'writing', `${name}.md`)));
    if (!text) return [];
    if (text.split(/\s+/).length <= 200) return [`${head}:\n\n${own(text)}`];
    const copy = path.join(toolsDir(), `writing-${name}.md`);
    writeAtomic(copy, text);
    return [`${head}: read ${copy}`];
  }).join('\n\n');
}

// ---- the document ----
function documentOf({ state, profile, prefs, rules, lessons, answers, bad }) {
  const why = [];
  const auto = ['auto_no_new', 'auto_write'].includes(profile.applyMode);
  const allow = profile.applyMode === 'auto_write' ? ['terms', 'answers'] : list(profile.autoAllow);
  const u = obj(profile.unattended);
  const pick = obj(obj(state.start).pick);
  const most = mostOf(rules, profile.frequency);
  const { never, fill } = exclusions(rules, profile);
  const unanswered = auto && !obj(profile.referralList).answeredAt;
  const pending = Object.entries(obj(profile.referrals)).filter(([, r]) => obj(r).status === 'pending').map(([k, r]) => ({ name: r.company || k, sites: [], why: 'you wait for a referral' }));
  const ask = [...fill, ...pending,
    ...lessons.filter((l) => l.effect === 'company_attended').map((l) => ({ name: l.subject, sites: [], why: 'a form broke there before' })),
    ...(unanswered && pick.status === 'done' ? Object.values(obj(state.jobs)).filter((j) => j.kept && !['submitted', 'skipped', 'closed'].includes(j.status)).map((j) => ({ name: j.company, sites: [], why: 'you had not said who can refer you' })) : [])];
  const neverLine = companyLine('Never', never);
  const askLine = companyLine('Ask first', ask);

  // Each limit of their own as one sentence of theirs. The reader answers by it.
  const limits = [];
  if (auto) {
    if (u.minScore > 0) limits.push(`Ask me before you apply to a job that you score under ${u.minScore}.`);
    if (list(u.excludeLevels).length) limits.push(`Ask me before you apply to a job with ${list(u.excludeLevels).map((x) => `"${x}"`).join(' or ')} in the title.`);
    if (list(u.hosts).length && !u.hosts.includes('*')) limits.push(`Ask me before you apply to a job through a site other than ${u.hosts.join(' or ')}.`);
    if (profile.emailMinScore > 0) limits.push(`Ask me before you email a job that you score under ${profile.emailMinScore}.`);
    if (bad.length) why.push('a part of your earlier setup could not be read');
    if (!obj(state.consent).unattended) why.push('sending on its own was not switched on with your yes');
    else if (!obj(obj(state.consent).dryRun).confirmedAt) why.push('you had not yet said yes to a first filled form');
    if (pick.status === 'pending') why.push('you had not yet picked from the first list of jobs');
    if (unanswered && pick.status !== 'done') why.push('you had not yet said who can refer you');
    if (rules.some((r) => r.effect === 'fill_only' && (r.value === true || r.value === 'all'))) why.push('you said to fill forms and not send them');
    if (most.under) why.push('you asked for less than one a week');
  }
  const s = obj(profile.search);
  const copy = [
    u.places !== undefined && !samePlaces(list(u.places), placesOf(profile)) && (list(u.places).length ? `in ${andList(u.places)}` : 'that are remote'),
    u.remote !== undefined && (u.remote === true) !== (remoteOf(profile) === true) && (u.remote === true ? 'that are remote' : 'that are not remote'),
    u.roles !== undefined && !list(u.roles).some((r) => str(r).toLowerCase() === str(s.role).toLowerCase()) && `for these roles: ${andList(list(u.roles))}`,
  ].filter(Boolean);
  if (auto && copy.length) why.push(`your automatic sending had its own copy of the search and only sent jobs ${andList(copy)}`);
  if (neverLine.failed.length + askLine.failed.length) why.push('the block cannot hold the name of a company that you named');
  if (bad.includes('state.json')) why.push('the record of what went out could not be read');
  const fillOnly = profile.applyMode === 'fill_only' || rules.some((r) => r.effect === 'fill_only' && (r.value === true || r.value === 'all'));
  const send = state.sendPause ? 'paused' : fillOnly ? 'you press submit' : auto && !why.length ? 'on my own' : 'show you first';

  const on = paidOn(state);
  const limit = on.length ? dailyLimit() : null;
  const block = { Send: send, Most: most.line, Paid: limit ? `at most ${limit} USD a day on ${on.join(', ')}` : 'free only', Never: neverLine.line, 'Ask first': askLine.line };

  const goal = [
    ...(fillOnly ? ['Fill the forms and do not send them: I press submit myself.'] : []),
    ...(auto && !allow.includes('answers') ? [SHOW_WRITTEN] : []),
  ];
  const words = (effects) => rules.filter((r) => effects.includes(r.effect) && str(r.words)).map((r) => item(r.words));
  const person = { role: s.role || null, roleWords: [...list(s.roleWords), ...list(s.variants)], remote: remoteOf(profile), freelance: profile.freelance || null, places: placesOf(profile), facts: Object.fromEntries(Object.entries(obj(profile.facts)).filter(([, v]) => typeof v === 'string')) };
  person.places = [...person.places, ...rules.filter((r) => r.effect === 'place' && r.value).map((r) => String(r.value))];
  const fits = [
    ...(profile.applyMode === 'open_only' ? ['Only show me the jobs. Do not fill or send one unless I ask.'] : []),
    ...(person.role ? [`Role: ${own(person.role)}`] : []),
    ...(person.roleWords.length ? [`Words in the titles I look for: ${own(person.roleWords.join(', '))}`] : []),
    ...(person.places.length ? [`Places: ${own(person.places.join(', '))}`] : []),
    ...(remoteOf(profile) === null ? [] : [remoteOf(profile) ? 'Remote jobs are fine.' : 'No remote jobs: in person or hybrid only.']),
    ...(!person.freelance || person.freelance === 'off' ? [] : [person.freelance === 'only' ? 'Freelance and contract work only.' : 'Freelance and contract work too.']),
    ...(str(prefs.note) ? [own(prefs.note)] : []),
    ...(whereOf(profile) === 'site' ? ['Apply on the job site, not at the employer.'] : whereOf(profile) === 'ask' ? ['Ask me where to apply.'] : []),
    ...words(['place', 'remote', 'exclude_term', 'require_term', 'min_pay', 'employment_type', 'note']),
    ...[...neverLine.failed, ...askLine.failed].map((n) => item(`Do not apply without asking me: ${n}`)),
    ...limits.map(item),
  ];
  const eeo = eeoOf(profile);
  const boxes = [
    ...(auto ? [allow.includes('terms') ? TICK_TERMS : SHOW_TERMS] : []),
    ...rules.filter((r) => r.effect === 'ai_use').map((r) => item(`${r.value === 'never' ? 'Never tick' : 'Tick'} a box that says I did not use AI. ${r.words || ''}`)),
    ...(str(eeo) ? [`Demographic questions, in my words:\n\n${own(eeo)}`] : []),
  ];
  const sections = [
    ['My goal and pace', goal.join('\n\n')], ['What fits me', fits.join('\n')], ['Answers I give', answers.lines.join('\n')], ['Boxes I tick', boxes.join('\n\n')],
    ['How I write', writingOf()], ['Mistakes and lessons', lessons.map((l) => item(l.text)).join('\n')],
  ].filter(([, text]) => text);
  const template = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'how-i-apply.md'), 'utf8');
  let head = template.slice(0, template.indexOf('## '));
  for (const [name, value] of Object.entries(block)) head = head.replace(new RegExp(`^${name}:.*$`, 'm'), () => `${name}: ${value}`.trimEnd() + (['Send', 'Most', 'Paid'].includes(name) ? `   (${ALLOWED[name]})` : ''));
  const text = `${head}${sections.map(([title, body]) => `## ${title}\n\n${body}\n`).join('\n')}`;
  if (!parseBlock(text).ok) throw new Error('the new document does not read back, so nothing was moved');
  return { text, send, why, limits, noLimit: on.length && !limit ? on : null, excluded: never, person: person.role ? person : null };
}

// What the earlier setup paid today still counts. A search with no cost on record counts its full price.
function bringSpend(state, old) {
  const today = (x) => Date.parse(x.at) >= periodStart(Date.now(), 'day');
  const searches = list(obj(old.search).history).filter((h) => h.paid && today(h)).map((h) => ({ at: h.at, usd: graph().paidSearches[obj(h.input).tool] || 0, what: `before: ${obj(h.input).tool}` }));
  const others = list(old.paidCalls).filter(today).map((c) => ({ at: c.at, usd: (c.cents || 0) / 100, what: `before: ${c.need}` }));
  for (const s of [...searches, ...others]) state.spend.push({ id: newId(), ...s, settled: true });
}

function moveResume(state, profile) {
  if (state.resume) return false;
  const text = str(profile.resumeText) || str(readOr(oldFile('resume.txt')));
  const file = str(profile.resumeUploadPath || profile.resumePath);
  if (text) writeAtomic(resumeText(), text);
  if (!file) return false;
  if (!/\.(pdf|docx?|odt|rtf|txt)$/i.test(file) || !mtime(file)) return true;
  const to = resumeFile({ name: path.basename(file) });
  fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
  fs.copyFileSync(file, to);
  state.resume = { name: path.basename(to), sha: shaFile(to) };
  return false;
}

// What the person is told once about how their words count now.
const CHANGE = [
  'Your own words now decide what I do with each job: apply on my own, get it ready for your review, only show it to you, or skip it. Say it as you would to a person, such as "apply in Toronto, prepare San Francisco for my review, just show me New York". Before I apply on my own to a job I saved earlier, I read it again with your words.',
  'If I send automatically for you, I now do it while we talk too, not only when you are away. Say "pause" to stop, or "show me every one first" to go back to a yes for each.',
  'If I only find jobs for you, I now list each one with its link and my reason. I write no answers and open no page for a job unless you pick it.',
];
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
function noteOf({ doc, kept, jobs, sent, unknown, held, bad, noResume, old }) {
  const { corrupt } = oldRecords();
  const extra = [['lead', list(old.leads).length], ['contact', Object.values(obj(old.contacts)).flat().length], ['event', Object.keys(obj(obj(old.events).items)).length], ['scheduled search', old.watcherEver ? 1 : 0]].filter(([, n]) => n);
  return [
    `I moved your earlier setup into this version of EverVerb: ${count(jobs, 'job')}, ${sent} sent and ${unknown} that may have been sent. None of those goes out again. Old forms, drafts and approvals did not come over.`,
    kept ? `You already had a document, so I did not change it.${doc.excluded.length ? ` Before, you excluded ${andList([...new Set(doc.excluded.map((e) => e.name))])}: add them under "Never" if you still mean it.` : ''}` : `Your settings are now in ${documentFile()}. Sending is "${doc.send}"${doc.why.length && doc.send !== 'paused' ? ` because ${andList(doc.why)}` : ''}.`,
    ...((old.notesSeen || 0) < 12 ? CHANGE : []),
    doc.limits.length ? `Your earlier limits stand under "What fits me" in your words. Nothing goes out on its own until they are there: ${doc.limits.map((l) => `"${l}"`).join(' ')}` : '',
    !kept && doc.noLimit ? `Paid work was on for ${andList(doc.noLimit)}, but I found no daily limit, so it is "free only". Name an amount a day to switch it on.` : '',
    held ? `${count(held, 'saved answer')} stayed behind, because I cannot tell that you chose ${held === 1 ? 'it' : 'them'} for every form. A form will ask again.` : '',
    extra.length ? `Not moved: ${andList(extra.map(([w, n]) => (w === 'scheduled search' ? 'your scheduled search' : count(n, w))))}.` : '',
    noResume ? 'I could not find your resume file. Give it to me again before a form needs it.' : '',
    bad.length ? `I could not read ${andList(bad)} from the earlier setup, so that part is missing.` : '',
    corrupt ? `I could not read ${count(corrupt, 'record')} of a form from the earlier setup, so check by hand before you apply there again.` : '',
  ].filter(Boolean).join(' ');
}

export function moveOlder() {
  if (![oldFile('state.json'), oldFile('profile.json')].some(mtime)) return null;
  const from = mtime(oldFile('state.json'));
  const size = from === null ? null : fs.statSync(oldFile('state.json')).size;
  const mine = loadState();
  if (mine.moved && (from === null || (mine.moved.from === from && mine.moved.size === size))) return null;
  const bad = [];
  const old = readOld('state.json', bad);
  if (mine.moved) { // a session of the earlier version still ran: only what went out since comes over
    if (bad.length) return null;
    return updateState((state) => { Object.assign(state.moved, { from, size }); return { brought: bringSends(state, oldSends(old)) }; });
  }
  const profile = readOld('profile.json', bad);
  const overlay = readOld('rules.json', bad);
  const prefs = readOld('prefs.json', bad);
  const rules = list(overlay.rules).filter(Boolean);
  const lessons = list(overlay.lessons).filter((l) => l && Date.parse(l.expires) > Date.now());
  const answers = answersOf(old, profile, list(readOld('answers.json', bad).entries).filter(Boolean));
  const doc = documentOf({ state: old, profile, prefs, rules, lessons, answers, bad });
  // The first write makes the check value, so that a stop in the middle leaves a record that reads.
  updateState((state) => { state.moving = true; });
  return updateState((state) => {
    if (state.moved) return null;
    const have = readOr(documentFile());
    const kept = have !== null && have !== doc.text;
    if (have === null) writeAtomic(documentFile(), doc.text);
    const noResume = moveResume(state, profile);
    if (doc.limits.length) state.openLimits = doc.limits;
    // A score comes over only when the new document says what the old setup wanted, and no limit was added to it by this move.
    let wants = null;
    if (!kept && doc.person && !bad.includes('profile.json') && !bad.includes('prefs.json')) {
      state.person ||= { ...doc.person, fits: personKey() };
      if (!doc.limits.length) wants = wantsNow(state, parseBlock(doc.text));
    }
    const counts = verdictTest(profile, prefs);
    let jobs = 0;
    for (const [key, o] of Object.entries(obj(old.jobs))) {
      if (!o || typeof o !== 'object') continue;
      const moved = moveJob(o, key, { state: old, profile, counts, wants });
      // A document of their own does not hold the old exclusions, so the jobs that came with them are left.
      if (kept && doc.excluded.some((e) => companyMatch(e, moved) === 'same')) moved.left ||= { why: 'you excluded this company before', at: new Date().toISOString() };
      jobs++;
      const there = Object.hasOwn(state.jobs, key) ? state.jobs[key] : null;
      if (!there) state.jobs[key] = moved;
      else for (const f of ['left', 'stop', 'holdWarnings']) if (moved[f]) there[f] ||= moved[f]; // found again before the move: the holds still apply
    }
    const coming = oldSends(old);
    bringSends(state, coming);
    bringSpend(state, old);
    const at = new Date().toISOString();
    const note = { id: newId(), at, text: noteOf({ doc, kept, jobs, sent: coming.filter((s) => s.outcome === 'sent').length, unknown: coming.filter((s) => s.outcome === 'unknown').length, held: answers.held, bad, noResume, old }) };
    (state.notes ||= []).push(note);
    state.moved = { at, from, size };
    delete state.moving;
    return { note };
  });
}

// An old copy of the skill that is still installed: a look for its files, no command run.
export function oldCopy() {
  const config = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const project = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const folders = [path.join(os.homedir(), '.agents'), config, path.join(project, '.agents'), path.join(project, '.claude')].map((d) => path.join(d, 'skills', 'job-search'));
  const found = [...new Set(folders)].filter((d) => fs.existsSync(path.join(d, 'scripts', 'lib', 'move.mjs')));
  return found.length ? found : null;
}
