import { notifyLine, plannedJobs, stillLeft } from './work.mjs';
import { filledCheck } from './fillonly.mjs';
import { dmLink, emailConsentCurrent, handleIn, mailto, due as pendingEmails, emailState } from './email.mjs';
import { graph } from './graph.mjs';
import { confirmedEvents } from './events.mjs';
import { REFERRAL_LIST_LINE, mayBeRecordOf, referralHold, referralListWaiting, referralNote } from './referral.mjs';
import { watcherStatus } from './lease.mjs';
import { byMarkThenScore } from './store.mjs';
import { nearHold } from './guards.mjs';
import { NEW_ANSWER_HOLD, applyPathOf, guardNearMatch, parkReasons, parkedNow, referralHeld, underFloor, unattendedNeedsYes, unattendedProblems, unattendedRuleFailure } from './apply.mjs';
import { importMatcher } from './dedupe.mjs';
import { applyLinkOf } from './platforms.mjs';
import { UNKNOWN_WORDS, alreadyApplied, pauseLine, readRecord, sentWords } from './sends.mjs';
import { jobLine } from './joblines.mjs';
import { payStale } from './sheet.mjs';
import { modeOf } from './modes.mjs';
import { siteName } from './questions.mjs';
import { liveRules } from './overlay.mjs';
import { jobsAwaiting } from './searchstate.mjs';
import { fmt, searchCostCents } from './prices.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';
import { placesOf, remoteOf } from './profile.mjs';

// The score a list line shows: a possible job says so, because the line above it is a fit job with the same kind of number.
const scoreOf = (j) => (j.mark === 'possible' ? `${j.fit ?? '?'} possible` : j.fit ?? '?');

