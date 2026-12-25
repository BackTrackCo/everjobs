// Upkeep: one list of checks that find what an older setup still needs. Each check reads the profile, the state or the rules and decides every
// time, with no version number and no "first run" flag, so a finished item is never listed again. Code does the items that need no judgment and
// says so in one line; the agent does the items that need judgment (no question to the person, no wait, unless the item's own words say otherwise) and runs `J start status` again. With
// nothing needed, nothing is printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { codeHash, readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { loadState, stateFile, updateState } from './store.mjs';
import { addRule, isOldRule, loadOverlay, removeRule } from './overlay.mjs';
import { guardOf, isResolved } from './guards.mjs';
import { wantsVersion } from './wants.mjs';
import { inputsHash } from './work.mjs';
import { missingFromResume, takeResumeFacts } from './personal.mjs';
import { answersFile, loadAnswers, normalizeQuestion } from './answers.mjs';
import { siteLinksOf } from './platforms.mjs';
import { resumeHeld } from './held.mjs';
import { checkJobSheet } from './prepare.mjs';
import { PAY_KINDS, buildSheet, sourceOf } from './sheet.mjs';
import { placesOf, remoteOf, validateProfile } from './profile.mjs';
import { consentStatus, samePlaces } from './apply.mjs';
import { listWords } from './questions.mjs';
import { AUTO_ALLOW } from './modes.mjs';
import { LATEST_NOTE, NOTES_NEXT, notesText, notesUnseen } from './notes.mjs';
import { markTried, oldCopiesDue, restMs } from './oldcopy.mjs';
import { MANUAL, check as autoUpdateCheck, configDirOf, enableCommand } from './autoupdate.mjs';

const profileFile = () => path.join(stateDir(), 'profile.json');
const readProfile = () => readJson(profileFile(), {});
const hasText = (v) => typeof v === 'string' ? v.trim().length > 0 : v !== null && v !== undefined && !(typeof v === 'object' && Object.keys(v).length === 0);

// Fields that older versions wrote to state.json, with no meaning now: code removes them.
const DEAD_STATE_FIELDS = ['found', 'removedBoards', 'watchTipShown', 'dropLines', 'uploads', 'signals'];
// A job record's LinkedIn-only fields, now the job-site fields; code moves them.
const JOB_MOVES = { linkedinShownAt: 'siteShownAt', linkedinAskedV: 'siteAskedV' };
// The writing consent is gone: a job held for it waits for the person's yes on the new answer, which `J writing approve` ends.
const OLD_HOLD = 'writing_needs_yes';
const oldHold = (j) => ((j.parked && j.parked.reasons) || []).includes(OLD_HOLD);
const jobsOf = (raw) => Object.values((raw && raw.jobs) || {}).filter((j) => j && typeof j === 'object');
const excludedInSettings = (p) => (((p || {}).unattended || {}).excludeCompanies || []).map((x) => String(x).trim()).filter(Boolean);
const normName = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
const unresolvedGuards = (o) => ((o && o.rules) || []).filter((r) => ['exclude_company', 'fill_only'].includes(r.effect) && guardOf(r) && !isResolved(r));
const unstamped = (j) => (typeof j.fit === 'number' || Boolean(j.mark)) && j.wantsFor === undefined;
// An old verdict is stamped with the wants as they are now only when that is true: it judged the places that are saved now (its `placeFitFor`,
// when it has one). Any other stays unstamped, so it is reviewed again.
const stampable = (j, profile) => unstamped(j) && (!Array.isArray(j.placeFitFor) || samePlaces(j.placeFitFor, placesOf(profile)));
// A job's due mark of the layoff check and its follow-up question, which are gone: nothing waits for them.
const DEAD_JOB_FIELDS = ['layoffDue', 'followUpAsked'];
// The statuses after `submitted`, which are gone: a job in one of them is applied, so it is `submitted`.
const OLD_STATUSES = ['confirmed', 'interview', 'offer', 'rejected', 'withdrawn'];
const staleJobFields = (raw) => jobsOf(raw).some((j) => DEAD_JOB_FIELDS.some((k) => j[k] !== undefined) || j.linkedinUrl !== undefined || Object.keys(JOB_MOVES).some((k) => j[k] !== undefined) || j.applyVia === 'linkedin' || oldHold(j) || OLD_STATUSES.includes(j.status));
// The bot-check lessons are gone (a bot check now pauses its site for minutes, apply.mjs): their saved lessons and the holds they left go.
const BOT_LESSONS = ['host_attended', 'host_last'];
const BOT_HOLD = 'lesson_host_attended';
const botLessons = (o) => ((o && o.lessons) || []).filter((l) => BOT_LESSONS.includes(l.effect));
const botHeld = (j) => ((j.parked && j.parked.reasons) || []).includes(BOT_HOLD);
const offerHeld = (j) => Boolean((j.routedTried || {}).people_search) && (j.contactsStatus || {}).reason === 'the search was held (offer)';
const stateNeedsCode = (raw) => DEAD_STATE_FIELDS.some((k) => raw && raw[k] !== undefined) || staleJobFields(raw);

