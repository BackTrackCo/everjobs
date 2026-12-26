import { canonical } from './overlay.mjs';
import { sha, reviewStale } from './dedupe.mjs';
import { loadPrefs } from './prefs.mjs';
import { ACTIONS, sameWords } from './store.mjs';
import { placesOf, remoteOf } from './profile.mjs';

// What the review is shown about the person, in one place (`J review show`, the plan inputs and the send check all read it). The note is not in
// it: the review reads the note itself, and the note's version (`wantsRev`) moves only when a rewrite changes a want.
export const RESUME_EXCERPT = 1500;
export const roleOf = (profile = {}) => { const s = profile.search || {}; return { role: s.role || null, roleWords: [...(s.roleWords || []), ...(s.variants || [])] }; };
// How they apply, as far as the reader's answer turns on it: a form that waits for their yes and one they submit themselves are the same to it.
const APPLYING = { auto_no_new: 'automatic', open_only: 'never' };
export function reviewPerson(profile = {}) {
  const resume = String(profile.resumeText || '').trim();
  return { ...roleOf(profile), remote: remoteOf(profile) === true, freelance: profile.freelance || 'off', applying: APPLYING[profile.applyMode] || 'ask', places: placesOf(profile), resumeStart: resume ? resume.slice(0, RESUME_EXCERPT) : null };
}
// One version of what the review judged a job against: the hash of exactly that person block with the note's `wantsRev` in its place. A field
// added to the block later is in the version with no further change. A verdict saves it (`wantsFor`). Code acts on a verdict to send on its own,
// and to leave a job as a low score, only while its job text and this version are the ones it judged. Code never reads the words: the model that
// rewrites the note says whether a want changed (`J prefs set --wants changed|same`), and no word means changed.
export function wantsVersion(profile = {}) {
  const { applying, ...person } = reviewPerson(profile);
  return `${sha(canonical({ note: loadPrefs().wantsRev || 0, person })).slice(0, 12)}.${applying}`;
}
// A job with a verdict whose wants are not the current ones. A job with no verdict yet is not stale: it is not reviewed at all.
export const wantsStale = (job, version) => Boolean(job) && (typeof job.fit === 'number' || Boolean(job.mark)) && job.wantsFor !== version;
export const verdictStale = (job, profile, version = wantsVersion(profile)) => reviewStale(job) || wantsStale(job, version);
// Their word about one job (a pick, `J keep --for`, a yes taken back) is the last word while the answer was read with the wants they had
// when they said it (`saidFor`).
const wordStands = (job) => Boolean(job.saidFor) && sameWords(job.saidFor, job.wantsFor);
// What the person's words say to do with a job (store.mjs ACTIONS), read by every later step. A job they picked goes out, unless their note asks
// to see that kind of form first. After newer words, the more careful of the pick and the new answer counts.
export function actionOf(job) {
  const said = job.keptFor || (job.kept && job.action !== 'prepare' ? 'send' : null);
  if (said && (wordStands(job) || ACTIONS.indexOf(said) < ACTIONS.indexOf(job.action))) return said;
  return job.action || null;
}
// Whether they want this job's form at all: a job that is only shown or set aside takes no writer.
export const wantsForm = (job) => !['show', 'skip'].includes(actionOf(job));
