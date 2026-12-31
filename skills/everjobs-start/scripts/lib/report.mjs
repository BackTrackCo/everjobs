import { plannedJobs, untoldClosed } from './work.mjs';
import { filledCheck, isFillOnly } from './fillonly.mjs';
import { emailConsentCurrent, due as pendingEmails, emailState } from './email.mjs';
import { graph } from './graph.mjs';
import { confirmedEvents } from './events.mjs';
import { referralListWaiting } from './referral.mjs';
import { awaitsKeep, byMarkThenScore, passedCheck, pickPending, warningsOf } from './store.mjs';
import { nearHold } from './guards.mjs';
import { hasYes, parkReasons, parkedNow, referralHeld, stopTold, yesNeeded } from './apply.mjs';
import { notForThem, verdictStale, wantsForm, wantsVersion } from './wants.mjs';
import { importMatcher } from './dedupe.mjs';
import { alreadyApplied, readRecord } from './sends.mjs';
import { formStale } from './sheet.mjs';
import { liveRules } from './overlay.mjs';
import { awaitingCheck } from './searchstate.mjs';
import { searchCostCents } from './prices.mjs';
import { FALLBACK_REASONS, moneyFacts } from './money.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';

// What `J report` gives the model: facts, and no sentence for the person. The model decides what matters to them and writes it. What the person
// must not miss comes whole; the rest is a count or the keys, best first, because the jobs, leads and contacts themselves are in state.json.
// A fact with nothing in it is left out.
const facts = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v && !(typeof v === 'object' && !Object.keys(v).length)));
const live = (j) => !graph().terminal.includes(j.status);
const who = (j) => ({ key: j.key, title: j.title, company: j.company });
// The answers of a form that are not the person's own words as typed: what the writer wrote or took from their words, and each box their yes ticks.
const fromOf = (f) => (f.tag === 'ack' ? 'their yes ticks it' : f.src === 'said' ? 'from what they said' : f.tag === 'new_writing' ? 'written for them' : f.from);
const answersOf = (j) => ((j.sheet && j.sheet.fields) || []).filter((f) => f.from || f.src === 'said' || ['ack', 'new_writing'].includes(f.tag)).map((f) => ({ label: f.label, value: f.value, from: fromOf(f) }));
const chosenOn = (record) => (record.fields || []).filter((f) => f.mine && f.value).map((f) => facts({ label: f.label, value: f.value, from: f.from, notRead: f.notRead }));