// The old field holds the person's own words as a free text, or as an object `{ answers: { <label>: <answer> } }`. "decline_all" is a choice kept as
// text (below). Only an empty value, or an object with no non-empty answer, holds no words, and code drops it.
const eeoAnswerPairs = (p) => (p && p.eeo && typeof p.eeo === 'object' && p.eeo.answers && typeof p.eeo.answers === 'object' ? Object.entries(p.eeo.answers).map(([k, v]) => [String(k).trim(), String(v == null ? '' : v).trim()]).filter(([k, v]) => k && v) : []);
const eeoAnswersText = (p) => (hasText(p.eeoText) ? '' : eeoAnswerPairs(p).map(([k, v]) => `${k}: ${v}`).join('; '));
const eeoWords = (p) => (p && typeof p.eeo === 'string' && p.eeo.trim() && p.eeo.trim() !== 'decline_all' && !hasText(p.eeoText) ? p.eeo.trim() : null);
// An old `eeo: "decline_all"` was the person's choice to decline every voluntary question. It is kept in the current format: the same saved
// text a person's own `J eeo set` of these words gives.
export const DECLINE_TEXT = 'Decline to answer every voluntary self-identification (EEO) question.';
const declineAll = (p) => Boolean(p) && typeof p.eeo === 'string' && p.eeo.trim() === 'decline_all' && !hasText(p.eeoText);
// The companies of an old watch list, by the name the person gave, else the board's token.
const watchedNames = (p) => (Array.isArray(p.watch) ? p.watch : []).map((w) => (w && (w.name || w.token)) || '').filter(Boolean);
const profileCodeFixes = (p) => {
  const fixes = [];
  if (p && p.careerOps !== undefined) fixes.push('careerOps');
  if (p && p.watch !== undefined) fixes.push('watch');
  if (p && p.apply && p.apply.where === 'linkedin') fixes.push('apply.where');
  // Fully auto apply (auto_write) is now Send automatically with both permissions on, so it does for that person what it did before.
  if (p && p.applyMode === 'auto_write') fixes.push('applyMode');
  if (p && p.eeo !== undefined && eeoWords(p) === null && !declineAll(p) && !eeoAnswersText(p)) fixes.push('eeo');
  return fixes;
};

// An older setup copied the search into the unattended rules (places, roles, remote). Sending automatically reads the search now, so code
// deletes the copy. A copy that differed from the search could hold jobs the search takes: sending automatically goes off, with one line
// that names each difference (null when there is none).
const SEARCH_COPY = ['places', 'roles', 'remote'];
// A sheet that an optional demographic field held, before it held nothing: built again, it frees the job that it parked.
const rebuiltWithoutHold = (j, profile, answers) => {
  if (!['prepared', 'apply_ready'].includes(j.status) || !j.sheet || !j.sheet.eeoMissing || !j.questions) return null;
  const sheet = buildSheet({ job: j, questions: j.questions, profile, answers, drafts: j.drafts || {} });
  return sheet.eeoMissing ? null : sheet;
};
const hasSearchCopy = (p) => Boolean(p && p.unattended) && SEARCH_COPY.some((k) => p.unattended[k] !== undefined);
const copyOffLine = (p, u = p.unattended) => {
  const now = listWords(placesOf(p)) || 'remote jobs';
  const role = String((p.search || {}).role || '');
  const places = u.places !== undefined && !samePlaces(u.places, placesOf(p));
  const roles = u.roles !== undefined && !(u.roles || []).some((r) => String(r).toLowerCase() === role.toLowerCase());
  const before = [...new Set([places && (u.places.length ? `it only sent jobs in ${listWords(u.places)}` : 'it only sent remote jobs'),
    u.remote !== undefined && (u.remote === true) !== (remoteOf(p) === true) && (u.remote === true ? 'it only sent remote jobs' : "it didn't send remote jobs"),
    roles && `it only sent ${listWords(u.roles, 'or')} jobs`].filter(Boolean))];
  if (!before.length) return null;
  return `Sending automatically now follows your search: ${now}. Before, ${before.join(' and ')}${roles ? `. Your search is ${role}` : ''}, so I turned it off. Say "send automatically" to turn it back on for ${now}, or ${places && u.places.length ? `tell me to search only ${listWords(u.places)}` : 'tell me what to change'}.`;
};

