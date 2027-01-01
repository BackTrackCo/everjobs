// Upkeep: one list of checks that find what an older setup still needs. Each check reads the profile, the state or the rules and decides every
// time, with no version number and no "first run" flag, so a finished item is never listed again. Code does the items that need no judgment and
// says so in one line; the agent does the items that need judgment (no question to the person, no wait, unless the item's own words say otherwise) and runs `J start status` again. With
// nothing needed, nothing is printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { codeHash, readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { loadState, normLabel, stateFile, updateState } from './store.mjs';
import { addRule, isOldRule, loadOverlay } from './overlay.mjs';
import { guardOf, isResolved } from './guards.mjs';
import { missingFromResume, takeResumeFacts } from './personal.mjs';
import { answersFile, dropAnswers, loadAnswers } from './answers.mjs';
import { unclearLabels, withIds } from './fields.mjs';
import { markUnknown } from './sends.mjs';
import { questionsUrl, siteLinksOf } from './platforms.mjs';
import { checkJobSheet } from './prepare.mjs';
import { buildSheet, placeText } from './sheet.mjs';
import { placesOf, readProfile, remoteOf, saveProfile } from './profile.mjs';
import { listWords } from './questions.mjs';
import { AUTO_ALLOW } from './modes.mjs';
import { LATEST_NOTE, NOTES_NEXT, notesText, notesUnseen } from './notes.mjs';
import { markTried, oldCopiesDue, restMs } from './oldcopy.mjs';
import { MANUAL, check as autoUpdateCheck, configDirOf, enableCommand } from './autoupdate.mjs';
import { onlyPaidWriter } from './money.mjs';

const PAID_WRITER_GONE = 'Better writing is no longer a paid extra: I now write your answers and intros myself. Texts already written stay as they are, and so does your eververb balance.';

const hasText = (v) => typeof v === 'string' ? v.trim().length > 0 : v !== null && v !== undefined && !(typeof v === 'object' && Object.keys(v).length === 0);

// Fields that older versions wrote to state.json, with no meaning now: code removes them.
const DEAD_STATE_FIELDS = ['found', 'removedBoards', 'watchTipShown', 'dropLines', 'uploads', 'signals'];
// A job record's LinkedIn-only fields, now the job-site fields; code moves them.
const JOB_MOVES = { linkedinShownAt: 'siteShownAt', linkedinAskedV: 'siteAskedV' };
const jobsOf = (raw) => Object.values((raw && raw.jobs) || {}).filter((j) => j && typeof j === 'object');
const excludedInSettings = (p) => (((p || {}).unattended || {}).excludeCompanies || []).map((x) => String(x).trim()).filter(Boolean);
const normName = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
const unresolvedGuards = (o) => ((o && o.rules) || []).filter((r) => ['exclude_company', 'fill_only'].includes(r.effect) && guardOf(r) && !isResolved(r));
// A job's due mark of the layoff check, its follow-up question and its own demographic answers, which are gone: nothing reads them.
const DEAD_JOB_FIELDS = ['layoffDue', 'followUpAsked', 'eeoAnswers'];
// The statuses after `submitted`, which are gone: a job in one of them is applied, so it is `submitted`.
const OLD_STATUSES = ['confirmed', 'interview', 'offer', 'rejected', 'withdrawn'];
const staleJobFields = (raw) => jobsOf(raw).some((j) => DEAD_JOB_FIELDS.some((k) => j[k] !== undefined) || j.linkedinUrl !== undefined || Object.keys(JOB_MOVES).some((k) => j[k] !== undefined) || j.applyVia === 'linkedin' || OLD_STATUSES.includes(j.status));
// Stops that older versions stored on a job: what they checked is the reader's answer now, or is asked with the form's yes.
const GONE_HOLDS = ['lesson_host_attended', 'writing_needs_yes', 'new_answer_needs_yes', 'sheet_changed_needs_new_yes', 'guard_near_match', 'lesson_company_attended', 'place_not_in_rules', 'level_excluded', 'score_below_rule', 'host_not_in_rules', 'eeo_missing'];
const goneHeld = (j) => ((j.parked && j.parked.reasons) || []).some((r) => GONE_HOLDS.includes(r));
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
  if (p && p.eeoSkipped !== undefined) fixes.push('eeoSkipped');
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
const hasSearchCopy = (p) => Boolean(p && p.unattended) && SEARCH_COPY.some((k) => p.unattended[k] !== undefined);
const samePlaces = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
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

