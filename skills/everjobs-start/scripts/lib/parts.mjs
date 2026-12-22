// A field made of several controls (a month and a year dropdown, or a day, a month and a year) is one field with "type": "date" and
// "parts": [{"name", "options"}], each part with its own real option labels, word for word. The model gives the answer for each part
// as one of its options (checkParts checks it): code never reads a date out of the person's words.
const flat = (s) => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

// A summary of a list in place of option labels: "Month: January..December", "Year: 2027..1908".
const RANGE = /[^.\s]\s*\.{2,3}\s*[^.\s]/;
export const isSummaryOption = (o) => RANGE.test(String(o));

// The problems of a list of fields (the questions of a form, or the live read): one line each, naming the field.
export function partsProblems(fields) {
  const problems = [];
  for (const f of Array.isArray(fields) ? fields : []) {
    if (!f || typeof f !== 'object') continue;
    const label = String(f.label || '');
    const summary = (list) => (Array.isArray(list) ? list : []).find(isSummaryOption);
    const own = summary(f.options);
    if (own !== undefined) problems.push(`field "${label}" has an option that summarizes a list ("${own}"): read the form again and give a field made of several controls as "type":"date" with "parts":[{"name","options"}], each part with its real option labels`);
    if (f.parts !== undefined) {
      if (!Array.isArray(f.parts) || !f.parts.length || f.parts.some((p) => !p || typeof p.name !== 'string' || !p.name.trim() || (p.options !== undefined && !Array.isArray(p.options)))) problems.push(`field "${label}" has parts that are not [{"name","options"}]: read it again with one named part for each control`);
      else for (const p of f.parts) { const bad = summary(p.options); if (bad !== undefined) problems.push(`field "${label}", part "${p.name}", has an option that summarizes a list ("${bad}"): read it again with each part's real option labels`); }
    }
  }
  return problems;
}

export const hasParts = (f) => Boolean(f && (f.type === 'date' || (Array.isArray(f.parts) && f.parts.length)));
const article = (w) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
// "a month and a year": the parts by name, for the plain question.
export function partsPhrase(parts) {
  const names = (parts || []).map((p) => String(p.name).trim().toLowerCase()).filter(Boolean);
  if (!names.length) return 'a date';
  const withArticle = names.map((n) => `${article(n)} ${n}`);
  return withArticle.length === 1 ? withArticle[0] : `${withArticle.slice(0, -1).join(', ')} and ${withArticle[withArticle.length - 1]}`;
}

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
