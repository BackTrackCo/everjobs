import { notifyLine, plainReason, plannedJobs, stillLeft, waitingSetRaw } from './work.mjs';
import { dmLink, emailConsentCurrent, handleIn, mailto, due as pendingEmails, emailState } from './email.mjs';
import { graph } from './graph.mjs';
import { confirmedEvents, unseenEvents } from './events.mjs';
import { REFERRAL_LIST_LINE, mayBeRecordOf, referralHold, referralListWaiting, referralNote } from './referral.mjs';
import { watcherStatus } from './lease.mjs';
import { byMarkThenScore, companyTitleKey, passedCheck } from './store.mjs';
import { WRITING_HOLDS, applyPathOf, parkReasons, parkedNow, referralHeld, unattendedNeedsYes } from './apply.mjs';
import { importMatcher } from './dedupe.mjs';
import { jobLine } from './joblines.mjs';
import { modeOf } from './modes.mjs';
import { siteName } from './questions.mjs';
import { liveRules } from './overlay.mjs';
import { checkBacklog } from './searchstate.mjs';
import { fmt, searchCostCents } from './prices.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';

// The score a list line shows: a possible job says so, because the line above it is a fit job with the same kind of number.
const scoreOf = (j) => (j.mark === 'possible' ? `${j.fit ?? '?'} possible` : j.fit ?? '?');

export const REASONS = {
  no_apply_link: 'no apply link in the posting',
  no_board: 'no board of the employer was found',
  no_match: 'the employer board has no matching job',
  unconfirmed_board: 'only a board that may not be the employer\'s was found',
  multiple_matches: 'more than one job on the board matches',
  no_careers_page: 'no careers page on the employer\'s own site lists the job',
  sign_in_wall: 'the careers page needs a sign-in',
  yc_platform_only: 'a Y Combinator job with no employer posting found; apply at its Y Combinator link',
};

// An intro is a draft. An email to an address the poster published goes through the Gmail connector after the person's yes
// (J email); any other email shows a mailto link; an X DM is sent by the person: code gives the profile link and the text.
function introNote(intro, handle, email, published) {
  const text = intro.text.replace(/\n/g, ' ');
  if (handle) {
    const d = dmLink(handle, text);
    return `Intro to copy (x). Open ${d.profile}, press Message, paste, and send it yourself: ${text}`;
  }
  if (email) return `Intro (email${intro.subject ? `, subject: ${intro.subject}` : ''}) ${published ? 'to an address the poster published: it goes from your Gmail only with your yes' : 'you send yourself'}: ${text} ${mailto({ to: email, subject: intro.subject || '', text: intro.text })}`;
  return `Intro to copy (${intro.channel}${intro.subject ? `, subject: ${intro.subject}` : ''}), you send it yourself: ${text}`;
}

// A rule's value in words. The object form of period_max reads "100 now, then 10 each round".
export function ruleText(r) {
  const v = r.value;
  if (v === null || v === undefined) return r.effect;
  if (r.effect === 'period_max' && typeof v === 'object') {
    const each = v.perRound !== undefined ? v.perRound : v.perDay;
    const day = each === 'none' || each === undefined || each === null ? 'no limit for each round' : `${each} each round`;
    return `${r.effect}: ${Number.isInteger(v.catchUp) ? `${v.catchUp} now, then ${day}` : day}`;
  }
  return `${r.effect} ${typeof v === 'object' ? JSON.stringify(v) : v}`;
}
// What the wake log counts: items handled, in words ("13 new jobs"), apart from the number of wakes.
const REASON_WORDS = { new_job: 'new job', employer_page: 'employer page', search_due: 'search', post_review: 'post review', review_due: 'review', layoff_due: 'layoff search', prepare_due: 'prepare', apply_ready: 'application', contacts_requested: 'contacts request',  need_due: 'search need', email_due: 'email batch' };
export const itemWords = (reason, n) => { const w = REASON_WORDS[reason] || reason.replace(/_due$/, '').replace(/_/g, ' '); return `${n} ${w}${n > 1 ? (/(s|ch|sh|x)$/.test(w) ? 'es' : 's') : ''}`; };