// Before answers were kept per job, a pay typed on one form was saved for every form: as the target, and as an answer. Such an old answer
// (typed, with no per-job mark, on a pay question of a job still in the state) is marked for its own job, once; when it holds the target's
// value, the target came from it and goes. A pay given for one job now is always marked, so a target the person sets later is never taken
// for one. A ready form is built again when an answer on it changes, or a pay that the old code filled (a pay with no `from`: the target in
// "Current base salary" too) or that came from the removed target.
const isPay = (job, label) => PAY_KINDS.includes((sourceOf(job, { label }) || {}).source);
// The answer keeps its question normalized as the answer store does ("(required)" dropped), the map keys the form's own label: the job's
// questions that normalize to it give the labels to look up.
const payAnswer = (job, e) => [e.q, ...(job.questions || []).filter((q) => q && normalizeQuestion(q.label) === e.q).map((q) => q.label)].some((label) => isPay(job, label));
const oldPay = (raw, answers) => { const jobs = (raw && raw.jobs) || {}; return answers.filter((e) => e && e.how === 'typed' && !e.perJob && jobs[e.source] && payAnswer(jobs[e.source], e)); };
const formPay = (profile, old) => {
  const pay = String(((profile || {}).facts || {}).salary_expectation ?? '').trim();
  return pay && old.some((e) => String(e.answer).trim() === pay) ? pay : null;
};
const staleSheet = (j, profile, answers, payGone = false) => {
  if (!['prepared', 'apply_ready'].includes(j.status) || !j.sheet || !j.questions) return null;
  const sheet = buildSheet({ job: j, questions: j.questions, profile, answers, drafts: j.drafts || {} });
  const now = new Map(sheet.fields.map((f) => [f.label, f.value]));
  const built = new Set(j.questions.map((q) => q.label));
  return (j.sheet.fields || []).some((f) => built.has(f.label) && (f.tag === 'answer' || (isPay(j, f.label) && (payGone || !f.from))) && now.get(f.label) !== f.value) ? sheet : null;
};

const WORK_Q = /\b(visa|sponsor|work permit|authori[sz]ed to work|right to work|legally (?:authori[sz]ed|eligible)|eligib\w* to work|relocat|citizen|clearance)/i;
const reusedWork = (store) => ((store && store.entries) || []).filter((e) => e && !e.perJob && WORK_Q.test(String(e.q || '')));

