import path from 'node:path';
import { checkDraft, isWork, placeText } from './sheet.mjs';
import { fieldOf, labelKey } from './fields.mjs';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { withLock } from './store.mjs';

export const answersFile = () => path.join(stateDir(), 'answers.json');
const HOW = ['typed', 'approved'];

// The same question on two forms: the key of its label, and of the question it follows when it has one ("If yes, please explain" is another
// question after another parent).
export const questionKey = (f) => [f.parent, f.label].filter(Boolean).map(labelKey).join(' > ');

export const loadAnswers = () => readJson(answersFile(), { entries: [] });

// An entry: the question's key, the field it answers (`field`, for one job), the answer, how it was given, the date and the source application. An entry for one job holds for
// its source job only: it replaces only that job's answer, and no other job reuses it. That is every approved draft (an approval covers
// writing for one job, older approvals with no `perJob` mark too) and every answer saved with `perJob`.
const forOneJob = (e) => e.how === 'approved' || Boolean(e.perJob);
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
// The match rule: the same question, the same field type, a select answer still among the form's options,
// and text that fits the length limit. Anything else is new writing. `own` is this job's own answer (`job`: its key; `office`: not one given for another office): one given for it
// alone (for this very field when the entry names one), or, for a field whose answer depends on its job (`bound`), any answer given on it. `shared` is an answer that holds for every
// form, never for a bound field.
export function matchAnswer(field, entries, job = null, bound = false, office = null) {
  const q = questionKey(field);
  const fits = (e) => Boolean(e) && !(Array.isArray(field.options) && field.options.length && !field.options.includes(e.answer)) && !(field.maxLength && e.answer.length > field.maxLength);
  const same = entries.filter((x) => x.q === q && x.type === (field.type || 'input_text'));
  const mine = same.filter((x) => job !== null && x.source === job && (bound || forOneJob(x)) && (!x.field || x.field === field.id));
  const own = mine.findLast((x) => !x.office || !office || x.office === office);
  const shared = bound ? null : same.findLast((x) => !forOneJob(x));
  // A typed override can rule out a default even when it no longer fits the field.
  return { own: fits(own) ? own : null, shared: fits(shared) ? shared : null, typedHere: own?.how === 'typed', elsewhere: !own && mine.some((x) => x.how === 'typed') };
}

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

// The person's own answer to a work question is kept with the job's company and place (the work_answers fact), so the writer can answer the same
// question for the next job in that place. New words from them (`J fact set work_status`) replace these answers, on the forms too (dropWorkAnswers).
export function withWorkNote(profile, job, label, answer) {
  const line = `${label} (${[job.company, placeText(job)].filter(Boolean).join(', ')}): ${answer}`;
  const said = (profile.facts || {}).work_answers;
  return { ...profile, facts: { ...(profile.facts || {}), work_answers: said ? `${said}\n${line}` : line } };
}
export const dropWorkAnswers = (jobs) => withLock(() => {
  const work = new Set(Object.values(jobs).flatMap((j) => (j.questions || []).filter((q) => isWork(j, q)).map((q) => `${j.key} ${questionKey(q)}`)));
  const store = loadAnswers();
  const mapped = (e) => (((jobs[e.source] || {}).fieldMap || {})[e.field] || {}).source === 'work'; // a form whose page is gone has no questions
  writeJsonAtomic(answersFile(), { ...store, entries: store.entries.filter((e) => !work.has(`${e.source} ${e.q}`) && !mapped(e)) });
});