// ---- the first-run pick and the messages after it ----------------------------------------------------------------------------------
// The pick message, and nothing else: the numbered jobs (company, title, place, pay; no scores), how many more are saved, and the
// question. `list` is the frozen list (`pick.shown`), so a job that closed since keeps its number and says so.
export function pickMessage(state, list) {
  const applied = importMatcher(state);
  const shown = new Set(list.map((j) => j.key));
  const listed = new Set(list.map(companyTitleKey));
  const rest = Object.values(state.jobs).filter((j) => j.status === 'reviewed' && passedCheck(j) && !j.left && !applied(j) && !shown.has(j.key) && !listed.has(companyTitleKey(j)));
  const fits = new Set(rest.filter((j) => j.mark === 'fit').map(companyTitleKey)).size;
  const maybe = new Set(rest.filter((j) => j.mark === 'possible').map(companyTitleKey)).size;
  const L = [list.length === 1 ? 'Done. Here is the job I like most for you:' : `Done. Here are the ${list.length} jobs I like most for you:`];
  list.forEach((j, i) => L.push(`${i + 1}. ${jobLine(j)}${j.status === 'closed' ? ' (closed now)' : ''}`));
  const saved = [fits ? `${fits} more strong fit${fits === 1 ? '' : 's'}` : '', maybe ? `${maybe} possible one${maybe === 1 ? '' : 's'}` : ''].filter(Boolean);
  if (saved.length) L.push('', `${saved.join(' and ')} ${fits + maybe === 1 ? 'is' : 'are'} saved. Ask to see them anytime.`);
  L.push('', list.length === 1 ? 'Should I go after it? Say "yes", or "no".' : 'Which ones should I go after? Say "all", or name them.');
  return L.join('\n');
}
// Nothing passed the check: say so and suggest one change. What most of the skipped jobs were, and the change, are the agent's to fill
// from the reasons the check gave (most common first, under the line). While jobs still wait for the check, it says that instead.
export function nothingFits(state) {
  const waiting = Object.values(checkBacklog(state)).reduce((a, b) => a + b, 0);
  if (waiting) return `${waiting} job${waiting === 1 ? '' : 's'} still wait${waiting === 1 ? 's' : ''} for the check, so there is nothing to pick from yet.`;
  const counts = {};
  for (const j of Object.values(state.jobs)) if (j.status === 'skipped' && j.skipReason) counts[j.skipReason] = (counts[j.skipReason] || 0) + 1;
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return [
    'I found no good fits yet. Most of what I saw was <what most of the skipped jobs were>. Want me to <one change that would find more>?',
    ...(top.length ? ['', `Why the check skipped jobs, most common first: ${top.map(([r, n]) => `${r} (${n})`).join('; ')}.`] : []),
  ].join('\n');
}
// What happens next to a kept job, in a few words, for the line under "I'm getting these ready".
export function keptState(j, profile = {}) {
  if (profile.applyMode === 'open_only') return j.employerPosting ? 'opening its page for you' : "finding the company's own page";
  const path = applyPathOf(j, profile);
  if (path === 'site') return `getting your answers for ${siteName(j)}`;
  if (path === 'ask') return "I'll ask you where to apply";
  return j.employerPosting && ['exact', 'confirmed'].includes(j.employerPosting.confidence) ? 'reading the form' : "finding the company's own page";
}
// Companies in words: "Acme", "Acme and Beta", "Acme, Beta and Gamma".
const names = (xs) => { const c = [...new Set(xs.map((j) => j.company))]; return c.length < 2 ? c.join('') : `${c.slice(0, -1).join(', ')} and ${c[c.length - 1]}`; };
// The reply to the pick: one line per kept job with its state, any job that could not be kept, and what happens next in this mode.
// In an auto mode a kept job the unattended gate never takes (a possible job, a score under the bar, a warning) is named: it waits
// for the person's yes, so the line promises a send only for the others. When every job the person named has closed, the pick stays
// open (`open`) and the reply asks for the others.
export function keptSay(kept, gone, profile = {}, { testForm = false, open = false } = {}) {
  const goneLines = gone.map((j) => `${j.company} has ${j.why === 'closed' ? 'closed' : 'been taken off the list'}${kept.length ? ', so I skipped it' : ''}.`);
  if (!kept.length) return gone.length ? [...goneLines, ...(open ? ['Want any of the others?'] : [])].join(' ') : "Got it. I won't go after any of these. I'll keep looking and show you new ones.";
  const waits = String(profile.applyMode || '').startsWith('auto') ? kept.filter((j) => unattendedNeedsYes(j, profile)) : [];
  return [
    kept.length === 1 ? "On it. I'm getting this one ready:" : `On it. I'm getting these ${kept.length} ready:`,
    ...kept.map((j) => `${j.company}: ${keptState(j, profile)}`),
    ...goneLines,
    modeOf(profile.applyMode).kept({ testForm, waits: names(waits), all: waits.length === kept.length }),
  ].join('\n');
}
// The line after the card is answered: the jobs being filled in now, the ones that wait for a referral, and the ones that wait for an
// answer the person left for later.
export function afterCardSay(profile, overlay, jobs, waitingFacts = new Set()) {
  const refWait = jobs.filter((j) => referralHold(profile, j) && referralHeld(j, profile, overlay, { submitNow: true }));
  const factWait = jobs.filter((j) => !refWait.includes(j) && waitingFacts.has(j.key));
  const going = jobs.filter((j) => !refWait.includes(j) && !factWait.includes(j));
  const open = profile.applyMode === 'open_only';
  const L = ['Thanks.'];
  if (going.length) L.push(open ? `I'll open ${names(going)} for you when ${going.length === 1 ? 'it is' : 'they are'} ready.` : `${names(going)} ${going.length === 1 ? 'is' : 'are'} being filled in now.`);
  if (refWait.length) {
    const who = [...new Set(refWait.map((j) => (mayBeRecordOf(profile, j.company) || {}).referrer).filter(Boolean))];
    L.push(`${names(refWait)} wait${refWait.length === 1 ? 's' : ''} for your referral: tell me when ${who.length === 1 ? `${who[0].split(/\s+/)[0]} has` : 'you have been'} referred${who.length === 1 ? ' you' : ''}, or say "send it without".`);
  }
  if (factWait.length) L.push(`${names(factWait)} wait${factWait.length === 1 ? 's' : ''} for an answer you left for later. Tell me anytime.`);
  return L.join(' ');
}
export const ALL_LINE = 'That is the short report. `J report --all`, or ask for the full report, shows everything else.';
const placeOf = (j) => [j.city, j.region].filter(Boolean).join(', ') || (j.remote ? 'remote' : '');
const PERSON_HELD = ['chrome_disconnected', 'no_chrome_tools', 'stopped'];