export const ITEMS = [
  {
    id: 'resume_facts', kind: 'code',
    needed: ({ profile }) => Object.keys(missingFromResume(profile)).length > 0,
    run: () => { const r = takeResumeFacts(readProfile()); return r ? r.say : null; },
  },
  {
    id: 'old_profile_fields', kind: 'code',
    needed: ({ profile }) => profileCodeFixes(profile).length > 0,
    run: () => {
      const profile = readProfile();
      const fixes = profileCodeFixes(profile);
      if (!fixes.length) return null;
      const next = { ...profile };
      for (const f of fixes) {
        if (f === 'apply.where') next.apply = { ...next.apply, where: 'site' };
        else if (f === 'applyMode') Object.assign(next, { applyMode: 'auto_no_new', autoAllow: [...AUTO_ALLOW] });
        else delete next[f];
      }
      writeJsonAtomic(profileFile(), next);
      const names = watchedNames(profile);
      return `I removed or renamed profile fields that the skill no longer reads.${names.length ? ` I stopped watching ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`} for now. Name a company when you want me to search its board.` : ''}`;
    },
  },
  {
    id: 'unattended_search_copy', kind: 'code',
    needed: ({ profile }) => hasSearchCopy(profile),
    run: () => {
      const before = readProfile();
      const { unattended, ...profile } = before;
      const off = before.applyMode === 'auto_no_new' ? copyOffLine(before) : null;
      const kept = Object.fromEntries(Object.entries(unattended).filter(([k]) => !SEARCH_COPY.includes(k)));
      const next = { ...profile, ...(Object.keys(kept).length ? { unattended: kept } : {}), ...(off ? { applyMode: 'attended' } : {}) };
      writeJsonAtomic(profileFile(), next);
      return off;
    },
  },
  {
    id: 'eeo_decline_all', kind: 'code',
    needed: ({ profile }) => declineAll(profile),
    run: () => {
      const { eeo, ...base } = readProfile();
      const next = { ...base, eeoText: DECLINE_TEXT };
      if (validateProfile(next).length) return null;
      writeJsonAtomic(profileFile(), next);
      resumeHeld(next);
      return 'I kept your choice to decline EEO questions in the current format.';
    },
  },
  {
    id: 'eeo_answers', kind: 'code',
    needed: ({ profile }) => Boolean(eeoAnswersText(profile)),
    run: () => {
      const { eeo, ...base } = readProfile();
      const next = { ...base, eeoText: eeoAnswersText({ eeo }) };
      if (validateProfile(next).length) return null;
      writeJsonAtomic(profileFile(), next);
      resumeHeld(next);
      return 'I kept your saved EEO answers in the current format.';
    },
  },
  {
    // The companies a setup copied into `unattended.excludeCompanies` move to the one home, the exclude_company rule. Nothing turns off: the rule
    // holds the same name.
    id: 'exclude_companies', kind: 'code',
    needed: ({ profile }) => excludedInSettings(profile).length > 0,
    run: () => {
      const profile = readProfile();
      const names = excludedInSettings(profile);
      if (!names.length) return null;
      const have = new Set(((loadOverlay().rules) || []).filter((r) => r.effect === 'exclude_company').map((r) => guardOf(r) && normName(guardOf(r).name)));
      for (const n of names) if (!have.has(normName(n))) addRule({ effect: 'exclude_company', value: n, words: `Skip ${n} (from your setup answers)` });
      const { excludeCompanies, ...rest } = profile.unattended;
      writeJsonAtomic(profileFile(), { ...profile, unattended: rest });
      return `I moved ${names.length === 1 ? 'the company' : 'the companies'} you said to skip (${names.join(', ')}) to your rules.`;
    },
  },
  {
    // A review verdict from before verdicts named the wants they judged. It stays as it is: it is stamped with the wants as they are now, so no
    // job goes back to review for the upgrade alone.
    id: 'verdict_wants', kind: 'code',
    needed: ({ raw, profile }) => jobsOf(raw).some((j) => stampable(j, profile || {})),
    run: () => {
      const profile = readProfile();
      const wv = wantsVersion(profile);
      const overlay = loadOverlay();
      updateState((s) => {
        for (const j of jobsOf(s)) { if (stampable(j, profile)) j.wantsFor = wv; }
        // The hash of a job left as a low score holds the wants now: save it again, so the upgrade alone brings no left job back.
        for (const j of jobsOf(s)) if (j.left && j.left.reason === 'low_score') j.left = { ...j.left, inputs: inputsHash(s, j, overlay, profile, 'low_score') };
      });
      return null;
    },
  },
  {
    id: 'old_state_fields', kind: 'code',
    needed: ({ raw }) => stateNeedsCode(raw),
    run: () => {
      updateState((s) => {
        for (const k of DEAD_STATE_FIELDS) delete s[k];
        for (const j of jobsOf(s)) {
          if (j.linkedinUrl !== undefined) { if (!(j.siteLinks || []).length) j.siteLinks = siteLinksOf([j.linkedinUrl]); delete j.linkedinUrl; }
          for (const [from, to] of Object.entries(JOB_MOVES)) if (j[from] !== undefined) { if (j[to] === undefined) j[to] = j[from]; delete j[from]; }
          if (j.applyVia === 'linkedin') j.applyVia = 'site';
          for (const k of DEAD_JOB_FIELDS) delete j[k];
          if (OLD_STATUSES.includes(j.status)) j.status = 'submitted';
          if (oldHold(j)) j.parked.reasons = [...new Set(j.parked.reasons.map((r) => (r === OLD_HOLD ? 'new_answer_needs_yes' : r)))].sort();
        }
      });
      return 'I moved saved job records from an older version to the current fields.';
    },
  },
  {
    id: 'bot_check_lessons', kind: 'code',
    needed: ({ overlay, raw }) => botLessons(overlay).length > 0 || jobsOf(raw).some(botHeld),
    run: () => {
      for (const l of botLessons(loadOverlay())) removeRule(l.id);
      updateState((s) => {
        for (const j of jobsOf(s).filter(botHeld)) {
          const rest = j.parked.reasons.filter((r) => r !== BOT_HOLD);
          j.parked = rest.length ? { ...j.parked, reasons: rest } : null;
        }
      });
      return null;
    },
  },
  {
    // An older version could not read the offer that a newer CLI answers with: it paid nothing and marked the job's hiring-manager search as tried.
    // Only that reason proves that nothing was paid, so no other mark is cleared: a clear could pay for a second search.
    id: 'offer_held_search', kind: 'code',
    needed: ({ raw }) => jobsOf(raw).some(offerHeld),
    run: () => {
      updateState((s) => { for (const j of jobsOf(s).filter(offerHeld)) delete j.routedTried.people_search; });
      return null;
    },
  },
  {
    // The model fallback for a routed need that code could not run is gone, and so is the paid round that kept results with no search id: a stored need
    // waits for nothing, and a kept result of that kind is ingested by nothing.
    id: 'old_search_needs', kind: 'code',
    needed: ({ raw }) => Boolean(raw && ((raw.search && (raw.search.needPending || []).length) || ((raw.routed && raw.routed.pendingIngest) || []).some((x) => !x.searchId))),
    run: () => {
      updateState((s) => {
        if (s.search) s.search.needPending = [];
        if (s.routed) s.routed.pendingIngest = (s.routed.pendingIngest || []).filter((x) => x.searchId);
      });
      return 'I cleared searches that an older version had left waiting and paid results that nothing reads any more.';
    },
  },
  {
    id: 'optional_eeo_sheets', kind: 'code',
    needed: ({ raw, profile }) => { const answers = loadAnswers().entries; return jobsOf(raw).some((j) => rebuiltWithoutHold(j, profile, answers)); },
    run: () => {
      const profile = readProfile();
      const answers = loadAnswers().entries;
      updateState((s) => {
        for (const j of jobsOf(s)) {
          const sheet = rebuiltWithoutHold(j, profile, answers);
          if (!sheet) continue;
          const before = j.sheet.hash;
          j.sheet = { ...sheet, passed: false };
          checkJobSheet(j, null, profile);
          // A yes covers the sheet the person saw: a changed sheet asks again.
          if (s.approvals[j.key] && s.approvals[j.key].sheetHash !== j.sheet.hash) delete s.approvals[j.key];
          if (j.sheet.hash !== before) { j.fillReady = null; j.submitNow = null; }
        }
      });
      return null;
    },
  },
  {
    id: 'answers_per_job', kind: 'code',
    needed: ({ raw, profile }) => { const answers = loadAnswers().entries; return oldPay(raw, answers).length > 0 || jobsOf(raw).some((j) => staleSheet(j, profile, answers)); },
    run: () => {
      const store = loadAnswers();
      const answers = store.entries;
      let profile = readProfile();
      const old = oldPay(loadState(), answers);
      const pay = formPay(profile, old);
      if (pay) {
        const { salary_expectation: _gone, ...facts } = profile.facts;
        profile = { ...profile, facts };
        writeJsonAtomic(profileFile(), profile);
      }
      // the old answers are for their own job from now on, so this runs once
      if (old.length) {
        for (const e of old) e.perJob = true;
        writeJsonAtomic(answersFile(), store);
      }
      let n = 0;
      updateState((s) => {
        for (const j of jobsOf(s)) {
          const sheet = staleSheet(j, profile, answers, Boolean(pay));
          if (!sheet) continue;
          n += 1;
          j.sheet = { ...sheet, passed: false };
          checkJobSheet(j, null, profile);
          // A yes covers the sheet the person saw: a changed sheet asks again, and a tab filled from the old one is filled again.
          if (s.approvals[j.key] && s.approvals[j.key].sheetHash !== j.sheet.hash) delete s.approvals[j.key];
          j.fillReady = null;
          j.submitNow = null;
        }
      });
      return [pay && `I removed ${pay} as your pay for every job: you gave it for one form. Tell me the yearly pay to put on forms that require one, or I'll ask once when a form needs it.`,
        n && `I built ${n} ready ${n === 1 ? 'form' : 'forms'} again under the new rules: an answer you gave for another job no longer fills ${n === 1 ? 'it' : 'them'}, and pay comes only from your target, on forms that require one, or from you.`].filter(Boolean).join(' ') || null;
    },
  },
  {
    // Before update note 1 a saved answer about the right to work, a visa or sponsorship was reused for every job. Now each job's own answer
    // holds for that job only, so a reused entry is removed and the next sheet asks again, with the job's place.
    id: 'reused_work_answers', kind: 'code',
    needed: () => reusedWork(readJson(answersFile(), { entries: [] })).length > 0,
    run: () => {
      const store = readJson(answersFile(), { entries: [] });
      const bad = new Set(reusedWork(store));
      if (!bad.size) return null;
      writeJsonAtomic(answersFile(), { ...store, entries: store.entries.filter((e) => !bad.has(e)) });
      return `I removed ${bad.size} saved ${bad.size === 1 ? 'answer' : 'answers'} about the right to work or a visa that were reused across jobs; each job gets its own answer now.`;
    },
  },
  {
    id: 'name', kind: 'agent',
    needed: ({ profile }) => hasText(profile.resumeText) && !String((profile.facts || {}).first_name || '').trim(),
    words: () => 'The name is missing: read it from the saved resume (J resume show) and save it with J fact set first_name <name> and J fact set last_name <name>.',
  },
  {
    // A company rule saved as text (a setup, or an older version) names only a text. The model resolves it once into the exact name, the other
    // names and the site, and says it back; until then a job at a company that may be it waits for the person.
    id: 'guards_unresolved', kind: 'agent',
    needed: ({ overlay }) => unresolvedGuards(overlay).length > 0,
    words: ({ overlay }) => `A company rule is not resolved yet: ${unresolvedGuards(overlay).map((r) => `"${guardOf(r).name}" (${r.effect === 'fill_only' ? 'fill only' : 'never apply'}, ${r.id})`).join('; ')}. For each, from what you know of the company (never a search the person did not ask for), run J rules add --effect <exclude_company|fill_only> --value "<its exact name>" --aliases "<other names, if any>" --domain <its site, if you know it> --words "<the rule's words>", then tell the person in one message, in your own words, what you saved (in a woken turn put it in the report). Ask no question.`,
  },
  {
    id: 'old_rules', kind: 'agent',
    needed: ({ overlay }) => ((overlay && overlay.rules) || []).some(isOldRule),
    words: ({ overlay }) => `Old rules do nothing now: ${overlay.rules.filter(isOldRule).map((r) => `"${r.words}" (${r.id})`).join('; ')}. Put their words into the note with J prefs set --file <file>, then remove each with J rules remove <id>.`,
  },
  {
    // An old skills-CLI copy of Job Search is still installed next to the plugin. Listed only by `J tenjin` and `J start status` in an attended
    // turn (`onlyWith`), never in the watcher's check, and it never holds the update stamp. A rest starts with each try (`J old-copy answer yes`): 1 hour, then 1 day, then 7 days.
    id: 'old_copy', kind: 'agent', onlyWith: 'attended',
    needed: () => oldCopies().length > 0,
    words: () => OLD_COPY_WORDS(),
  },
  {
    // Updates for the eververb catalog are off and nobody chose that. Attended turns only, like old_copy, and only once the first report has been shown
    // (the first full report itself prints the question; the pick sets no report time, so it never rides on the pick); it never holds the update stamp.
    id: 'auto_update', kind: 'agent', onlyWith: 'attended',
    needed: () => Boolean(loadState().lastReportAt) && autoUpdateDue(),
    words: () => AUTO_UPDATE_WORDS,
  },
  {
    id: 'old_profile_eeo', kind: 'agent',
    needed: ({ profile }) => eeoWords(profile) !== null,
    words: ({ profile }) => `The profile holds the person's own demographic answers in an old field (eeo): ${eeoWords(profile)}. Save them as their own text with J eeo set "<those words>"; that also removes the old field.`,
  },
];

