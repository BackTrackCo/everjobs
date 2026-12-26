// The one identity of a form field, from the first read of a form through the sheet, the drafts, the fill and the read-back. A field's
// `id` is the site's own id for the control when the page gives one, else its position at the first read (`pos-3`). Two fields can have
// the same label ("If yes, please explain"), so a label never names a field where values are kept or compared.

// The one key of a field label: compatible characters made equal, lower case, the form's own "(required)", "(optional)" and "*" and the end
// punctuation dropped. Every other sign stays: "C++" and "C#" are two questions.
export const labelKey = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\((?:required|optional)\)|\*/g, ' ').replace(/\s+/g, ' ').trim().replace(/[\s?!.:;,]+$/g, '');

// The page script (references/read-form.js) gives a text over 1,000 characters in pieces and more than 100 options in groups of 100, because the
// browser tool cuts anything longer. This is the one place that puts them together, for every read of a form: the first, the live check and the last.
const joined = (v) => (Array.isArray(v) && v.length > 1 && v.slice(0, -1).every((p) => String(p).length === 1000) ? v.join('') : v);
const ungrouped = (o) => (o.length > 1 && o.every(Array.isArray) && o[0].length === 100 ? o.flat() : o).map(joined);
export const wholeFields = (list) => (Array.isArray(list) ? list : []).filter((f) => f && typeof f === 'object')
  .map((f) => ({ ...f, label: joined(f.label), ...(Array.isArray(f.options) ? { options: ungrouped(f.options) } : {}), ...('value' in f ? { value: joined(f.value) } : {}) }));

const POSITION = /^pos-(\d+)$/;
const siteId = (f) => { const id = String((f && f.id) ?? '').trim(); return id && !POSITION.test(id) ? id : null; };
const sameLabel = (list, label) => { const k = labelKey(label); return (list || []).filter((x) => labelKey(x.label) === k); };

// The stored field that a newly read one is: the one with its label, or, when several share the label, the one with its site id. Null when
// it is none of them, or when the page does not say which.
export function matchField(field, known, list) {
  const mine = sameLabel(known, field.label);
  if (mine.length === 1 && sameLabel(list, field.label).length === 1) return mine[0];
  const id = siteId(field);
  return (id && mine.find((x) => x.id === id)) || null;
}

// A list of fields with an id on each. A field that `known` holds already keeps its id, so a second read never moves an answer to another
// field. A site id that two fields of the list share is no id.
export function withIds(list, known = []) {
  const fields = (list || []).filter(Boolean);
  const own = fields.map((f) => f.id).filter(Boolean);
  if (!known.length && own.length === fields.length && new Set(own).size === own.length) return fields;
  const taken = new Set(known.map((k) => k.id));
  let last = Math.max(0, ...known.map((k) => Number((POSITION.exec(k.id || '') || [])[1] || 0)));
  return fields.map((f) => {
    const was = matchField(f, known, fields);
    const id = siteId(f);
    const free = id && !taken.has(id) && fields.filter((x) => siteId(x) === id).length === 1;
    return { ...f, id: was ? was.id : free ? id : `pos-${(last += 1)}` };
  });
}

// The labels that two or more fields share while the page gives at least one of them no id: nobody can tell which answer goes where.
export const unclearLabels = (list) => [...new Set((list || []).filter((f) => f && !siteId(f) && sameLabel(list, f.label).length > 1).map((f) => f.label))];

// Every field a job knows: its questions, and what its sheet holds or still asks (a field found only on the live form).
export function fieldsOf(job) {
  const s = (job && job.sheet) || {};
  const all = [...((job && job.questions) || []), ...(s.fields || []), ...(s.unanswered || []), ...(s.eeoFields || [])];
  return [...new Map(all.filter((f) => f && f.id).map((f) => [f.id, f]).reverse()).values()].reverse();
}
// The field that an id or a label names. A label that two fields share is refused: the id says which one.
export function fieldOf(job, ref) {
  const all = fieldsOf(job);
  const hit = all.find((f) => f.id === ref);
  if (hit) return hit;
  const same = sameLabel(all, ref);
  if (same.length > 1) throw new Error(`more than one field of this form is called "${ref}". Give the id of the one you mean: ${same.map((f) => `${f.id}${f.parent ? ` (after "${f.parent}")` : ''}`).join(', ')}`);
  return same[0] || null;
}
// A field that a sheet asks and the job's questions lack (a sheet an older version built) joins them once the person answers it, so its id,
// and the answer kept under it, stay with it when the form is read again.
export function keepField(job, f) {
  if (!(job.questions ||= []).some((q) => q.id === f.id)) job.questions.push({ id: f.id, label: f.label, required: f.required !== false, type: f.type, options: f.options || [] });
}
// Values a model or a page gives for a list of fields, keyed by the id, or by the label when just one of them has it. A name that is none
// of them, or that two share, gives nothing.
export function byId(given, list) {
  const out = {};
  for (const [ref, v] of Object.entries(given && typeof given === 'object' ? given : {})) {
    const same = sameLabel(list, ref);
    const f = (list || []).find((x) => x.id === ref) || (same.length === 1 ? same[0] : null);
    if (f) out[f.id] = v;
  }
  return out;
}
// A field's question as a person reads it.
export const askedAs = (f) => (f.parent ? `${f.label} (after "${f.parent}")` : f.label);
