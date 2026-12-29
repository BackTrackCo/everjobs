import path from 'node:path';
import { checkDraft } from './message.mjs';
import { fieldOf, labelKey } from './fields.mjs';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { withLock } from './store.mjs';
import { placeText } from './sheet.mjs';

export const answersFile = () => path.join(stateDir(), 'answers.json');
const HOW = ['typed', 'approved'];

// The same question on two forms: the key of its label, and of the question it follows when it has one ("If yes, please explain" is another
// question after another parent).
export const questionKey = (f) => [f.parent, f.label].filter(Boolean).map(labelKey).join(' > ');

export const loadAnswers = () => readJson(answersFile(), { entries: [] });

// An entry: the question's key, the field it answers (`field`, for one job), the answer, how it was given, the date and the source application. An entry for one job holds for
// its source job only: it replaces only that job's answer, and no other job reuses it. That is every approved draft (an approval covers
// writing for one job, older approvals with no `perJob` mark too) and every answer saved with `perJob`. An answer for every job is read by the
// writer with each form; code fills nothing with it.
const forOneJob = (e) => e.how === 'approved' || Boolean(e.perJob);
export const forEveryJob = (e) => !forOneJob(e);
function putAnswer(store, { question, parent = null, field = null, answer, how, source = null, type = 'input_text', options = null, parts = null, perJob = false, office = null, now = Date.now() }) {
  if (!HOW.includes(how)) throw new Error('an answer is typed or approved');
  if (!String(answer).trim()) throw new Error('an empty answer is not saved');
  perJob = forOneJob({ how, perJob });
  const q = questionKey({ label: question, parent });
  store.entries = store.entries.filter((e) => !(e.q === q && e.type === type && forOneJob(e) === perJob && (!perJob || (e.source === source && (e.field || null) === field))));
  const entry = { q, ...(perJob && field ? { field } : {}), answer: String(answer), how, date: new Date(now).toISOString().slice(0, 10), source, type, options, ...(parts ? { parts } : {}), ...(perJob ? { perJob } : {}), ...(office ? { office } : {}) };
  store.entries.push(entry);
  return entry;
}
export function addAnswer(a) {
  return withLock(() => {
    const store = loadAnswers();
    const entry = putAnswer(store, a);
    writeJsonAtomic(answersFile(), store);
    return entry;
  });
}
// The answer that the person gave, or the text they approved, for this very field of this job, while the form can still take it. One given for
// another office of the job is not it.
export function ownAnswer(field, entries, job) {
  const q = questionKey(field);
  const fits = (e) => !(field.options?.length && !field.options.includes(e.answer)) && !(field.maxLength && e.answer.length > field.maxLength);
  return entries.findLast((e) => e.source === job.key && forOneJob(e) && e.q === q && e.type === (field.type || 'input_text') && (!e.field || e.field === field.id) && (!e.office || e.office === job.office) && fits(e)) || null;
}
// What the writer reads of the answers they gave for every job, each with the application they gave it on.
export const earlierAnswers = (state, entries = loadAnswers().entries) => entries.filter(forEveryJob).map((e) => { const j = (state.jobs || {})[e.source]; return { question: e.q, answer: e.answer, ...(j ? { givenFor: [j.company, placeText(j)].filter(Boolean).join(', ') } : {}) }; });

// The person approved the drafts, as they are or edited: each new-writing field becomes an earlier answer. Every draft is checked
// before any is saved.
export function approveWriting(job, profile, edits = {}, now = Date.now()) {
  const list = [];
  const edited = Object.fromEntries(Object.entries(edits).map(([ref, text]) => { const f = fieldOf(job, ref); if (!f) throw new Error(`this form has no field "${ref}"`); return [f.id, text]; }));
  for (const f of job.sheet.fields.filter((x) => x.tag === 'new_writing')) {
    const text = edited[f.id] !== undefined ? edited[f.id] : f.value;
    const q = (job.questions || []).find((x) => x.id === f.id) || {};
    const problems = checkDraft(text, { limit: q.maxLength, profile });
    if (problems.length) throw new Error(`${f.label}: ${problems.join(', ')}`);
    list.push({ question: f.label, parent: f.parent, field: f.id, answer: text, how: 'approved', source: job.key, office: job.office, type: q.type || 'input_text', options: q.options && q.options.length ? q.options : null, perJob: true, now });
  }
  return list.map((a) => addAnswer(a));
}
// The writer wrote these fields of the job again, as the person asked: what was saved for them before no longer fills them.
export function dropAnswers(job, ids) {
  return withLock(() => {
    const again = job.questions.filter((q) => ids.includes(q.id));
    const store = loadAnswers();
    store.entries = store.entries.filter((e) => !(e.source === job.key && forOneJob(e) && again.some((q) => (e.field ? e.field === q.id : e.q === questionKey(q)))));
    writeJsonAtomic(answersFile(), store);
  });
}
