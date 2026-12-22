import path from 'node:path';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { withLock } from './store.mjs';

// The person's note: what they want and what they refuse, in a few plain sentences. The check reads it with each job (`J review
// show`), so a want or a refusal changes the marks with no new code rule. Code stores it with dated old versions and refuses a
// note that is too long; it never reads the words.
export const NOTE_WORD_CAP = 200;
const KEEP_VERSIONS = 50;
export const prefsFile = () => path.join(stateDir(), 'prefs.json');
export const wordCount = (text) => String(text || '').trim().split(/\s+/).filter(Boolean).length;
const empty = () => ({ note: '', updatedAt: null, history: [], wantsRev: 0 });

export function loadPrefs() {
  const p = readJson(prefsFile(), null);
  return p && typeof p === 'object' ? { ...empty(), ...p } : empty();
}
export const noteOf = () => loadPrefs().note;

// `wants`: the word of the model that rewrote the note. "changed" or no word means a want changed, so the verdicts go stale; "same" means
// the rewrite only reworded or added notes that are not a want, so they stay. Code cannot tell that from the text.
export const WANTS_WORDS = ['changed', 'same'];
export function setNote(text, now = Date.now(), wants) {
  if (wants !== undefined && !WANTS_WORDS.includes(wants)) throw new Error('wants is "changed" (a want changed) or "same" (the rewrite changed no want)');
  const note = String(text || '').trim();
  if (!note) throw new Error('the note is empty: write what the person wants and refuses, in a few sentences');
  const words = wordCount(note);
  if (words > NOTE_WORD_CAP) throw new Error(`the note has ${words} words and the most is ${NOTE_WORD_CAP}: shorten it, and keep the old note as it is (it was not changed)`);
  return withLock(() => {
    const prev = loadPrefs();
    if (prev.note === note) return { saved: false, unchanged: true, words };
    const at = new Date(now).toISOString();
    const history = prev.note ? [...prev.history, { note: prev.note, at: prev.updatedAt, replacedAt: at }].slice(-KEEP_VERSIONS) : prev.history;
    const wantsRev = (prev.wantsRev || 0) + (wants === 'same' && prev.note ? 0 : 1);
    writeJsonAtomic(prefsFile(), { note, updatedAt: at, history, wantsRev });
    return { saved: true, words, versions: history.length + 1, wantsChanged: wantsRev !== (prev.wantsRev || 0) };
  });
}

// One line the person gave to a question of the skill (the pay they want), added to the note as they said it. It is no change of a want, and the
// word cap is for the rewrite: an answer is never refused for the length of the note. It goes last, or after the line that has the words `after`.
export function addToNote(line, { after = null, now = Date.now() } = {}) {
  return withLock(() => {
    const prev = loadPrefs();
    const at = new Date(now).toISOString();
    const history = prev.note ? [...prev.history, { note: prev.note, at: prev.updatedAt, replacedAt: at }].slice(-KEEP_VERSIONS) : prev.history;
    const lines = prev.note ? prev.note.split('\n') : [];
    const beside = after ? lines.findIndex((l) => l.normalize('NFKC').replace(/\s+/g, ' ').includes(after)) : -1;
    lines.splice(beside < 0 ? lines.length : beside + 1, 0, line);
    writeJsonAtomic(prefsFile(), { ...prev, note: lines.join('\n'), updatedAt: at, history });
  });
}

// The current note, then each older version, newest first.
export function noteHistory() {
  const p = loadPrefs();
  return [...(p.note ? [{ note: p.note, at: p.updatedAt, current: true }] : []), ...[...p.history].reverse().map((h) => ({ note: h.note, at: h.at, replacedAt: h.replacedAt }))];
}
