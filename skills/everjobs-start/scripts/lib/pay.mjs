import { isCurrency, named } from './values.mjs';

// Pay, typed. A posting's pay is read once, when the posting comes in, into `job.pay`: a list of tiers {min, max, currency, period, basis,
// where}, each part as the source gives it in a field of its own and null when it does not. A tier that a posting names in prose (a pay line, the
// title of a Greenhouse range) also keeps those words as `text`. One that only prose gives has no numbers: the writer reads them, with the words
// around them (`line`: "starting at", "up to").

const PER = { year: '', month: ' per month', two_weeks: ' per two weeks', week: ' per week', day: ' per day', hour: ' per hour' };
const amount = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const rangeText = (t) => (t.min !== null && t.max !== null ? (t.min === t.max ? `${t.min}` : `${t.min}-${t.max}`) : t.min !== null ? `${t.min}+` : `up to ${t.max}`);

// One tier from a source's own fields (a period as "per-year-salary", "1 YEAR", "hourly"), or null when it gives no amount. A unit code has no name for (a price for a project) stays in the words.
export function typedTier({ min, max, currency, period, basis = null, where = null }) {
  const t = { min: amount(min), max: amount(max), currency: null, period: ((named(period).period[0] || [])[0]) || null, basis, where: where ? String(where).trim() : null };
  if (t.min === null && t.max === null) return null;
  const code = String(currency || '').trim().toUpperCase();
  if (isCurrency(code)) t.currency = code;
  if ((code && !t.currency) || (period && !t.period)) t.text = `${rangeText(t)}${code ? ` ${code}` : ''}${t.period ? PER[t.period] : period ? `/${period}` : ''}`;
  return t;
}
const tierText = (t) => t.text || `${t.where ? `${t.where}: ` : ''}${rangeText(t)}${t.currency ? ` ${t.currency}` : ''}${PER[t.period] || ''}${t.basis === 'total' ? ' total' : ''}`;
// The posted pay for the person and the review, or '' with none.
export const payText = (tiers) => (tiers || []).map(tierText).join('; ');

// What a form field about pay is mapped to: the pay the person wants in this job, or any other question about pay.
export const WANTED_PAY = 'wanted_pay';
export const OTHER_PAY = 'other_pay';
