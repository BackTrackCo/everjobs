// One job as one short line for a message to the person: "Company, Title · Place · Pay". The first report's pick lists the jobs this
// way; the pay page of the card after it offers the job's own range from `payShort`.

// A yearly pay in US dollars, euros or pounds: its sign and its amounts, `{sign, amounts}`. Anything else (an hourly or monthly pay,
// another currency, no currency, an amount under 1,000) is null: a pay that is read wrong is worse than none.
const SIGNS = { $: '$', USD: '$', '€': '€', EUR: '€', '£': '£', GBP: '£' };
export function payAmounts(text) {
  const t = String(text || '');
  if (/\b(?:hour|hr|day|week|month|hourly|daily|weekly|monthly)\b|\/(?:h|mo)\b/i.test(t)) return null;
  const codes = t.match(/\b[A-Z]{3}\b|[A-Z]{1,3}\$|[$€£]/g) || [];
  const signs = [...new Set(codes.map((c) => SIGNS[c] || null))];
  if (signs.length !== 1 || !signs[0]) return null;
  const nums = (t.match(/\d[\d,.]*\s?[kK]?/g) || []).map((n) => (/k$/i.test(n.trim()) ? parseFloat(n) * 1000 : Number(n.replace(/[,\s]/g, '').replace(/\.(?=\d{3}\b)/g, ''))));
  if (!nums.length || !nums.every((n) => Number.isFinite(n) && n >= 1000)) return null;
  return { sign: signs[0], amounts: nums };
}
// A yearly pay range (two amounts) as "$200K–$320K", else null, and the line leaves pay out.
export function payShort(text) {
  const p = payAmounts(text);
  return p && p.amounts.length === 2 ? p.amounts.map((n) => `${p.sign}${Math.round(n / 1000)}K`).join('–') : null;
}

// Where the job is, in a few words: the city (else the region or the country), and remote when the job is remote.
const placeShort = (j) => {
  const at = String(j.city || j.region || j.country || '').trim();
  if (!j.remote || /\bremote\b/i.test(at)) return at;
  return at ? `${at} or remote` : 'Remote';
};

export const jobLine = (j) => [`${j.company}, ${j.title}`, placeShort(j), payShort(j.salary)].filter(Boolean).join(' · ');