export const REASONS = {
  marketplace: 'a project on a freelance site; open it and answer on the site',
  no_page: 'no page was found where this job can be applied to',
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
const REASON_WORDS = { employer_page: 'employer page', search_due: 'search', post_review: 'post review', review_due: 'review', prepare_due: 'prepare', apply_ready: 'application', contacts_requested: 'contacts request',email_due: 'email batch' };
export const itemWords = (reason, n) => { const w = REASON_WORDS[reason] || reason.replace(/_due$/, '').replace(/_/g, ' '); return `${n} ${w}${n > 1 ? (/(s|ch|sh|x)$/.test(w) ? 'es' : 's') : ''}`; };

// ---- the first-run pick and the messages after it ----------------------------------------------------------------------------------
// The pick message, and nothing else: the numbered jobs (company, title, place, pay; no scores), how many more are saved, and the
// question. `list` is the frozen list (`pick.shown`), so a job that closed since keeps its number and says so; `jobs` is every job the
// pick counts (work.mjs pickJobs), so "all" names as many jobs as the keys `J report` gives.
export function pickMessage(state, list, jobs) {
  const rest = jobs.slice(list.length);
  const fits = rest.filter((j) => j.mark === 'fit').length;
  const maybe = rest.filter((j) => j.mark === 'possible').length;
  const L = [list.length === 1 ? 'Done. Here is the job I like most for you:' : `Done. Here are the ${list.length} jobs I like most for you:`];
  list.forEach((j, i) => L.push(`${i + 1}. ${jobLine(j)}${j.status === 'closed' ? ' (closed now)' : ''}`));
  const saved = [fits ? `${fits} more strong fit${fits === 1 ? '' : 's'}` : '', maybe ? `${maybe} possible one${maybe === 1 ? '' : 's'}` : ''].filter(Boolean);
  if (saved.length) L.push('', `${saved.join(' and ')} ${fits + maybe === 1 ? 'is' : 'are'} saved. Ask to see them anytime.`);
  L.push('', jobs.length === 1 ? 'Should I go after it? Say "yes", or "no".' : `Which ones should I go after? Say "all" for all ${jobs.length}, or name them.`);
  return L.join('\n');
}
// Nothing passed the check: say so and suggest one change. What most of the skipped jobs were, and the change, are the agent's to fill
// from the reasons the check gave (most common first, under the line). While jobs still wait for the check, it says that instead.
export function nothingFits(state) {
  const waiting = jobsAwaiting(state);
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
  return applyLinkOf(j) ? 'reading the form' : "finding the company's own page";
}
// Companies in words: "Acme", "Acme and Beta", "Acme, Beta and Gamma".
const names = (xs) => { const c = [...new Set(xs.map((j) => j.company))]; return c.length < 2 ? c.join('') : `${c.slice(0, -1).join(', ')} and ${c[c.length - 1]}`; };
// The reply to the pick: one line per kept job with its state, any job that could not be kept, and what happens next in this mode.
// In an auto mode a kept job the unattended gate holds for a hard reason (apply.mjs unattendedRuleFailure) is named: it waits for the
// person's yes, so the line promises a send only for the others. When every job the person named has closed, the pick stays open
// (`open`) and the reply asks for the others.
export function keptSay(kept, gone, profile = {}, { testForm = false, open = false, overlay = { rules: [], lessons: [] } } = {}) {
  const goneLines = gone.map((j) => `${j.company} has ${j.why === 'closed' ? 'closed' : 'been taken off the list'}${kept.length ? ', so I skipped it' : ''}.`);
  if (!kept.length) return gone.length ? [...goneLines, ...(open ? ['Want any of the others?'] : [])].join(' ') : "Got it. I won't go after any of these. I'll keep looking and show you new ones.";
  const waits = String(profile.applyMode || '').startsWith('auto') && !unattendedProblems(profile).length ? kept.filter((j) => unattendedRuleFailure(j, profile, overlay)) : [];
  return [
    kept.length === 1 ? "On it. I'm getting this one ready:" : `On it. I'm getting these ${kept.length} ready:`,
    ...kept.map((j) => `${j.company}: ${keptState(j, profile)}`),
    ...goneLines,
    modeOf(profile.applyMode).kept({ testForm, waits: names(waits), all: waits.length === kept.length, allow: profile.autoAllow || [] }),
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
const holdWords = (j, reasons) => j.parked?.codePending
  ? `${UNKNOWN_WORDS}. ${filledCheck(j).error}`
  : reasons.map((r) => (r === 'sent_unknown' ? UNKNOWN_WORDS : r)).join(', ');
// Under a form that went out since the last report: the values the skill chose or wrote. `J sent <key>` has every field.
const mineLines = (j) => ((readRecord(j.send && j.send.step) || {}).fields || []).filter((f) => f.mine && f.value).map((f) => `  - "${f.label}": ${String(f.value).replace(/\s+/g, ' ')} (${f.from}${f.notRead ? '; I could not read this box back, so check it if it matters' : ''})`);
const SENT_ALL = 'Under each application sent since your last report are the values I chose or wrote. Ask what an application said, and I show every field.';
const PERSON_HELD = ['chrome_disconnected', 'no_chrome_tools', 'stopped'];

// The short report (the default): one count line, the jobs the skill plans to apply to, and only the questions and approvals
// that need the person now. Everything else is behind `J report --all`.
// A job a sweep closed is no longer waiting on the person. A yes is needed only when the mode asks for one: in fill-only and the auto
// modes none is, and in "Find the jobs" (open_only) nothing is submitted.
const live = (j) => !graph().terminal.includes(j.status);
// A job that waits for the person's referral needs no yes yet (referralHeld): it is listed as waiting for the referral.
export const yesNeeded = (state, profile, j, overlay) => !state.approvals[j.key] && !filledCheck(j) && (guardNearMatch(j, overlay || { rules: [] }) ? (profile || {}).applyMode !== 'open_only' : !j.fillOnly && !['fill_only', 'open_only'].includes((profile || {}).applyMode)) && (!String((profile || {}).applyMode || '').startsWith('auto') || unattendedNeedsYes(j, overlay)) && !referralHeld(j, profile || {}, overlay);
// A filled form waits for the person's submit. "Submit it now" is the skill's submit, so a pending referral takes that offer away.
export const OLD_PAY = 'Its pay is from before your note or the posting changed: change it in the tab before you submit.';
const filledLine = (j, profile, overlay) => `- ${j.title}, ${j.company}: the form is filled in an open tab. ${filledCheck(j)?.error || `Press submit in Chrome and tell me${referralHeld(j, profile, overlay, { submitNow: true }) ? '.' : ', or say "Submit it now" and I submit it.'}`}${payStale(j, profile) ? ` ${OLD_PAY}` : ''}${referralNote(profile, j) ? ` (${referralNote(profile, j)})` : ''}`;
const mailLine = (state, n) => (emailConsentCurrent(state)
  ? `${n} intro email draft${n > 1 ? 's' : ''} will be sent to the addresses the posters published (you gave consent for that).`
  : `${n} intro email draft${n > 1 ? 's' : ''} wait${n > 1 ? '' : 's'} for your yes (addresses the posters published; none goes without it).`);
const loopLine = (state, profile, now) => {
  const ws = watcherStatus(state, now);
  if (ws.running) return 'Loop: running in the background (J watch).';
  if (!(state.start && state.start.modeAt) && !(profile && profile.applyMode)) return 'Loop: not running yet (setup is not complete; run J ask plan and J start record).';
  return 'Loop: not running (no background watcher active; start J watch in Claude Code, or run manual rounds / set up a schedule).';
};

// Under a sheet that waits for a yes: its new written answers, and each box the same yes ticks (an attestation, "the information is
// true", terms the person agreed to or let it agree to, or an AI use box they said to always tick), so a yes for many sheets at once never
// covers one the person did not see.
const ACK_WORD = { legal: 'terms', ai_use: 'AI use' };
const yesLines = (j) => ((j.sheet && j.sheet.fields) || []).flatMap((f) => (f.tag === 'new_writing' ? [`  - new answer, "${f.label}": ${String(f.value).replace(/\n/g, ' ')}`] : f.tag === 'ack' ? [`  - ${ACK_WORD[f.src] || 'attestation'}, "${f.label}": ${f.value === 'checked' ? 'ticked' : f.value}`] : []));
// The freelance question waits once a post review reported an offer; the report shows it, so the push does not repeat it.
const FREELANCE_LINE = 'One question waits for your answer: whether to look for freelance and contract work too.';
const freelanceWaits = (state, profile) => Boolean(state.freelanceOfferAt) && (profile || {}).freelance === undefined;
// Where the search looked, after its role: the places and the remote choice as setup saves them (" in Berlin, Munich and remote", ", remote").
const searchedWhere = (profile) => { const places = placesOf(profile).join(', '); const remote = remoteOf(profile) === true; return places ? ` in ${places}${remote ? ' and remote' : ''}` : remote ? ', remote' : ''; };
function renderShort(state, overlay, { since, now, profile, moneyText = [] }) {
  const jobs = Object.values(state.jobs);
  const L = [`# Job Search report, ${new Date(now).toISOString().slice(0, 10)}`, ''];
  if (state.sendPause) L.push(pauseLine(state), '');
  if (profile.search && profile.search.role) {
    const sr = profile.search;
    const fl = profile.freelance === 'only' ? ' (freelance and contract only)' : profile.freelance === 'also' ? ' (including freelance and contract work)' : '';
    L.push(`Searched for ${sr.role}${searchedWhere(profile)}${fl}.`, '');
  }
  const fresh = jobs.filter((j) => j.status === 'new' || j.status === 'reviewed').filter((j) => !since || Date.parse(j.firstSeen) >= Date.parse(since));
  const planned = plannedJobs(state, profile, overlay, now);
  const done = jobs.filter((j) => j.status === 'submitted');
  // A job the person applies to themselves: none that went out already or that they applied to before (an import), so one job never shows
  // both here and among the submitted ones.
  const applied = importMatcher(state);
  const mine = jobs.filter((j) => !j.employerPosting && (j.marketplace || (j.lookup && j.lookup.done === 'none')) && live(j) && j.status !== 'skipped' && !alreadyApplied(state, j) && !applied(j));
  const best = [...new Set(mine.filter((j) => typeof j.fit === 'number').sort(byMarkThenScore).map((j) => j.company))].slice(0, 3);
  const leads = (state.leads || []).filter((l) => l.status === 'new' && !l.joinedJob).length;
  L.push(`${fresh.length} new job${fresh.length === 1 ? '' : 's'}; ${planned.length} planned to apply to${done.length ? `, ${done.length} submitted` : ''}; ${mine.length} for you to apply to yourself${best.length ? ` (best you can apply to yourself: ${best.join(', ')})` : ''}${leads ? `; ${leads} ${leads === 1 ? 'person' : 'people'} hiring` : ''}.`);
  { // the jobs that wait for a read, and the paid searches of this period with their cost, from the real searches
    const waiting = jobsAwaiting(state);
    if (waiting) L.push(`${waiting} job${waiting === 1 ? '' : 's'} wait${waiting === 1 ? 's' : ''} for a read.`);
    const since = periodStart(now, frequencyOf(profile || {}));
    const paid = ((state.search || {}).history || []).filter((h) => h.paid && Date.parse(h.at) >= since);
    if (paid.length) L.push(`${paid.length} paid search${paid.length === 1 ? '' : 'es'} in this period, about ${fmt(searchCostCents(paid))}.`);
    // Postings that are not bought, or that got too old to buy: said, never dropped without a word. The latest entry of each search holds its count.
    const latest = [...new Map(paid.filter((h) => h.rows !== undefined).map((h) => [JSON.stringify(h.input && [h.input.query, h.input.skills, h.input.level, h.input.arrangement, h.input.place, h.input.remote]), h])).values()];
    const unbought = latest.reduce((n, h) => n + (h.left || 0), 0);
    if (unbought) {
      const why = latest.find((h) => h.left && h.approval);
      L.push(`${unbought} posting${unbought === 1 ? '' : 's'} of the company career site search ${unbought === 1 ? 'is' : 'are'} not bought yet, about ${fmt(unbought * graph().rows.tools['career-sites'].rowUsd * 100)}.${why ? ` ${why.approval}` : ''} The next run of that search buys them.`);
    }
    const old = paid.reduce((n, h) => n + (h.expired || 0), 0);
    if (old) L.push(`${old} posting${old === 1 ? '' : 's'} of the company career site search got too old to buy.`);
  }
  const stateOf = (j) => filledCheck(j) ? 'waiting for you in Chrome' : (j.status === 'apply_ready' ? (referralHeld(j, profile || {}, overlay) ? 'waiting for your referral' : state.approvals[j.key] ? 'approved, applying next' : yesNeeded(state, profile, j, overlay) ? 'waiting for your yes' : ['fill_only', 'open_only'].includes(profile.applyMode) || j.fillOnly ? 'to be filled, not submitted' : 'applying next') : j.status === 'prepared' ? (j.awaitingApproval ? 'prepared, needs your answers' : 'prepared') : j.status === 'reviewed' ? 'waiting its turn' : j.needsWriting ? 'being prepared: its answers are not written yet' : 'being prepared');
  if (planned.length || done.length) {
    L.push('', `## Planned to apply to (${planned.length + done.length})`);
    for (const j of planned) L.push(`- ${scoreOf(j)} | ${j.title}, ${j.company}${placeOf(j) ? `, ${placeOf(j)}` : ''}${j.salary ? ` | pay: ${j.salary}` : ''}${(j.warnings || []).length ? ` | warnings: ${j.warnings.join('; ')}` : ''} | ${stateOf(j)}`);
    const justSent = (j) => Boolean(j.send && readRecord(j.send.step)) && (!since || Date.parse(j.send.at) >= Date.parse(since));
    for (const j of done) L.push(`- ${scoreOf(j)} | ${j.title}, ${j.company} | ${sentWords(j)}`, ...(justSent(j) ? mineLines(j) : []));
    if (done.some(justSent)) L.push('', SENT_ALL);
  }
  const readyYes = jobs.filter((j) => ((j.status === 'apply_ready' && j.sheet) || (j.status === 'prepared' && j.awaitingApproval)) && j.employerPosting && live(j) && !underFloor(j, profile) && yesNeeded(state, profile, j, overlay)).sort(byMarkThenScore);
  // Possible jobs wait out of sight in sending automatically: one line says how many, and the person can ask for them.
  const under = (profile.unattended || {}).minScore === undefined && profile.applyMode === 'auto_no_new' ? jobs.filter((j) => live(j) && j.mark === 'possible' && ['reviewed', 'shortlisted', 'prepared', 'apply_ready'].includes(j.status) && underFloor(j, profile)).length : 0;
  if (under) L.push('', `${under} more job${under === 1 ? '' : 's'} might fit but ${under === 1 ? 'has a doubt, so it doesn\'t go out by itself' : 'have a doubt, so they don\'t go out by themselves'}. Say 'show them' to see them.`);
  if (readyYes.length) {
    L.push('', `## Need your yes (${readyYes.length})`);
    for (const j of readyYes) {
      L.push(`- ${j.company}, ${j.title}${j.mark === 'possible' && j.fitLine ? ` (possible: ${j.fitLine})` : ''}${j.awaitingApproval ? `: also needs ${(j.missingFacts || []).map((f) => f.replace(/_/g, ' ')).join(', ')}` : ''}`);
      L.push(...yesLines(j));
      { const near = nearHold(j, overlay); if (near) L.push(`  waits: ${near.company} is close to the guarded ${near.guard} (${near.effect})`); }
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
      L.push(`- ${j.company}, ${j.title}: ${holdWords(j, why)}`);
      if (why.includes(NEW_ANSWER_HOLD)) {
        for (const f of ((j.sheet && j.sheet.fields) || []).filter((x) => x.tag === 'new_writing')) L.push(`  - draft for "${f.label}": ${String(f.value).replace(/\n/g, ' ')}`);
      }
    }
  }
  if (referralListWaiting(state, profile)) L.push('', REFERRAL_LIST_LINE);
  if (freelanceWaits(state, profile)) L.push('', FREELANCE_LINE);
  const held = state.held.filter((h) => PERSON_HELD.includes(h.reason));
  if (held.length) { L.push('', '## Needs you'); for (const h of held) L.push(`- ${h.reason.replace(/_/g, ' ')}${h.detail ? `: ${h.detail}` : ''}`); }
  const mail = pendingEmails(state);
  if (mail.length) L.push('', mailLine(state, mail.length));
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
  if (state.sendPause) L.push(pauseLine(state), '');
  // What was searched, and where it came from, so a wrong reading of the resume is seen at once.
  if (profile && profile.search && profile.search.role) {
    const sr = profile.search;
    const src = (k) => (sr.sources && sr.sources[k]) || 'person';
    const words = (sr.roleWords || []).length ? ` (${sr.roleWords.join(', ')})` : '';
    const fl = profile.freelance === 'only' ? ' (freelance and contract only)' : profile.freelance === 'also' ? ' (including freelance and contract work)' : '';
    L.push(`Searched for ${sr.role}${words}${searchedWhere(profile)}${fl}, from ${src('role') === 'resume' ? 'your resume' : 'what you told me'}; tell me to change it.`, '');
  }
  L.push(`## New jobs (${fresh.length})`);
  for (const j of fresh.slice(0, 20)) L.push(`- ${scoreOf(j)} | ${j.title}, ${j.company}, ${[j.city, j.region].filter(Boolean).join(', ') || (j.remote ? 'remote' : '')}${j.salary ? ` | pay: ${j.salary}` : ''}${j.fitLine ? ` | ${j.fitLine}` : ''}${(j.warnings || []).length ? ` | warnings: ${j.warnings.join('; ')}` : ''} | ${j.url}`);
  if (fresh.length > 20) L.push(`- and ${fresh.length - 20} more`);
  const okEp = (j) => Boolean(j.employerPosting);
  const ready = jobs.filter((j) => ['reviewed', 'shortlisted', 'prepared', 'apply_ready'].includes(j.status) && okEp(j));
  const waiting = jobs.filter((j) => j.status === 'new');
  L.push('', `${ready.length} reviewed job${ready.length === 1 ? ' has' : 's have'} an apply page ready (${[...new Set(ready.map((j) => j.board).filter(Boolean))].join(', ') || 'no board yet'}); ${waiting.length} new job${waiting.length === 1 ? ' still waits' : 's still wait'} for review.`);
  const codeDrops = state.lastIngestDrops || [];
  if (codeDrops.length) {
    L.push('', `## Dropped by code (${codeDrops.length})`);
    for (const d of codeDrops.slice(-40)) {
      const label = [d.title, d.company].filter(Boolean).join(', ') || d.url || '(untitled)';
      L.push(`- ${label}: ${(d.reasons || []).join(', ')}${d.url ? ` | ${d.url}` : ''}`);
    }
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
  L.push('', `## Apply pages found (${found.length})`);
  for (const j of found) L.push(`- ${j.title}, ${j.company}: ${j.employerPosting.url} (${j.employerPosting.source})`);
  const ay = jobs.filter((j) => !j.employerPosting && (j.marketplace || (j.lookup && j.lookup.done === 'none')) && !['skipped', 'closed'].includes(j.status));
  L.push('', `## Apply yourself (${ay.length})`);
  for (const j of ay.slice(-20)) {
    const links = (j.applyLinks || [j.url]).filter((u) => typeof u === 'string');
    L.push(`- ${j.title}, ${j.company}: ${j.marketplace ? REASONS.marketplace : REASONS.no_page}. ${links.join(' | ')}`);
  }
  const firstHosts = firstApplicationHosts(state);
  if (firstHosts.length) {
    L.push('', `## First application on a new site (${firstHosts.length})`);
    for (const h of firstHosts) L.push(`- first application on ${h.host}: ${h.title}, ${h.company}`);
  }
  const readyYes = jobs.filter((j) => j.status === 'apply_ready' && j.sheet && j.employerPosting && live(j) && !underFloor(j, profile) && yesNeeded(state, profile, j, overlay)).sort(byMarkThenScore);
  if (readyYes.length) {
    L.push('', `## Ready for your yes (${readyYes.length})`);
    for (const j of readyYes) {
      L.push(`- ${scoreOf(j)} | ${j.company}, ${j.title}${j.fitLine ? ` | ${j.fitLine}` : ''}`);
      L.push(...yesLines(j));
      { const near = nearHold(j, overlay); if (near) L.push(`  waits: ${near.company} is close to the guarded ${near.guard} (${near.effect})`); }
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
  if (skip) L.push('', `## The routed search did not run`, `- ${skip}.`);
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
      L.push(`- ${j.company}, ${j.title}: ${why(j).length ? holdWords(j, why(j)) : 'needs your yes'}`);
      // a draft held for the person's yes is shown in full: only the submit waits, the answer is already written
      if (why(j).includes(NEW_ANSWER_HOLD)) {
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
  if (mail.length) L.push('', mailLine(state, mail.length));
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