// The short report (the default): one count line, the jobs the skill plans to apply to, and only the questions and approvals
// that need the person now. Everything else is behind `J report --all`.
// A job a sweep closed is no longer waiting on the person. A yes is needed only when the mode asks for one: in fill-only and the auto
// modes none is, and in "Find the jobs" (open_only) nothing is submitted.
const live = (j) => !graph().terminal.includes(j.status);
// A job that waits for the person's referral needs no yes yet (referralHeld): it is listed as waiting for the referral.
export const yesNeeded = (state, profile, j, overlay) => !state.approvals[j.key] && !j.fillOnly && !['fill_only', 'open_only'].includes((profile || {}).applyMode) && (!String((profile || {}).applyMode || '').startsWith('auto') || unattendedNeedsYes(j, profile || {})) && !referralHeld(j, profile || {}, overlay);
// A filled form waits for the person's submit. "Submit it now" is the skill's submit, so a pending referral takes that offer away.
const filledLine = (j, profile, overlay) => `- ${j.title}, ${j.company}: the form is filled in an open tab. Press submit in Chrome and tell me${referralHeld(j, profile, overlay, { submitNow: true }) ? '.' : ', or say "Submit it now" and I submit it.'}${referralNote(profile, j) ? ` (${referralNote(profile, j)})` : ''}`;
const mailLine = (state, profile, overlay, n) => (emailConsentCurrent(state, profile || {}, overlay)
  ? `${n} intro email draft${n > 1 ? 's' : ''} will be sent to the addresses the posters published (you gave consent for that).`
  : `${n} intro email draft${n > 1 ? 's' : ''} wait${n > 1 ? '' : 's'} for your yes (addresses the posters published; none goes without it).`);
const loopLine = (state, profile, now) => {
  const ws = watcherStatus(state, now);
  if (ws.running) return 'Loop: running in the background (J watch).';
  if (!(state.start && state.start.modeAt) && !(profile && profile.applyMode)) return 'Loop: not running yet (setup is not complete; run J ask plan and J start record).';
  return 'Loop: not running (no background watcher active; start J watch in Claude Code, or run manual rounds / set up a schedule).';
};