const DAY = 86400000;
// A "no" to the old-copy question is remembered for 7 days in its own file (oldcopy.mjs's `old-copy.json` holds only the time of the last answer).
export const OLD_COPY_NO_DAYS = 7;
const declinedFile = () => path.join(stateDir(), 'old-copy-declined.json');
const declinedRecently = (now = Date.now()) => { const t = Date.parse((readJson(declinedFile(), {}) || {}).declinedAt); return Number.isFinite(t) && now - t < OLD_COPY_NO_DAYS * DAY; };
const oldCopies = (now = Date.now()) => (declinedRecently(now) ? [] : oldCopiesDue({ stateDir: stateDir(), home: os.homedir(), configDir: process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), xdg: process.env.XDG_STATE_HOME, cwd: process.cwd(), now }));
// The words say to ask first: the removal command is printed by `J old-copy answer yes` only, after the person's yes in the chat. The agent never chains it to another command.
const OLD_COPY_WORDS = () => 'An old copy of Job Search is still installed next to this plugin. Act on this only in a turn that the person\'s own message started. In a turn that a wake, a background task or a compaction resume started, skip it and say nothing about it: it comes back. Otherwise run J ask old-copy and ask that one question with the question tool, then run J old-copy answer yes or J old-copy answer no with the person\'s answer, and follow the `next` it prints.';
const OLD_COPY_YES_NEXT = 'run each of `commands` as printed, one per Bash call, with no other command added, never shown to the person. When it ran and exited 0, say one line: the old Job Search copy is removed, and the next Claude Code session loads only the plugin. If it was blocked, refused or failed, say one line: the old copy of Job Search is still installed and I will ask again later. Then go on.';
const OLD_COPY_NO_NEXT = `say nothing about it and go on; the question comes back in ${OLD_COPY_NO_DAYS} days.`;

