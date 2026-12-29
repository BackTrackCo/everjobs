// The mechanical checks of a text that the writer made. They only stop: what a figure means is the writer's to judge.
const PLACEHOLDER = /\[[^\]]*(path|insert|your|company|name|todo)[^\]]*\]|\bTODO\b|lorem ipsum|\{\{|<insert|\bXXX+\b/i;
const PLACES = { k: 3, thousand: 3, m: 6, million: 6, b: 9, billion: 9 };
const QUANTITY = /(?<![\p{L}\d])((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?: ?(thousand|million|billion|[kmb])\b)?\+?(?: ?(%|percent\b|[x×](?!\p{L})))?(?![\p{L}\d])/giu;
// The decimal point moves as text: 4.1 times a million in floating point loses precision.
function valueOf(amount, scale = '') {
  const places = PLACES[scale.toLowerCase()] || 0;
  const [whole, fraction = ''] = amount.replaceAll(',', '').split('.');
  const rest = fraction.slice(places).replace(/0+$/, '');
  return ((whole || '0') + fraction.slice(0, places).padEnd(places, '0')).replace(/^0+(?=\d)/, '') + (rest ? `.${rest}` : '');
}
// One number in the notations of other places: 55.000, 95'000 and 12,00,000 have their thousands set apart. A space may set them apart too.
const grouped = (text) => text.replace(/(?<![\d.,])\d{1,2}(?:,\d\d)+,\d{3}(?![\d,])/g, (n) => n.replaceAll(',', ''))
  .replace(/(?<![\d.,'\u2019])[1-9]\d{0,2}([.'\u2019])\d{3}(?:\1\d{3})*(?![\d'\u2019]|\.\d)/g, (n) => n.replace(/\D/g, ''));
const spaced = (text) => text.replace(/(?<![\d.,])[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?![\d])/g, (n) => n.replace(/\D/g, ''));
function figures(text) {
  const t = text.replace(/\s+/g, ' ');
  return new Set([...t.matchAll(QUANTITY)].map((m) => (/(\p{Sc}) ?$/u.exec(t.slice(Math.max(0, m.index - 3), m.index))?.[1] || '') + valueOf(m[1], m[2]) + (m[3] || '').toLowerCase().replace('percent', '%').replace('×', 'x')));
}
const bare = (link) => link.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/.,]+$/, '');
const digits = (s) => s.replace(/\D/g, '');

// `known` is the document and the resume. A figure of the posting is no evidence about the person.
export function draftProblems(text, known) {
  const problems = [];
  if (PLACEHOLDER.test(text)) problems.push('a placeholder is left in the text');
  for (const m of text.match(/(?:https?:\/\/|www\.)[^\s)]+/gi) || []) if (!known.toLowerCase().includes(bare(m))) problems.push(`the link ${m} is in no source`);
  for (const m of text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []) if (!known.toLowerCase().includes(m.toLowerCase().replace(/\.$/, ''))) problems.push(`the address ${m} is in no source`);
  const have = [...figures(grouped(known)), ...figures(spaced(grouped(known)))];
  const symbol = /^\p{Sc}/u;
  const phones = digits(known);
  // A phone number may be spaced another way, and an amount may gain or lose its sign, but not change it.
  const rest = text.replace(/(?:https?:\/\/|www\.)[^\s)]+/gi, ' ').replace(/[+(]?\d[\d\s().-]{6,}\d/g, (m) => (phones.includes(digits(m)) ? ' ' : m));
  const unknown = (t) => [...figures(t)].filter((x) => !have.some((h) => h === x || h === x.replace(symbol, '') || h.replace(symbol, '') === x));
  const wrong = unknown(grouped(rest));
  if (wrong.length && unknown(spaced(grouped(rest))).length) for (const x of wrong) problems.push(`the number ${x} is in no source`);
  return problems;
}