// Under a sheet that waits for a yes: its new written answers, and each box the same yes ticks (an attestation, "the information is
// true", or terms the person agreed to), so a yes for many sheets at once never covers one the person did not see.
const yesLines = (j) => ((j.sheet && j.sheet.fields) || []).flatMap((f) => (f.tag === 'new_writing' ? [`  - new answer, "${f.label}": ${String(f.value).replace(/\n/g, ' ')}`] : f.tag === 'ack' ? [`  - ${f.src === 'legal' ? 'terms' : 'attestation'}, "${f.label}": ${f.value === 'checked' ? 'ticked' : f.value}`] : []));
// The freelance question waits once a post review reported an offer; the report shows it, so the push does not repeat it.
const FREELANCE_LINE = 'One question waits for your answer: whether to look for freelance and contract work too.';
const freelanceWaits = (state, profile) => Boolean(state.freelanceOfferAt) && (profile || {}).freelance === undefined;
function renderShort(state, overlay, { since, now, profile, moneyText = [] }) {
  const jobs = Object.values(state.jobs);
  const L = [`# Job Search report, ${new Date(now).toISOString().slice(0, 10)}`, ''];
  if (profile.search && profile.search.role) {
    const sr = profile.search;
    const fl = profile.freelance === 'only' ? ' (freelance and contract only)' : profile.freelance === 'also' ? ' (including freelance and contract work)' : '';
    L.push(`Searched for ${sr.role}${sr.place ? ` in ${sr.place}${sr.remote ? ' and remote' : ''}` : sr.remote ? ', remote' : ''}${fl}.`, '');
  }
  const fresh = jobs.filter((j) => j.status === 'new' || j.status === 'reviewed').filter((j) => !since || Date.parse(j.firstSeen) >= Date.parse(since));
  const planned = plannedJobs(state, profile, overlay, now);
  const done = jobs.filter((j) => ['submitted', 'confirmed', 'interview', 'offer'].includes(j.status));
  // A job the person applies to themselves: none that went out already or that they applied to before (an import), so one job never shows
  // both here and among the submitted ones.
  const applied = importMatcher(state);
  const mine = jobs.filter((j) => !j.employerPosting && j.unresolved && live(j) && !['skipped', 'submitted', 'confirmed', 'interview', 'offer'].includes(j.status) && !applied(j));
  const best = [...new Set(mine.filter((j) => typeof j.fit === 'number').sort(byMarkThenScore).map((j) => j.company))].slice(0, 3);
  const leads = (state.leads || []).filter((l) => l.status === 'new' && !l.joinedJob).length;
  L.push(`${fresh.length} new job${fresh.length === 1 ? '' : 's'}; ${planned.length} planned to apply to${done.length ? `, ${done.length} submitted` : ''}; ${mine.length} for you to apply to yourself${best.length ? ` (best you can apply to yourself: ${best.join(', ')})` : ''}${leads ? `; ${leads} ${leads === 1 ? 'person' : 'people'} hiring` : ''}.`);
  { // the jobs that wait for the check, and the paid searches of this period with their cost, from the real searches
    const b = checkBacklog(state);
    const waiting = Object.values(b).reduce((n, x) => n + x, 0) - b.noNumberSlice;
    if (waiting || b.noNumberSlice) L.push(`${waiting} job${waiting === 1 ? '' : 's'} wait${waiting === 1 ? 's' : ''} for the check (${b.atLeast80} with a finder's number of 80 or more)${b.noNumberSlice ? `; ${b.noNumberSlice} more from the searches had no number and are read last` : ''}.`);
    const since = periodStart(now, frequencyOf(profile || {}));
    const paid = ((state.search || {}).history || []).filter((h) => h.paid && Date.parse(h.at) >= since);
    if (paid.length) L.push(`${paid.length} paid search${paid.length === 1 ? '' : 'es'} in this period, about ${fmt(searchCostCents(paid))}.`);
  }
  const stateOf = (j) => (j.status === 'apply_ready' ? (referralHeld(j, profile || {}, overlay) ? 'waiting for your referral' : state.approvals[j.key] ? 'approved, applying next' : yesNeeded(state, profile, j, overlay) ? 'waiting for your yes' : ['fill_only', 'open_only'].includes(profile.applyMode) || j.fillOnly ? 'to be filled, not submitted' : 'applying next') : j.status === 'prepared' ? (j.awaitingApproval ? 'prepared, needs your answers' : 'prepared') : j.status === 'reviewed' ? 'waiting its turn' : 'being prepared');
  if (planned.length || done.length) {
    L.push('', `## Planned to apply to (${planned.length + done.length})`);
    for (const j of planned) L.push(`- ${scoreOf(j)} | ${j.title}, ${j.company}${placeOf(j) ? `, ${placeOf(j)}` : ''}${j.salary ? ` | pay: ${j.salary}` : ''}${(j.warnings || []).length ? ` | warnings: ${j.warnings.join('; ')}` : ''} | ${stateOf(j)}`);
    for (const j of done) L.push(`- ${scoreOf(j)} | ${j.title}, ${j.company} | ${j.status}`);
  }
  const readyYes = jobs.filter((j) => ((j.status === 'apply_ready' && j.sheet) || (j.status === 'prepared' && j.awaitingApproval)) && j.employerPosting && live(j) && yesNeeded(state, profile, j, overlay)).sort(byMarkThenScore);
  if (readyYes.length) {
    L.push('', `## Need your yes (${readyYes.length})`);
    for (const j of readyYes) {
      L.push(`- ${j.company}, ${j.title}${j.mark === 'possible' && j.fitLine ? ` (possible: ${j.fitLine})` : ''}${j.awaitingApproval ? `: also needs ${(j.missingFacts || []).map((f) => f.replace(/_/g, ' ')).join(', ')}` : ''}`);
      L.push(...yesLines(j));
    }
  }
  const filled = jobs.filter((j) => j.fillReady && live(j));
  if (filled.length) { L.push('', `## Filled, waiting for your submit (${filled.length})`); for (const j of filled) L.push(filledLine(j, profile || {}, overlay)); }
  // A stored stop counts only with the reasons that still hold (parkReasons), as on the board.
  const stuck = jobs.filter((j) => parkedNow(j, profile, overlay) && live(j));
  if (stuck.length) {
    L.push('', '## Waiting on you');
    for (const j of stuck) {
      const why = parkReasons(j, profile, overlay);
      L.push(`- ${j.company}, ${j.title}: ${why.join(', ')}`);
      if (why.some((r) => WRITING_HOLDS.includes(r))) {
        for (const f of ((j.sheet && j.sheet.fields) || []).filter((x) => x.tag === 'new_writing')) L.push(`  - draft for "${f.label}": ${String(f.value).replace(/\n/g, ' ')}`);
      }
    }
  }
  if (referralListWaiting(state, profile)) L.push('', REFERRAL_LIST_LINE);
  if (freelanceWaits(state, profile)) L.push('', FREELANCE_LINE);
  const held = state.held.filter((h) => PERSON_HELD.includes(h.reason));
  if (held.length) { L.push('', '## Needs you'); for (const h of held) L.push(`- ${h.reason.replace(/_/g, ' ')}${h.detail ? `: ${h.detail}` : ''}`); }
  const mail = pendingEmails(state);
  if (mail.length) L.push('', mailLine(state, profile, overlay, mail.length));
  const warm = Object.values(state.alsoWorked || {}).filter((x) => x.hints && x.hints.length);
  if (warm.length) {
    L.push('', '## Also worked at (people you could ask; the skill never contacts them, and none counts as a referral unless you say so)');
    for (const x of warm) for (const h of x.hints) L.push(`- ${x.company}: ${h.name}, ${h.title || 'no title'}: also worked at ${h.pastCompany} (${h.basis}). ${h.url}`);
  }
  { const evs = confirmedEvents(state).sort((a, b) => String(a.event.start).localeCompare(String(b.event.start)));
    if (evs.length) {
      L.push('', `## Events by your target companies (${evs.length})`);
      for (const x of evs) L.push(`- ${String(x.event.start || '').slice(0, 10)} | ${x.event.online ? 'online' : x.event.place || 'place not stated'} | ${x.matches[0].company} |${x.event.kind ? ` ${x.event.kind} |` : ''} ${x.event.url}`);
    } }
  for (const u of state.uploadLines || []) L.push('', `Upload: ${u}.`);
  const consent = (state.consentLog || []).filter((c) => !c.acked);
  if (consent.length) { L.push('', '## Consent changes (check that each one was yours)'); for (const c of consent) L.push(`- ${c.at.slice(0, 16).replace('T', ' ')}: ${c.what}.`); }
  if (moneyText.length) L.push('', ...moneyText);
  L.push('', loopLine(state, profile, now));
  L.push('', ALL_LINE);
  return L.join('\n');
}