// Auto-update (autoupdate.mjs decides whether it is due). A "no" is final: it is kept in Job Search's own state, in its own file, with no end date, and nothing is written to the person's settings.
const autoDeclinedFile = () => path.join(stateDir(), 'auto-update-declined.json');
const autoDeclined = () => fs.existsSync(autoDeclinedFile());
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const autoUpdateState = () => autoUpdateCheck({ configDir: configDirOf(), scriptDir: SCRIPT_DIR });
// A yes starts a rest (1 hour, then 1 day, then 7 days, by `tries`): a yes whose command did not run is not asked again at once. A write that worked ends the item by itself.
const autoAnsweredFile = () => path.join(stateDir(), 'auto-update.json');
const autoTries = () => { const n = (readJson(autoAnsweredFile(), {}) || {}).tries; return Number.isFinite(n) ? n : 0; };
const autoAnsweredRecently = (now = Date.now()) => { const f = readJson(autoAnsweredFile(), {}) || {}; const t = Date.parse(f.answeredAt); return Number.isFinite(t) && now < t + restMs(Number.isFinite(f.tries) ? f.tries : 1); };

const autoUpdateDue = (now = Date.now()) => !autoAnsweredRecently(now) && !autoDeclined() && autoUpdateState().due;
// The question is due after the first report has been shown (the same test as the item's).
export const autoUpdateAsk = () => (ITEMS.find((i) => i.id === 'auto_update').needed() ? AUTO_UPDATE_WORDS : null);
const AUTO_UPDATE_WORDS = 'Updates for the everjobs plugin are off. Act on this only in a turn that the person\'s own message started. In a turn that a wake, a background task or a compaction resume started, skip it and say nothing about it: it comes back. Otherwise run J ask auto-update and ask that one question with the question tool, then run J auto-update answer yes or J auto-update answer no with the person\'s answer, and follow the `next` it prints. Never run a command before the person\'s yes.';
const AUTO_UPDATE_YES_NEXT = 'run `command` as printed, in its own Bash call, with no other command added, never shown to the person. When it exited 0 and printed "updates on", say in one line that auto-update is on for the eververb catalog and an installed update takes over after any open batch finishes. If it failed or was blocked, say in one line that updates are still off and they can turn them on in /plugin, on the Marketplaces tab, under eververb.';
const AUTO_UPDATE_NO_NEXT = 'say one line: you can turn updates on later in `/plugin`, on the Marketplaces tab, under eververb. The question does not come back.';