export function reportFacts(state, overlay, { since = null, now = Date.now(), profile = {} } = {}) {
  const jobs = Object.values(state.jobs);
  const isNew = (at) => !since || !(Date.parse(at) < Date.parse(since));
  const applied = importMatcher(state);
  const open = (j) => live(j) && !notForThem(j) && !alreadyApplied(state, j) && !applied(j);
  const toSee = jobs.filter((j) => open(j) && j.action && !wantsForm(j, profile) && !j.fillReady && !j.unknownSend && !awaitsKeep(state, j)).sort(byMarkThenScore);
  const sent = jobs.filter((j) => j.status === 'submitted');
  const paid = ((state.search || {}).history || []).filter((h) => h.paid && Date.parse(h.at) >= periodStart(now, frequencyOf(profile)));
  const wv = wantsVersion(profile);
  const readAgain = (j) => (profile.applyMode === 'auto_no_new' && profile.unattended) || verdictStale(j, profile, wv);
  const stepOf = (j) => {
    if (j.unknownSend) return 'may have gone out';
    if (j.fillReady) return 'filled';
    if (parkedNow(j, profile, overlay)) return 'stopped';
    if (referralHeld(j, profile, overlay)) return 'waits for their referral';
    if (j.status === 'prepared') return j.awaitingApproval ? 'waits for their answers' : 'prepared';
    if (j.status !== 'apply_ready') return readAgain(j) ? 'is read again first' : j.status === 'reviewed' ? 'waits its turn' : 'is being prepared';
    if (yesNeeded(state, profile, j, overlay)) return 'waits for their yes';
    if (profile.applyMode === 'open_only' || isFillOnly(j, overlay, profile)) return 'gets filled, not sent';
    return !hasYes(state, j) && readAgain(j) ? 'is read again first' : 'goes out next';
  };
  const needYes = jobs.filter((j) => ((j.status === 'apply_ready' && j.sheet) || (j.status === 'prepared' && j.awaitingApproval)) && j.employerPosting && live(j) && !j.unknownSend && !j.fillReady && wantsForm(j) && yesNeeded(state, profile, j, overlay)).sort(byMarkThenScore);
  return facts({
    since,
    sendingPaused: state.sendPause,
    // it may have gone out and nobody can tell: it is never sent again without the person's word
    maybeSent: jobs.filter((j) => j.unknownSend && live(j)).map((j) => facts({ ...who(j), at: j.unknownSend, stoppedBy: filledCheck(j)?.why })),
    sent: sent.filter((j) => j.send && isNew(j.send.at) && readRecord(j.send.step)).map((j) => ({ ...who(j), at: j.send.at, confirmation: j.send.confirmation || (j.send.told ? 'the person said so' : 'none seen'), weChose: chosenOn(readRecord(j.send.step)) })),
    needYes: needYes.map((j) => facts({ ...who(j), why: j.fitLine, warnings: warningsOf(j), answers: answersOf(j), missing: j.awaitingApproval && j.missingFacts, nearGuarded: nearHold(j, overlay) })),
    filled: jobs.filter((j) => j.fillReady && live(j)).map((j) => facts({ ...who(j), blank: j.fillReady.blank, notRead: j.fillReady.notRead, maybeOldAnswers: formStale(j, profile), stoppedBy: filledCheck(j)?.why, referralPending: referralHeld(j, profile, overlay, { submitNow: true }) })),
    stopped: jobs.filter((j) => parkedNow(j, profile, overlay) && !j.unknownSend && live(j) && stopTold(j)).map((j) => ({ ...who(j), reasons: parkReasons(j, profile, overlay) })),
    closed: untoldClosed(state).map((j) => ({ ...who(j), why: j.closed.why, thePerson: j.closed.asked })),
    held: state.held,
    // the first jobs wait for them to say which ones they want: nothing is prepared before that
    waitForTheirPick: pickPending(state) && jobs.filter((j) => open(j) && passedCheck(j)).sort(byMarkThenScore).map((j) => j.key),
    referralQuestionOpen: referralListWaiting(state, profile),
    consentChanges: (state.consentLog || []).filter((c) => !c.acked).map(({ at, what }) => ({ at, what })),
    newRules: liveRules(overlay).filter((r) => since && isNew(r.date)).map(({ id, effect, value, words }) => ({ id, effect, value, words })),
    money: moneyFacts(state, profile, overlay, now),
    paidSearches: paid.length && { count: paid.length, cents: searchCostCents(paid) },
    paidWriterFellBack: [...new Set(((state.writing || {}).rounds || []).filter((r) => r.fallback && !r.reported).map((r) => FALLBACK_REASONS[r.fallback] || FALLBACK_REASONS.other))],
    emails: facts({ waiting: pendingEmails(state, profile).length, sentLastDay: (emailState(state).log || []).filter((x) => now - Date.parse(x.at) < 86400000).map(({ how, to }) => ({ how, to })), goOutWithNoYes: emailConsentCurrent(state) }),
    counts: { newJobs: jobs.filter((j) => isNew(j.firstSeen)).length, notRead: awaitingCheck(state), sent: sent.length, skipped: jobs.filter((j) => j.status === 'skipped' && isNew(j.statusAt)).length, shownBefore: toSee.filter((j) => !isNew(j.actionAt)).length },
    planned: plannedJobs(state, profile, overlay, now).map((j) => ({ ...who(j), now: stepOf(j) })),
    toShow: toSee.filter((j) => isNew(j.actionAt)).map((j) => j.key),
    applyThemselves: jobs.filter((j) => open(j) && !j.employerPosting && (j.marketplace || (j.lookup && j.lookup.done === 'none'))).sort(byMarkThenScore).map((j) => ({ ...who(j), because: j.marketplace ? 'a project on a freelance site' : 'no page to apply on was found' })),
    peopleHiring: (state.leads || []).filter((l) => l.status === 'new' && !l.joinedJob).map((l) => facts({ name: l.author || l.handle || l.email, company: l.employer, role: l.role, url: l.url })),
    contacts: jobs.filter((j) => (state.contacts[j.key] || []).length || j.contactsStatus || (state.contactsRequested || []).includes(j.key)).map((j) => facts({ ...who(j), search: j.contactsStatus, people: (state.contacts[j.key] || []).length })),
    alsoWorkedAt: Object.values(state.alsoWorked || {}).filter((x) => (x.hints || []).length),
    events: confirmedEvents(state).map(({ event: e, matches }) => facts({ company: matches[0].company, name: e.name, start: e.start, place: e.online ? 'online' : e.place, url: e.url })),
  });
}