// The person's own limits for sending automatically, as an older setup saved them. A lowest score of 0 and "any site" were written by that setup
// for everyone: they say nothing.
const oldLimits = (p) => {
  const u = (p || {}).unattended || {};
  return [
    u.minScore > 0 && `a score under ${u.minScore}`,
    (u.excludeLevels || []).length && `${listWords(u.excludeLevels.map((x) => `"${x}"`), 'or')} in the title`,
    (u.hosts || []).length && !u.hosts.includes('*') && `a site other than ${listWords(u.hosts, 'or')}`,
  ].filter(Boolean);
};

// The pay for forms was a fact, one number for every form.
const payFact = (profile) => String(((profile || {}).facts || {}).salary_expectation ?? '').trim();
// An answer that an older version kept for every form, beside the facts.
const forEveryForm = (e) => e.how === 'typed' && !e.perJob;
// A form from before each field had its own id: its answers, drafts and yeses are keyed by the label. They move to the ids, and the sheet
// is built again.
const LIVE = ['shortlisted', 'prepared', 'apply_ready'];
const noIds = (list) => (list || []).some((f) => f && !f.id);
const oldForm = (j) => LIVE.includes(j.status) && !j.unknownSend && (noIds(j.questions) || (Boolean(j.sheet) && noIds(j.sheet.fields)));
// A form that a version before `job.form` read: what filled each field (`fieldMap`) and our texts (`drafts`) were kept apart. The writer reads it
// once more; a text that has the person's yes stays, and so does the yes when the form comes back the same.
const oldRead = (j) => LIVE.includes(j.status) && !j.unknownSend && !j.mayAt && Boolean(j.fieldMap);
export const formsFromBefore = (raw) => jobsOf(raw).some((j) => oldForm(j) || oldRead(j));
function moveForm(s, j) {
  const read = Object.keys(j.fieldMap || {}).length > 0;
  for (const k of ['fieldMap', 'drafts', 'mappedAt']) delete j[k];
  if (!read) return;
  const ours = s.approvals[j.key] ? ((j.sheet || {}).fields || []).filter((f) => f.tag === 'new_writing') : [];
  j.form = Object.fromEntries(ours.map((f) => [f.id, { from: 'wrote', answer: f.value, yes: j.office || '' }]));
  j.readFrom = { before: true };
}
const said = (sheet) => JSON.stringify((sheet.fields || []).map((f) => [f.label, f.value]));
// Past its last check with no result, on a form that nobody read back, or filled with other answers in an open tab, which the person may have
// submitted: it stays as it was and is never sent again on its own. It is upgraded as the others once the person says that it did not go out.
function upgradeForm(s, j, profile, answers) {
  const was = structuredClone(j);
  if (!j.mayAt) rebuildForm(s, j, profile, answers);
  if (!was.mayAt && (!was.fillReady || j.fillReady)) return;
  for (const k of Object.keys(j)) delete j[k];
  markUnknown(Object.assign(j, was, { mayAt: was.mayAt || was.fillReady.at }));
}
function rebuildForm(s, j, profile, answers) {
  delete s.approvals[j.key];
  Object.assign(j, { inFlight: null, submitNow: null, approvalShown: null });
  delete j.readbackBad;
  delete j.readbackTries;
  // Two fields with one label shared one answer. The board gives each its own id, so its form is read again.
  if (unclearLabels(j.questions).length && questionsUrl(j)) {
    Object.assign(j, { questions: null, sheet: null, fillReady: null, status: 'shortlisted' });
    delete j.questionsTried;
    return;
  }
  j.questions = withIds(j.questions || []);
  const byField = (m, key) => Object.fromEntries(j.questions.filter((q) => m && m[key(q.label)] !== undefined).map((q) => [q.id, m[key(q.label)]]));
  for (const k of ['acks', 'declined']) if (j[k]) j[k] = byField(j[k], normLabel);
  moveForm(s, j);
  if (!j.sheet) return;
  const filled = said(j.sheet);
  j.sheet = { ...buildSheet({ job: j, questions: j.questions, profile, answers }), passed: false };
  if (j.status !== 'shortlisted' || j.sheet.readAgain) checkJobSheet(j, null, profile);
  if (said(j.sheet) !== filled) j.fillReady = null;
}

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
      let names = [];
      const saved = saveProfile((profile) => {
        const fixes = profileCodeFixes(profile);
        if (!fixes.length) return null;
        names = watchedNames(profile);
        const next = { ...profile };
        for (const f of fixes) {
          if (f === 'apply.where') next.apply = { ...next.apply, where: 'site' };
          else if (f === 'applyMode') Object.assign(next, { applyMode: 'auto_no_new', autoAllow: [...AUTO_ALLOW] });
          else delete next[f];
        }
        return next;
      });
      if (!saved) return null;
      return `I removed or renamed profile fields that the skill no longer reads.${names.length ? ` I stopped watching ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`} for now. Name a company when you want me to search its board.` : ''}`;
    },
  },
  {
    id: 'unattended_search_copy', kind: 'code',
    needed: ({ profile }) => hasSearchCopy(profile),
    run: () => {
      let off = null;
      saveProfile((before) => {
        if (!hasSearchCopy(before)) return null;
        const { unattended, ...profile } = before;
        off = before.applyMode === 'auto_no_new' ? copyOffLine(before) : null;
        const kept = Object.fromEntries(Object.entries(unattended).filter(([k]) => !SEARCH_COPY.includes(k)));
        return { ...profile, ...(Object.keys(kept).length ? { unattended: kept } : {}), ...(off ? { applyMode: 'attended' } : {}) };
      });
      return off;
    },
  },
  {
    id: 'eeo_decline_all', kind: 'code',
    needed: ({ profile }) => declineAll(profile),
    run: () => {
      if (!saveProfile((cur) => { const { eeo, ...rest } = cur; return declineAll(cur) ? { ...rest, eeoText: DECLINE_TEXT } : null; })) return null;
      return 'I kept your choice to decline EEO questions in the current format.';
    },
  },
  {
    id: 'eeo_answers', kind: 'code',
    needed: ({ profile }) => Boolean(eeoAnswersText(profile)),
    run: () => {
      if (!saveProfile((cur) => { const { eeo, ...rest } = cur; const eeoText = eeoAnswersText(cur); return eeoText ? { ...rest, eeoText } : null; })) return null;
      return 'I kept your saved EEO answers in the current format.';
    },
  },
  {
    // The companies a setup copied into `unattended.excludeCompanies` move to the one home, the exclude_company rule. Nothing turns off: the rule
    // holds the same name.
    id: 'exclude_companies', kind: 'code',
    needed: ({ profile }) => excludedInSettings(profile).length > 0,
    run: () => {
      const names = excludedInSettings(readProfile());
      if (!names.length) return null;
      const have = new Set(((loadOverlay().rules) || []).filter((r) => r.effect === 'exclude_company').map((r) => guardOf(r) && normName(guardOf(r).name)));
      for (const n of names) if (!have.has(normName(n))) addRule({ effect: 'exclude_company', value: n, words: `Skip ${n} (from your setup answers)` });
      saveProfile((profile) => { const { excludeCompanies, ...rest } = profile.unattended || {}; return { ...profile, unattended: rest }; });
      return `I moved ${names.length === 1 ? 'the company' : 'the companies'} you said to skip (${names.join(', ')}) to your rules.`;
    },
  },
  {
    // Intro emails that go out on their own keep the lowest score. The old settings go once they hold no limit of the person.
    id: 'unattended_settings', kind: 'code',
    needed: ({ profile: p }) => Boolean(p.unattended) && (!oldLimits(p).length || (p.unattended.minScore > 0 && p.emailMinScore === undefined)),
    run: () => {
      saveProfile(({ unattended: u, ...p }) => ({ ...p, ...(u.minScore > 0 ? { emailMinScore: u.minScore } : {}), ...(oldLimits({ unattended: u }).length ? { unattended: u } : {}) }));
      return null;
    },
  },
  {
    id: 'old_limits', kind: 'agent',
    needed: ({ profile }) => oldLimits(profile).length > 0,
    words: ({ profile }) => `Sending automatically no longer uses the person's old limits: ${oldLimits(profile).join('; ')}. Put them into the note with J prefs set --file <file>, then remove them with J profile set '{"unattended": null}'.`,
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
        }
      });
      return 'I moved saved job records from an older version to the current fields.';
    },
  },
  {
    id: 'gone_holds', kind: 'code',
    needed: ({ raw }) => jobsOf(raw).some(goneHeld),
    run: () => {
      updateState((s) => {
        for (const j of jobsOf(s).filter(goneHeld)) {
          const rest = j.parked.reasons.filter((r) => !GONE_HOLDS.includes(r));
          j.parked = rest.length ? { ...j.parked, reasons: rest } : null;
        }
      });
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
    // The paid writer is gone: the Opus writer writes, as before for everyone with the extra off. A saved pick of it goes, with a payment that
    // was under way for it alone, and the person who had it on hears that once. Its past spend stays in the paid calls.
    id: 'paid_writer', kind: 'code',
    needed: ({ raw }) => Boolean(raw && raw.money && (raw.money.features || []).includes('writing')),
    run: () => {
      updateState((s) => {
        if (onlyPaidWriter(s)) s.tenjinSetup = null;
        s.money = { ...s.money, features: s.money.features.filter((f) => f !== 'writing') };
      });
      return PAID_WRITER_GONE;
    },
  },
  {
    // What the person said has one home, the facts: the old answers join them as they are, each named by its question and the form that asked it.
    id: 'old_answers', kind: 'code',
    needed: () => loadAnswers().entries.some(forEveryForm),
    run: () => {
      const { entries, ...store } = loadAnswers();
      const { jobs } = loadState();
      const said = Object.fromEntries(entries.filter(forEveryForm).map((e) => [jobs[e.source] ? `${e.q} (on the form of ${jobs[e.source].company}, ${placeText(jobs[e.source])})` : e.q, e.answer]));
      saveProfile((cur) => ({ ...cur, facts: { ...said, ...cur.facts } }));
      writeJsonAtomic(answersFile(), { ...store, entries: entries.filter((e) => !forEveryForm(e)) });
      return null;
    },
  },
  {
    id: 'old_pay', kind: 'agent',
    needed: ({ profile }) => Boolean(payFact(profile)),
    words: ({ profile }) => `The pay for forms is an old saved fact: ${payFact(profile)}, by the year. Put the pay they want into the note with J prefs set --file <file>, then remove the fact with J fact unset salary_expectation.`,
  },
  {
    // Forms from before each field had its own id. Every live form is built again, so an old yes covers nothing and a half-filled tab is
    // filled again; a form filled and left in its tab waits for the person's word.
    id: 'forms', kind: 'code',
    needed: ({ raw }) => formsFromBefore(raw),
    run: () => {
      // An older version kept an answer about the right to work beside the person's words. The writer reads it in their words.
      for (const j of jobsOf(loadState()).filter((x) => oldRead(x) && x.questions)) dropAnswers(j, Object.keys(j.fieldMap).filter((id) => j.fieldMap[id].source === 'work'));
      const { entries } = loadAnswers();
      const n = updateState((s) => {
        const profile = readProfile();
        const forms = jobsOf(s).filter(oldForm);
        const yeses = forms.filter((j) => s.approvals[j.key] && !j.mayAt).length;
        for (const j of forms) upgradeForm(s, j, profile, entries);
        for (const j of jobsOf(s).filter(oldRead)) moveForm(s, j);
        for (const p of (s.roundParts || {}).issued || []) for (const x of (p.work || {}).sheets || []) for (const k of ['fields', 'map']) x[k] = withIds(x[k], (s.jobs[x.key] || {}).questions || []);
        return yeses;
      });
      return n ? `I built the forms that wait to go out again, with a stricter last check. ${n === 1 ? 'One you had said yes to needs' : `${n} you had said yes to need`} your yes again.` : null;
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
