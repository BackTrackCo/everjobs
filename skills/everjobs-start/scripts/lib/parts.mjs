// A field made of several controls (a month and a year dropdown, or a day, a month and a year) is one field with "type": "date" and
// "parts": [{"name", "options"}], each part with its own real option labels, word for word. The model gives the answer for each part
// as one of its options (checkParts checks it): code never reads a date out of the person's words.
const flat = (s) => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

// The problems of a list of fields (the questions of a form, or the live read): one line each, naming the field.
export function partsProblems(fields) {
  const problems = [];
  for (const f of Array.isArray(fields) ? fields : []) {
    if (!f || typeof f !== 'object') continue;
    const label = String(f.label || '');
    if (f.parts !== undefined && (!Array.isArray(f.parts) || !f.parts.length || f.parts.some((p) => !p || typeof p.name !== 'string' || !p.name.trim() || (p.options !== undefined && !Array.isArray(p.options))))) problems.push(`field "${label}" has parts that are not [{"name","options"}]: read it again with one named part for each control`);
  }
  return problems;
}

export const hasParts = (f) => Boolean(f && (f.type === 'date' || (Array.isArray(f.parts) && f.parts.length)));

// The answer, part by part: [{name, value}], each value one of that part's own options exactly as the form spells it. The model reads the
// person's words (a date in any form, any language) and gives each part its option, the way it maps any answer to a form's options. Code
// checks only that every part of the form has one value and that the value is one of its options: it never parses the words. Returns the
// parts as the form spells them, or null when a part has none or a value that is not an option.
export function checkParts(formParts, given) {
  if (!Array.isArray(formParts) || !formParts.length || !Array.isArray(given)) return null;
  const out = [];
  for (const p of formParts) {
    const mine = given.find((g) => g && flat(g.name) === flat(p.name));
    if (!mine || typeof mine.value !== 'string' || !mine.value.trim()) return null;
    const opts = Array.isArray(p.options) ? p.options.filter(Boolean).map(String) : [];
    const value = opts.length ? opts.find((o) => o === mine.value) || opts.find((o) => flat(o) === flat(mine.value)) : mine.value.trim();
    if (!value) return null;
    out.push({ name: p.name, value });
  }
  return out;
}
