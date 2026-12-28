import { canonical } from './overlay.mjs';
import { sha, reviewStale } from './dedupe.mjs';
import { loadPrefs } from './prefs.mjs';
import { placesOf, remoteOf } from './profile.mjs';

// What the review is shown about the person, in one place (`J review show`, the plan inputs and the send check all read it). The note is not in
// it: the review reads the note itself, and the note's version (`wantsRev`) moves only when a rewrite changes a want.
export const roleOf = (profile = {}) => { const s = profile.search || {}; return { role: s.role || null, roleWords: [...(s.roleWords || []), ...(s.variants || [])] }; };
// How they apply, as far as the reader's answer turns on it: a form that waits for their yes and one they submit themselves are the same to it.
const APPLYING = { auto_no_new: 'automatic', open_only: 'never' };
export function reviewPerson(profile = {}) {
  return { ...roleOf(profile), remote: remoteOf(profile), freelance: profile.freelance || null, applying: APPLYING[profile.applyMode] || 'ask', places: placesOf(profile), facts: profile.facts || {}, resume: String(profile.resumeText || '').trim() || null };
}
// One version of what the review judged a job against: the hash of that person block with the note's `wantsRev` in its place. Of the saved facts
// only where they live and their words on the right to work are in it: each form they answer saves more facts, and that must not send every job back to be read again. A verdict saves it (`wantsFor`). Code sends
// on a verdict only while its job text and this version are the ones it judged. Code never reads the words: the model that rewrites the note
// says whether a want changed (`J prefs set --wants changed|same`), and no word means changed.
export function wantsVersion(profile = {}) {
  const { facts, ...person } = reviewPerson(profile);
  return sha(canonical({ note: loadPrefs().wantsRev || 0, person: { ...person, location: facts.location || null, work: facts.work_status || null } })).slice(0, 12);
}
// A job with a verdict whose wants are not the current ones. A job with no verdict yet is not stale: it is not reviewed at all.
export const wantsStale = (job, version) => Boolean(job) && (typeof job.fit === 'number' || Boolean(job.mark)) && job.wantsFor !== version;
export const verdictStale = (job, profile, version = wantsVersion(profile)) => reviewStale(job) || wantsStale(job, version);
// Whether this job's form is written: they picked the job (`kept`), or the reader's answer (store.mjs ACTIONS) asks for its form. Never when
// they only want to find jobs.
export const wantsForm = (job, profile = {}) => profile.applyMode !== 'open_only' && (job.kept === true || !['show', 'skip'].includes(job.action));
export const notForThem = (job) => job.action === 'skip' && !job.kept;
