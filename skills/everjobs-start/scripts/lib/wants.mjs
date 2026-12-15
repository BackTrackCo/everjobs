import { canonical } from './overlay.mjs';
import { sha, reviewStale } from './dedupe.mjs';
import { loadPrefs } from './prefs.mjs';
import { placesOf, remoteOf } from './profile.mjs';

// One version of what the person wants, as a review verdict judged it: the note (its `wantsRev`, which moves only when a rewrite changes a
// want), the places, the remote choice and the level words for sending on its own. A verdict saves it (`wantsFor`). Code acts on a verdict
// to send on its own, and to leave a job as a low score, only while its job text and this version are the ones it judged. Code never reads
// the words: the model that rewrites the note says whether a want changed (`J prefs set --wants changed|same`), and no word means changed.
export function wantsVersion(profile = {}) {
  const u = profile.unattended || {};
  const places = [...placesOf(profile)].map(String).sort();
  return sha(canonical({ note: loadPrefs().wantsRev || 0, places, remote: remoteOf(profile), levels: [...(u.excludeLevels || [])].map(String).sort() })).slice(0, 12);
}
// A job with a verdict whose wants are not the current ones. A job with no verdict yet is not stale: it is not reviewed at all.
export const wantsStale = (job, version) => Boolean(job) && (typeof job.fit === 'number' || Boolean(job.mark)) && job.wantsFor !== version;
export const verdictStale = (job, profile, version = wantsVersion(profile)) => reviewStale(job) || wantsStale(job, version);
