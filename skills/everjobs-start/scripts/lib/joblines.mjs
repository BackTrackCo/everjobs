// One job as one short line for a message to the person: "Company, Title · Place · Pay". The first report's pick lists the jobs this
// way; the pay page of the card after it offers the job's own range from `payShort`.

// A yearly pay in US dollars, euros or pounds: its sign and its amounts, `{sign, amounts}`: one amount, or two that the text writes as one
// range ("$140K – $170K", "98000-115000 USD"). Anything else is null: a pay by any period but the year ("per two weeks", "/project",
// "monthly", Lever's "one time"), another currency, no currency, an amount under 1,000, or two amounts that are not one range (a base and a
// signing bonus). A pay that is read wrong is worse than none. A note with no amount of its own ("plus equity") leaves the range as it is.
const SIGNS = { $: '$', USD: '$', '€': '€', EUR: '€', '£': '£', GBP: '£' };
// a period named after "per", "every", "each" or a slash ("per two weeks", "/hr", Ashby's "/1 year"): only a year passes
const PERIOD = /(?:\b(?:per|every|each)\b|\/)\s*(?:\d+\s+)?([a-z]+)/gi;
const YEAR = /^(?:year|years|yr|yrs|annum|annual|annually|yearly)$/i;
// a period word on its own ("Day rate", "hours"), a period adjective ("biweekly"), or Lever's one-time pay
const PERIOD_WORD = /\b(?:hours?|hrs?|days?|weeks?|wks?|months?|(?:hour|dai|week|bi-?week|fortnight|month|bi-?month|semi-?month|quarter)ly|one[- ]time)\b/i;
const RANGE = /\d\s?[kK]?\s*(?:[A-Z]{3}\s*)?(?:-|\u2013|\u2014|to)\s*(?:[A-Z]{3}\s*)?(?:[A-Z]{0,3}[$€£])?\s*\d/;
// Does the text name a period other than the year? The board readers keep such words with the amount by this same check (boards.mjs).
export const otherPeriod = (text) => { const t = String(text || ''); return PERIOD_WORD.test(t) || [...t.matchAll(PERIOD)].some((m) => !YEAR.test(m[1])); };
export function payAmounts(text) {
  const t = String(text || '');
  if (otherPeriod(t)) return null;
  const codes = t.match(/\b[A-Z]{3}\b|[A-Z]{1,3}\$|[$€£]/g) || [];
  const signs = [...new Set(codes.map((c) => SIGNS[c] || null))];
  if (signs.length !== 1 || !signs[0]) return null;
  const s = t.replace(PERIOD, ' '); // a year named after a slash (Ashby's "/1 year") is no amount
  const nums = (s.match(/\d[\d,.]*\s?[kK]?/g) || []).map((n) => (/k$/i.test(n.trim()) ? parseFloat(n) * 1000 : Number(n.replace(/[,\s]/g, '').replace(/\.(?=\d{3}\b)/g, ''))));
  if (!nums.length || nums.length > 2 || !nums.every((n) => Number.isFinite(n) && n >= 1000)) return null;
  if (nums.length === 2 && !RANGE.test(s)) return null;
  return { sign: signs[0], amounts: nums };
}
// A yearly pay range as "$200K–$320K", else null, and the line leaves pay out.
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