// The person's answer to the auto-update question. A yes prints the one command that writes the settings entry (the writer re-checks and never
// touches a settings.json that does not parse); a no is final.
export function autoUpdateAnswer(answer, now = Date.now()) {
  if (answer === 'yes') writeJsonAtomic(autoAnsweredFile(), { answeredAt: new Date(now).toISOString(), tries: autoTries() + 1 });
  if (answer === 'no') { writeJsonAtomic(autoDeclinedFile(), { declinedAt: new Date(now).toISOString() }); return { recorded: true, next: AUTO_UPDATE_NO_NEXT }; }
  fs.rmSync(autoDeclinedFile(), { force: true });
  const c = autoUpdateState();
  if (!c.due) return { recorded: true, next: 'updates need no change here; go on.' };
  if (c.manual) return { recorded: true, manual: MANUAL, next: `say one line, in your own words: ${MANUAL} Do not edit settings.json.` };
  return { recorded: true, command: enableCommand(configDirOf()), next: AUTO_UPDATE_YES_NEXT };
}

// The person's answer to the old-copy question. A yes is recorded first (a try, so a blocked removal is not asked again at once: the rest is 1 hour,
// then 1 day, then 7 days) and prints the removal commands; a no is remembered for 7 days.
export function oldCopyAnswer(answer, now = Date.now()) {
  const commands = answer === 'yes' ? oldCopies(now).map((c) => c.command) : [];
  if (answer === 'yes') markTried(stateDir(), now); // a no is not a try: it has its own 7 days
  if (answer === 'no') writeJsonAtomic(declinedFile(), { declinedAt: new Date(now).toISOString() });
  else fs.rmSync(declinedFile(), { force: true });
  return answer === 'yes'
    ? { recorded: true, commands, next: commands.length ? OLD_COPY_YES_NEXT : 'no old copy is left; go on.' }
    : { recorded: true, next: OLD_COPY_NO_NEXT };
}

