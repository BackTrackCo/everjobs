import path from 'node:path';
import { checkDraft } from './message.mjs';
import { fieldOf, labelKey, questionKey } from './fields.mjs';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { withLock } from './store.mjs';
import { optionOf } from './sheet.mjs';
import { checkParts } from './parts.mjs';

export const answersFile = () => path.join(stateDir(), 'answers.json');
const HOW = ['typed', 'approved'];

export const loadAnswers = () => readJson(answersFile(), { entries: [] });

// An entry: the question's key, the field it answers, the answer, how it was given (typed, or a text of ours they approved), the date and its job.
// It holds for that job only. What the person says about themselves is a fact or the note, which the writer reads whole with every form.
function putAnswer(store, { question, parent = null, field = null, answer, picks = null, how, source, type = 'input_text', options = null, parts = null, office = null, now = Date.now() }) {
  if (!HOW.includes(how)) throw new Error('an answer is typed or approved');
  if (!String(answer).trim()) throw new Error('an empty answer is not saved');
  const q = questionKey({ label: question, parent });
  store.entries = store.entries.filter((e) => !(e.q === q && e.type === type && e.source === source && (e.field || null) === field));
  const entry = { q, ...(field ? { field } : {}), answer: String(answer), ...(picks ? { picks } : {}), how, perJob: true, date: new Date(now).toISOString().slice(0, 10), source, type, options, ...(parts ? { parts } : {}), ...(office ? { office } : {}) };
  store.entries.push(entry);
  return entry;
}
// An answer as the form takes it: its own options word for word, a value for each part, or the words. Null when the form cannot take it.
export function answerFor(q, said) {
  if (q.parts?.length) { const parts = checkParts(q.parts, said); return parts && { answer: parts.map((p) => p.value).join(' '), parts }; }
  if (!q.options?.length) return q.maxLength && String(said).length > q.maxLength ? null : { answer: String(said) };
  const answer = optionOf(q, said);
  return answer ? { answer, ...(Array.isArray(said) ? { picks: said } : {}) } : null;
}
// What the form does take, for the model whose answer it could not.
export const takes = (q) => q.parts || (q.options?.length ? q.options : `at most ${q.maxLength} characters`);
export function addAnswer(a) {
  return withLock(() => {
    const store = loadAnswers();
    const entry = putAnswer(store, a);
    writeJsonAtomic(answersFile(), store);
    return entry;
  });
}
// Whether an answer was given for this very field: the same control with the same words, whatever question a read puts before it, or the same
// question when the form asks it once.
const isFor = (e, field, job) => e.source === job.key && (e.field === field.id ? `> ${e.q}`.endsWith(`> ${labelKey(field.label)}`) : e.q === questionKey(field) && (!e.field || (job.questions || []).filter((q) => questionKey(q) === e.q).length < 2));
// The answer that the person gave, or the text they approved, for this field, while the form can still take it. One given for another office of the
// job is not it.
export function ownAnswer(field, entries, job) {
  const fits = (e) => !(field.options?.length && optionOf(field, e.picks || e.answer) !== e.answer) && !(field.maxLength && e.answer.length > field.maxLength);
  return entries.findLast((e) => isFor(e, field, job) && (!e.office || e.office === job.office) && fits(e)) || null;
}

// The person approved the drafts, as they are or edited: each new-writing field becomes an earlier answer. Every draft is checked
// before any is saved.
export function approveWriting(job, profile, edits = {}, now = Date.now()) {
  const list = [];
  const edited = Object.fromEntries(Object.entries(edits).map(([ref, text]) => { const f = fieldOf(job, ref); if (!f) throw new Error(`this form has no field "${ref}"`); return [f.id, text]; }));
  for (const f of job.sheet.fields.filter((x) => x.tag === 'new_writing')) {
    const text = edited[f.id] !== undefined ? edited[f.id] : f.value;
    const q = (job.questions || []).find((x) => x.id === f.id) || {};
    const problems = checkDraft(text, { limit: q.maxLength });
    if (problems.length) throw new Error(`${f.label}: ${problems.join(', ')}`);
    list.push({ question: f.label, parent: f.parent, field: f.id, answer: text, how: 'approved', source: job.key, office: job.office, type: q.type || 'input_text', options: q.options && q.options.length ? q.options : null, now });
  }
  return list.map((a) => addAnswer(a));
}
// The writer wrote these fields of the job again, as the person asked: what was saved for them before no longer fills them.
export function dropAnswers(job, ids) {
  return withLock(() => {
    const again = job.questions.filter((q) => ids.includes(q.id));
    const store = loadAnswers();
    store.entries = store.entries.filter((e) => !again.some((q) => isFor(e, q, job)));
    writeJsonAtomic(answersFile(), store);
  });
}