// The jobs that wait for the person's yes: the approval card lists them (`J ask approve`), and the daily message counts them.
export const readyForYes = (state, profile = {}, overlay = { rules: [] }) => Object.values(state.jobs).filter((j) => ((j.status === 'apply_ready' && j.sheet) || (j.status === 'prepared' && j.awaitingApproval && j.sheet)) && j.employerPosting && yesNeeded(state, profile, j, overlay)).sort(byMarkThenScore);

// "A and B", "A, B and C". Two jobs at one company are named by company and title.
const andList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const jobNames = (list) => andList(list.map((j) => (list.filter((x) => x.company === j.company).length > 1 ? `${j.company} (${j.title})` : j.company)));
const SENT_STATUSES = ['submitted', 'confirmed', 'interview', 'offer'];
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
// "yesterday", "earlier today", or the date for a longer time ("Dec 9").
function sinceWords(since, now) {
  const days = Math.round((dayStart(now) - dayStart(since)) / 86400000);
  return days <= 0 ? 'earlier today' : days === 1 ? 'yesterday' : new Date(since).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
function newJobsLine(fresh, started) {
  const head = `${fresh.length} new job${fresh.length === 1 ? '' : 's'}.`;
  if (!started.length) return head;
  const k = started.length;
  const which = k === fresh.length ? (k === 1 ? 'it' : k === 2 ? 'both' : `all ${k}`) : `the best ${k === 1 ? 'one' : k}`;
  return `${head} I started on ${which}, ${jobNames(started)}. Say if you don't want ${k === 1 ? 'it' : 'one'}.`;
}

// The message after a later daily check (every `J report` after the first): only what is new since the last message (`since`), so
// there is one message on each day with news. What was sent, what waits for the person (a referral, a stop, a filled form), the new
// jobs and the ones started on, new people hiring, new events, consent changes, then how many wait for a yes: the approval card
// follows it in an attended turn (`card`). Returns the text, or null on a day with nothing new: no message.
export function renderDaily(state, overlay, { since, now = Date.now(), profile = {}, card = true }) {
  const from = Date.parse(since);
  const after = (t) => Boolean(t) && Date.parse(t) >= from;
  const jobs = Object.values(state.jobs);
  const waiting = (kind) => Object.keys(waitingSetRaw(state)).filter((k) => k.startsWith(`${kind}:`)).map((k) => state.jobs[k.slice(kind.length + 1)]).filter(Boolean);
  const sent = (state.applications || []).filter((a) => after(a.at)).map((a) => state.jobs[a.key]).filter(Boolean);
  const referral = jobs.filter((j) => j.status === 'apply_ready' && referralHeld(j, profile, overlay)); // shown while it waits; new when it became ready since
  const stuck = waiting('park').filter((j) => after(j.parked.at) && parkedNow(j, profile, overlay));
  const filled = waiting('fill').filter((j) => after(j.fillReady.at));
  // a job checked before `checkedAt` was kept is new by when it was found
  const fresh = jobs.filter((j) => passedCheck(j) && after(j.checkedAt || j.firstSeen)).sort(byMarkThenScore);
  const planned = new Set(plannedJobs(state, profile, overlay, now).map((j) => j.key));
  const started = fresh.filter((j) => planned.has(j.key) || SENT_STATUSES.includes(j.status));
  const leads = (state.leads || []).filter((l) => l.status === 'new' && !l.joinedJob && after(l.foundAt));
  const ready = readyForYes(state, profile, overlay);
  const consent = (state.consentLog || []).filter((c) => after(c.at));
  const events = unseenEvents(state).sort((a, b) => String(a.event.start).localeCompare(String(b.event.start)));
  if (!sent.length && !referral.some((j) => after(j.statusAt)) && !stuck.length && !filled.length && !fresh.length && !leads.length && !ready.some((j) => after(j.statusAt)) && !consent.length && !events.length) return null;
  const L = [`${new Date(now).getHours() < 12 ? 'Morning. ' : ''}Since ${sinceWords(from, now)}:`];
  if (sent.length) L.push(`Sent: ${jobNames(sent)}`);
  if (referral.length) L.push(`Waiting on your referral: ${jobNames(referral)}`);
  for (const j of stuck) L.push(`Waiting on you: ${j.company}, ${[...new Set(parkReasons(j, profile, overlay).map(plainReason))].join(', ')}`);
  for (const j of filled) L.push(filledLine(j, profile, overlay).slice(2)); // what to do: press submit, or "Submit it now"
  if (fresh.length) L.push(newJobsLine(fresh, started));
  if (leads.length) L.push(leadsLine(leads));
  for (const x of events) L.push(`New event by ${x.matches[0].company}: ${String(x.event.start || '').slice(0, 10)}, ${x.event.online ? 'online' : x.event.place || 'place not stated'}: ${x.event.url}`);
  for (const c of consent) L.push(`Consent change, check that it was yours: ${c.what} (${c.at.slice(0, 16).replace('T', ' ')}).`);
  if (ready.length) {
    const both = ready.length === 2 && ready.every((j) => started.some((x) => x.key === j.key));
    L.push(`${ready.length === 1 ? `${ready[0].company} is` : both ? 'Both are' : `${ready.length} jobs are`} ready for your yes${card ? ':' : '.'}`);
  }
  return L.join('\n');
}
// New people hiring, in one line: how many, the first two by name (company, role), and where the rest are.
function leadsLine(leads) {
  const n = leads.length;
  const who = leads.slice(0, 2).map((l) => { const at = [l.employer, l.role].filter(Boolean).join(', '); return `${l.author || l.handle || l.email}${at ? ` (${at})` : ''}`; });
  return `${n} ${n === 1 ? 'person' : 'people'} hiring: ${andList([...who, ...(n > 2 ? [`${n - 2} more`] : [])])}. Ask for the full report to see ${n === 1 ? 'the post' : 'all of them'}.`;
}

// The first application on a host shows once in the full report, so a maintainer can look at a new site's terms. Never a check
// that blocks anything: the default is to apply.
export function firstApplicationHosts(state) {
  const seen = new Set(state.hostsReported || []);
  const out = [];
  for (const a of state.applications || []) {
    const j = state.jobs[a.key];
    let host = null;
    try { host = j && j.employerPosting ? new URL(j.employerPosting.url).hostname.toLowerCase() : null; } catch {}
    if (host && !seen.has(host) && !out.some((o) => o.host === host)) out.push({ host, title: j.title, company: j.company });
  }
  return out;
}

// The report is rendered from state and the overlay, never written by the model.
export function renderReport(state, overlay, { since = null, now = Date.now(), profile = null, short = false, moneyLines: moneyText = [] } = {}) {
  if (short) return renderShort(state, overlay, { since, now, profile: profile || {}, moneyText });
  const jobs = Object.values(state.jobs);
  const fresh = jobs.filter((j) => j.status === 'new' || j.status === 'reviewed').filter((j) => !since || Date.parse(j.firstSeen) >= Date.parse(since));
  fresh.sort(byMarkThenScore);
  const L = [];
  L.push(`# Job Search report, ${new Date(now).toISOString().slice(0, 10)}`);
  L.push('');
  // What was searched, and where it came from, so a wrong reading of the resume is seen at once.
  if (profile && profile.search && profile.search.role) {
    const sr = profile.search;
    const src = (k) => (sr.sources && sr.sources[k]) || 'person';
    const words = (sr.roleWords || []).length ? ` (${sr.roleWords.join(', ')})` : '';
    const place = sr.place ? ` in ${sr.place}${sr.remote ? ' and remote' : ''}` : sr.remote ? ', remote' : '';
    const fl = profile.freelance === 'only' ? ' (freelance and contract only)' : profile.freelance === 'also' ? ' (including freelance and contract work)' : '';
    L.push(`Searched for ${sr.role}${words}${place}${fl}, from ${src('role') === 'resume' ? 'your resume' : 'what you told me'}; tell me to change it.`, '');
  }
  L.push(`## New jobs (${fresh.length})`);
  for (const j of fresh.slice(0, 20)) L.push(`- ${scoreOf(j)} | ${j.title}, ${j.company}, ${[j.city, j.region].filter(Boolean).join(', ') || (j.remote ? 'remote' : '')}${j.salary ? ` | pay: ${j.salary}` : ''}${j.fitLine ? ` | ${j.fitLine}` : ''}${(j.warnings || []).length ? ` | warnings: ${j.warnings.join('; ')}` : ''} | ${j.url}`);
  if (fresh.length > 20) L.push(`- and ${fresh.length - 20} more`);
  const okEp = (j) => j.employerPosting && ['exact', 'confirmed'].includes(j.employerPosting.confidence);
  const ready = jobs.filter((j) => ['reviewed', 'shortlisted', 'prepared', 'apply_ready'].includes(j.status) && okEp(j));
  const waiting = jobs.filter((j) => j.status === 'new' && !j.unresolved);
  L.push('', `${ready.length} reviewed job${ready.length === 1 ? ' has' : 's have'} an employer posting ready to apply on (${[...new Set(ready.map((j) => j.board).filter(Boolean))].join(', ') || 'no board yet'}); ${waiting.length} new job${waiting.length === 1 ? ' still waits' : 's still wait'} for review.`);
  const dc = (state.lastSweep && state.lastSweep.dropCounts) || {};
  const sweepDrops = (state.lastSweep && state.lastSweep.dropped) || [];
  const ingestDrops = state.lastIngestDrops || [];
  if (Object.keys(dc).length) L.push(`Dropped by code in the last sweep: ${Object.entries(dc).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`).join(', ')}.`);
  const allCodeDrops = [...sweepDrops, ...ingestDrops];
  if (allCodeDrops.length) {
    L.push('', `## Dropped by code (${allCodeDrops.length})`);
    for (const d of allCodeDrops.slice(-40)) {
      const label = [d.title, d.company].filter(Boolean).join(', ') || d.url || '(untitled)';
      L.push(`- ${label}: ${(d.reasons || []).join(', ')}${d.url ? ` | ${d.url}` : ''}`);
    }
  }
  const qy = Object.entries(state.queryYield || {});
  if (qy.length) {
    L.push('', '## Query yield');
    for (const [q, y] of qy) L.push(`- "${q}": ${y.dry || 0} dry sweep${(y.dry || 0) === 1 ? '' : 's'}`);
  }
  const dropped = jobs.filter((j) => j.status === 'skipped' && j.skipReason && (!since || Date.parse(j.statusAt || 0) >= Date.parse(since)));
  if (dropped.length) {
    L.push('', `## Dropped in review (${dropped.length})`);
    for (const j of dropped) L.push(`- ${j.title}, ${j.company}: ${j.skipReason}`);
  }
  const leftAlone = jobs.filter((j) => j.left && stillLeft(state, j, overlay, profile || {}) && !['skipped', 'closed'].includes(j.status));
  if (leftAlone.length) {
    L.push('', `## Left alone (${leftAlone.length}): not due work until there is news about the job, an answer from you, or a rule that affects it`);
    for (const j of leftAlone.slice(-40)) L.push(`- ${j.title}, ${j.company}: ${j.left.reason}`);
  }
  const leftItems = Object.entries(state.leftItems || {});
  if (leftItems.length) L.push('', `Left until the next period or news (${leftItems.length}): ${leftItems.map(([k, v]) => `${k} (${v.reason})`).join(', ')}`);
  const found = jobs.filter((j) => j.employerPosting && j.employerPosting.source !== 'apply_link');
  L.push('', `## Found on the employer's site (${found.length})`);
  for (const j of found) L.push(`- ${j.title}, ${j.company}: ${j.employerPosting.url} (${j.employerPosting.source}, ${j.employerPosting.confidence})`);
  const unresolved = jobs.filter((j) => !j.employerPosting && j.unresolved && !['skipped', 'closed'].includes(j.status));
  const onSite = unresolved.filter((j) => j.otherSystem);
  L.push('', `## Apply on the employer's site (${onSite.length})`);
  for (const j of onSite) L.push(`- ${j.title}, ${j.company}: ${j.otherSystem.url} (${j.otherSystem.system}; that site's terms ban automated use)`);
  const ay = unresolved.filter((j) => !j.otherSystem);
  L.push('', `## Apply yourself (${ay.length})`);
  for (const j of ay.slice(-20)) {
    const links = j.workAtStartupUrl ? [j.workAtStartupUrl] : (j.applyLinks || [j.url]).filter((u) => typeof u === 'string');
    L.push(`- ${j.title}, ${j.company}: ${REASONS[j.unresolved] || j.unresolved}. ${links.join(' | ')}`);
  }
  const firstHosts = firstApplicationHosts(state);
  if (firstHosts.length) {
    L.push('', `## First application on a new site (${firstHosts.length})`);
    for (const h of firstHosts) L.push(`- first application on ${h.host}: ${h.title}, ${h.company}`);
  }
  const readyYes = jobs.filter((j) => j.status === 'apply_ready' && j.sheet && j.employerPosting && live(j) && yesNeeded(state, profile, j, overlay)).sort(byMarkThenScore);
  if (readyYes.length) {
    L.push('', `## Ready for your yes (${readyYes.length})`);
    for (const j of readyYes) {
      L.push(`- ${scoreOf(j)} | ${j.company}, ${j.title}${j.fitLine ? ` | ${j.fitLine}` : ''}`);
      L.push(...yesLines(j));
    }
  }
  const filled = jobs.filter((j) => j.fillReady && live(j));
  L.push('', `## Filled, waiting for your submit (${filled.length})`);
  for (const j of filled) L.push(filledLine(j, profile || {}, overlay));
  const held = state.held.filter((h) => h.reason === 'source_empty');
  L.push('', '## Sources held this run');
  if (held.length) for (const h of held) L.push(`- ${h.detail}`);
  else L.push('- none');
  const noTenjin = state.held.find((h) => h.reason === 'tenjin_missing');
  const skip = noTenjin ? `no Tenjin (${noTenjin.detail})` : state.routed && state.routed.skipReason;
  if (skip) L.push('', `## The routed search did not run`, `- ${skip}. The watched boards still ran.`);
  const w = state.watched;
  if ((profile && profile.watch || []).length) L.push('', `## Watched boards checked: ${w ? `${w.ok} of ${w.checked} answered` : 'none yet'}`);
  L.push('', `Cost the router reported: ${(state.routed && state.routed.lastCost) || 'none reported'}`);
  const newRules = liveRules(overlay).filter((r) => !since || r.date >= since.slice(0, 10));
  if (newRules.length) {
    L.push('', '## Rules (your words)');
    for (const r of newRules) L.push(`- ${r.date}: "${r.words}" (${ruleText(r)}) id ${r.id}`);
  }
  const lessons = (overlay.lessons || []).filter((l) => Date.parse(l.expires) > now);
  if (lessons.length) {
    L.push('', '## Lessons the skill learned (they only make it more careful)');
    for (const l of lessons) L.push(`- ${l.text} Expires ${l.expires.slice(0, 10)}. id ${l.id}`);
  }
  if (state.updateLines && state.updateLines.length) {
    L.push('', '## Updates');
    for (const u of state.updateLines.slice(-3)) L.push(`- ${u}`);
  }
  const why = (j) => parkReasons(j, profile || {}, overlay);
  const stuck = jobs.filter((j) => live(j) && (why(j).length || (j.status === 'apply_ready' && yesNeeded(state, profile, j, overlay))));
  if (stuck.length) {
    L.push('', '## Waiting on you');
    for (const j of stuck) {
      L.push(`- ${j.company}, ${j.title}: ${why(j).length ? why(j).join(', ') : 'needs your yes'}`);
      // a draft held for the person's yes is shown in full: only the submit waits, the answer is already written
      if (why(j).some((r) => WRITING_HOLDS.includes(r))) {
        for (const f of ((j.sheet && j.sheet.fields) || []).filter((x) => x.tag === 'new_writing')) L.push(`  - draft for "${f.label}": ${String(f.value).replace(/\n/g, ' ')}`);
      }
    }
  }
  if (referralListWaiting(state, profile)) L.push('', REFERRAL_LIST_LINE);
  if (freelanceWaits(state, profile)) L.push('', FREELANCE_LINE);
  const leads = (state.leads || []).filter((l) => l.status === 'new' && !l.joinedJob);
  if (leads.length) {
    L.push('', `## People hiring (${leads.length})`);
    for (const l of leads) L.push(`- ${l.author || l.handle || l.email}${l.employer ? `, ${l.employer}` : ''}${l.role ? `, ${l.role}` : ''}: ${l.url}${l.intro ? `. ${introNote(l.intro, l.channel === 'x' ? l.handle : null, l.channel === 'email' ? l.email : null, l.emailFromPost)}${l.channel === 'email' && l.source === 'x' && l.handle ? ` DM link, if you prefer to write there: ${dmLink(l.handle, '').profile}` : ''}` : ''}`);
  }
  const mail = pendingEmails(state);
  if (mail.length) L.push('', mailLine(state, profile, overlay, mail.length));
  const warm = Object.values(state.alsoWorked || {}).filter((x) => x.hints && x.hints.length);
  if (warm.length) {
    L.push('', '## Also worked at (people you could ask; the skill never contacts them, and none counts as a referral unless you say so)');
    for (const x of warm) for (const h of x.hints) L.push(`- ${x.company}: ${h.name}, ${h.title || 'no title'}: also worked at ${h.pastCompany} (${h.basis}). ${h.url}`);
  }
  { const evs = confirmedEvents(state).sort((a, b) => String(a.event.start).localeCompare(String(b.event.start)));
    if (evs.length) {
      L.push('', `## Events by your target companies (${evs.length})`);
      for (const x of evs) L.push(`- ${String(x.event.start || '').slice(0, 10)} | ${x.event.online ? 'online' : x.event.place || 'place not stated'} | ${x.matches[0].company} |${x.event.kind ? ` ${x.event.kind} |` : ''} ${x.event.url}`);
    } }
  for (const u of state.uploadLines || []) L.push('', `Upload: ${u}.`);
  const sentMail = (emailState(state).log || []).filter((m) => now - Date.parse(m.at) < 86400000);
  if (sentMail.length) L.push('', `Emails in the last day: ${sentMail.map((m) => `${m.how} to ${m.to}`).join('; ')}.`);
  const oc = state.postOutcomes || {};
  const skipped = ['not_hiring', 'no_fit'].filter((k) => oc[k]);
  if (skipped.length) L.push('', `Hiring posts set aside: ${skipped.map((k) => `${oc[k]} ${k.replace('_', ' ')}${k === 'not_hiring' && (state.postReasons || {}).unreadable ? ` (${state.postReasons.unreadable} unreadable)` : ''}`).join(', ')}.`);
  const today = (state.wakes || []).filter((w) => now - Date.parse(w.at) < 86400000);
  if (today.length) {
    const sum = {};
    for (const w of today) for (const [k, n] of Object.entries(w.counts)) sum[k] = (sum[k] || 0) + n;
    L.push('', `Model wakes in the last day: ${today.length}${Object.keys(sum).length ? ` (items handled: ${Object.entries(sum).map(([k, n]) => itemWords(k, n)).join(', ')})` : ''}.`);
  }
  const ran = (state.runs || []).filter((r) => now - Date.parse(r.at) < 86400000);
  if (ran.length) {
    const by = {};
    for (const r of ran) by[r.kind] = (by[r.kind] || 0) + 1;
    L.push('', `Subagent runs in the last day: ${ran.length} (${Object.entries(by).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`).join(', ')}).`);
  }
  const consent = (state.consentLog || []).filter((c) => !c.acked);
  if (consent.length) {
    L.push('', '## Consent changes (check that each one was yours)');
    for (const c of consent) L.push(`- ${c.at.slice(0, 16).replace('T', ' ')}: ${c.what}. Say so if this was not you; \`consent revoke\` undoes it.`);
  }
  if (moneyText.length) L.push('', ...moneyText);
  // Every job the contacts search did not cover says so with its reason; "returned nothing" only after a search ran.
  const contactNotes = jobs.filter((j) => j.contactsStatus && (j.contactsStatus.state === 'searched' ? (j.contactsStatus.found > j.contactsStatus.kept || !(state.contacts[j.key] || []).length) : !(state.contacts[j.key] || []).length && (state.contactsRequested || []).includes(j.key)));
  if (contactNotes.length) {
    L.push('', '## Contacts search');
    for (const j of contactNotes) L.push(`- ${j.title}, ${j.company}: ${j.contactsStatus.state === 'not_searched' ? `not searched: ${j.contactsStatus.reason}` : j.contactsStatus.found === 0 ? 'searched, returned nothing' : `${j.contactsStatus.found} found${j.contactsStatus.found > j.contactsStatus.kept ? `, ${j.contactsStatus.kept} at the company` : ''}${j.contactsStatus.kept === 0 ? ', none kept' : ''}`}`);
  }
  const withContacts = jobs.filter((j) => (state.contacts[j.key] || []).length);
  if (withContacts.length) {
    L.push('', '## Contacts');
    for (const j of withContacts) {
      L.push(`- ${j.title}, ${j.company}`);
      for (const c of state.contacts[j.key]) {
        L.push(`  - ${c.name}${c.title ? `, ${c.title}` : ''}${c.place ? `, ${c.place}` : ''}${c.weak ? ' (weak match: the company is not confirmed)' : c.notConfirmed ? ' (not confirmed)' : ''}: ${c.how}. Cares about: ${c.cares}. ${c.sourceUrl}`);
        if (c.intro) L.push(`    ${introNote(c.intro, c.channel === 'x' ? handleIn(c.how) : null, c.channel === 'email' ? c.email || c.how : null, c.emailFromPost)}`);
      }
    }
  }
  L.push('', loopLine(state, profile || {}, now));
  return L.join('\n');
}

export { notifyLine };