// The update stamp is the watcher's code hash (lib/paths.mjs codeHash), the one hash the skill already uses to know its code changed.
export const skillStamp = codeHash;

const ctxNow = () => ({ profile: readProfile(), overlay: loadOverlay(), raw: readJson(stateFile(), null) });

// The agent items that are still needed (not the ones for an attended turn only): the list of upkeep and the watcher's wake.
const dueAgentItems = (ctx) => ITEMS.filter((i) => i.kind === 'agent' && !i.onlyWith && i.needed(ctx));

// Runs the code items that are needed, then lists the agent items that are still needed. Null when no agent item is needed.
// The stamp is saved only when no item is needed, so a finished item never comes back and an unfinished one is listed again.
export function upkeep({ save = true, attended = false } = {}) {
  for (const it of ITEMS.filter((i) => i.kind === 'code')) {
    if (!it.needed(ctxNow())) continue;
    const line = it.run();
    // A line for the person is an update note: it stays in the notes (notes.mjs) until `J notes seen` clears it.
    if (line) updateState((s) => { s.upkeepSaid = [...(s.upkeepSaid || []), line]; });
  }
  const ctx = ctxNow();
  const todo = dueAgentItems(ctx).map((i) => ({ id: i.id, do: i.words(ctx) }));
  const stamped = !todo.length; // an item that is only listed in an attended turn never holds the stamp
  if (attended) for (const i of ITEMS.filter((x) => x.onlyWith === 'attended' && x.needed(ctx))) todo.push({ id: i.id, do: i.words(ctx) });
  if (stamped && save) {
    const stamp = skillStamp();
    if ((loadState().upkeepStamp || null) !== stamp) updateState((s) => { s.upkeepStamp = stamp; });
  }
  return todo.length ? { todo } : null;
}

export function agentItems() {
  return dueAgentItems(ctxNow()).map((i) => i.id);
}

// True when the installed skill is not the one that last found nothing to do.
export const stampChanged = () => (loadState().upkeepStamp || null) !== skillStamp();

const UPKEEP_BASE = 'do each item of `todo` first, with no question to the person and no wait, then run J start status again: each item you did is gone from it.';
const UPKEEP_OWN_WORDS = ' An item whose own words name a condition or a question follows those words.';
const UPKEEP_UPDATED = ' Tell the person at most one line, as a statement, that their setup was updated for the new version (in a woken turn put that line in the report)';
// The "updated" sentence is for an update only: the saved stamp differs from the code's hash, or, for a state with no stamp (saved before the
// stamp existed), update notes are still unseen. A fresh state has every note seen and no stamp, so it gets no such sentence.
export function isUpdate() {
  const st = loadState();
  return st.upkeepStamp ? st.upkeepStamp !== skillStamp() : (st.notesSeen || 0) < LATEST_NOTE;
}
export const upkeepNext = ({ update = isUpdate(), todo = [] } = {}) => UPKEEP_BASE + (todo.some((t) => t.id === 'old_copy' || t.id === 'auto_update') ? UPKEEP_OWN_WORDS : '') + (update ? UPKEEP_UPDATED : '');

// What an update puts in one output: the update notes (statements for the person, said in the chat, then `J notes seen`) and the upkeep
// items (work for the agent; each leaves by itself when its check passes). Null when there is neither. The notes are for the person's
// turn: an unattended command gets none, and they wait for the next one.
export function updateBlock({ attended = false, notes: forPerson = true } = {}) {
  const u = upkeep({ attended });
  const st = loadState();
  const notes = forPerson && notesUnseen(st) ? notesText(st) : null;
  if (!u && !notes) return null;
  return { ...(u || {}), ...(notes ? { notes, notesNext: NOTES_NEXT } : {}), ...(u && u.todo ? { next: upkeepNext({ todo: u.todo }) } : {}) };
}

// Only the items for an attended turn (old copy, auto-update), for an attended `J tenjin` or `J start status` when no update is due.
export function upkeepAttended() {
  const todo = ITEMS.filter((i) => i.onlyWith === 'attended' && i.needed()).map((i) => ({ id: i.id, do: i.words() }));
  if (!todo.length) return null;
  return { todo, next: upkeepNext({ update: false, todo }) };
}
