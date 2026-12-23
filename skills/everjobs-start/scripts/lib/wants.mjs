import { canonical } from './overlay.mjs';
import { sha, reviewStale } from './dedupe.mjs';
import { loadPrefs } from './prefs.mjs';
import { placesOf, remoteOf } from './profile.mjs';

// What the review is shown about the person, in one place (`J review show`, the plan inputs and the send check all read it). The note is not in
// it: the review reads the note itself, and the note's version (`wantsRev`) moves only when a rewrite changes a want.
export const RESUME_EXCERPT = 1500;
export const roleOf = (profile = {}) => { const s = profile.search || {}; return { role: s.role || null, roleWords: [...(s.roleWords || []), ...(s.variants || [])] }; };
export function reviewPerson(profile = {}) {
  const resume = String(profile.resumeText || '').trim();
  return { ...roleOf(profile), remote: remoteOf(profile) === true, freelance: profile.freelance || 'off', automatic: profile.applyMode === 'auto_no_new', places: placesOf(profile), resumeStart: resume ? resume.slice(0, RESUME_EXCERPT) : null };
}
// One version of what the review judged a job against: the hash of exactly that person block with the note's `wantsRev` in its place. A field
// added to the block later is in the version with no further change. A verdict saves it (`wantsFor`). Code acts on a verdict to send on its own,
// and to leave a job as a low score, only while its job text and this version are the ones it judged. Code never reads the words: the model that
// rewrites the note says whether a want changed (`J prefs set --wants changed|same`), and no word means changed.
export function wantsVersion(profile = {}) {
  return sha(canonical({ note: loadPrefs().wantsRev || 0, person: reviewPerson(profile) })).slice(0, 12);
}
// A job with a verdict whose wants are not the current ones. A job with no verdict yet is not stale: it is not reviewed at all.
export const wantsStale = (job, version) => Boolean(job) && (typeof job.fit === 'number' || Boolean(job.mark)) && job.wantsFor !== version;
export const verdictStale = (job, profile, version = wantsVersion(profile)) => reviewStale(job) || wantsStale(job, version);
// Whether the person's words ask for this job's form, as the reader answered: a job that is only shown or set aside takes no writer. A job they
// picked is their own word. A job read before the reader gave an action has none, and the old floor alone decides (`underFloor`).
export const wantsForm = (job) => job.kept === true || !job.action || ['prepare', 'send'].includes(job.action);
