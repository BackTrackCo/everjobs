import { BASES, PERIODS, amountsIn, fitsWords, isCurrency, signFits } from './values.mjs';

// Pay, typed. A posting's pay is read once, when the posting comes in, into `job.pay`: a list of tiers {min, max, currency, period, basis,
// where}, each part as the source gives it in a field of its own and null when it does not. A tier that a posting names in prose (a pay line, the
// title of a Greenhouse range) also keeps those words as `text`: the writer reads what they say. Text printed from a tier is never read back.

// The period names that boards and searches give in a field: "per-year-salary", "1 YEAR", "hourly".
const PERIOD_NAMES = { year: 'year', yearly: 'year', annual: 'year', annually: 'year', month: 'month', monthly: 'month', 'bi week': 'two_weeks', '2 week': 'two_weeks', '2 weeks': 'two_weeks', biweekly: 'two_weeks', week: 'week', weekly: 'week', day: 'day', daily: 'day', hour: 'hour', hourly: 'hour' };
const periodOf = (raw) => PERIOD_NAMES[String(raw || '').toLowerCase().replace(/^per-|-(?:salary|wage)$/g, '').replace(/[-_]/g, ' ').replace(/^1 /, '').trim()] || null;
const PER = { year: '', month: ' per month', two_weeks: ' per two weeks', week: ' per week', day: ' per day', hour: ' per hour' };
const amount = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const rangeText = (t) => (t.min !== null && t.max !== null ? (t.min === t.max ? `${t.min}` : `${t.min}-${t.max}`) : t.min !== null ? `${t.min}+` : `up to ${t.max}`);

// One tier from a source's own fields, or null when it gives no amount. A unit code has no name for (a price for a project) stays in the words.
export function typedTier({ min, max, currency, period, basis = null, where = null }) {
  const t = { min: amount(min), max: amount(max), currency: null, period: periodOf(period), basis, where: where ? String(where).trim() : null };
  if (t.min === null && t.max === null) return null;
  const code = String(currency || '').trim().toUpperCase();
  if (isCurrency(code)) t.currency = code;
  if ((code && !t.currency) || (period && !t.period)) t.text = `${rangeText(t)}${code ? ` ${code}` : ''}${t.period ? PER[t.period] : period ? `/${period}` : ''}`;
  return t;
}
const tierText = (t) => t.text || `${t.where ? `${t.where}: ` : ''}${rangeText(t)}${t.currency ? ` ${t.currency}` : ''}${PER[t.period] || ''}${t.basis === 'total' ? ' total' : ''}`;
// The posted pay for the person and the review, or '' with none.
export const payText = (tiers) => (tiers || []).map(tierText).join('; ');

// ---- the pay the person asks for in one job -----------------------------------------------------------------------------------------------
export const WANTED_PAY = 'wanted_pay';
export const OTHER_PAY = 'other_pay';
const clean = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const say = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const BY = { year: 'by the year', month: 'by the month', two_weeks: 'by two weeks', week: 'by the week', day: 'by the day', hour: 'by the hour' };
const unitOf = (u) => (u && isCurrency(u.currency) && PERIODS.includes(u.period) && BASES.includes(u.basis) ? { currency: u.currency, period: u.period, basis: u.basis } : null);
// What two pays differ in, each said its own way, or null. Nothing is converted.
const unlike = (a, b) => (a.currency !== b.currency ? [`in ${a.currency}`, `in ${b.currency}`] : a.period !== b.period ? [BY[a.period], BY[b.period]] : a.basis !== b.basis ? [`as ${a.basis} pay`, `as ${b.basis} pay`] : null);
// The amounts a text names, "150k" as 150000 and the first number of "150-180k" as 150000 too.
export const amountsNamed = (words) => { const all = amountsIn(words); return new Set(/\dk\b/i.test(words) ? all.flatMap((n) => (n < 1000 ? [n, n * 1000] : [n])) : all); };
const UNREAD = 'I could not match this field to the pay in your note';

// The posted tier the writer names: one of `job.pay` by its place in the list (`n`), or a pay that only the posting's text gives, as its exact
// `words` with the amounts they name. A tier kept from an older version is only words too (upkeep.mjs).
function tierPicked(p, job) {
  if (!p || typeof p !== 'object') return null;
  const t = Number.isInteger(p.n) ? (job.pay || [])[p.n] : null;
  if (Number.isInteger(p.n) && (!t || t.min !== null || t.max !== null)) return t || null;
  const words = t ? clean(t.text) : clean(p.words);
  if (!words || (!t && !clean(job.desc).includes(words))) return null;
  const its = amountsNamed(words);
  const [min, max] = [amount(p.min), amount(p.max)];
  return [min, max].every((v) => v === null || its.has(v)) ? { min, max, words } : null;
}
// The number for one required field that asks what pay the person wants. `pick` is the writer's reading (writing.mjs PAY_RULE): what the field
// asks, the person's own words and the numbers in them, and the posted tier for this job's place. Code checks each part against the note and
// the tiers, and does the arithmetic: the higher of the person's top number and the middle of the tier, never above the tier's top. With no
// tier, the person's number. Never a conversion. Returns {value, pay, from}, `{never: true}` when the note gives no number, or {ask} with what the person must settle.
export function payFor(q, pick, job, note = '') {
  const tiers = job.pay || [];
  if (!pick || typeof pick !== 'object') return { ask: UNREAD };
  if (clean(pick.hold)) return { ask: clean(pick.hold) };
  const words = [].concat(pick.words ?? []).map(clean).filter(Boolean);
  if (!words.length) return { never: true };
  if (!words.every((w) => clean(note).includes(w))) return { ask: UNREAD };
  const theirs = amountsNamed(words.join(' ; '));
  const want = pick.want || {};
  const floor = pick.floor ?? null;
  const ruled = pick.amount ?? null;
  const mine = [...(Array.isArray(want.amounts) ? want.amounts : []), ...(floor === null ? [] : [floor])];
  if (!mine.every((n) => amount(n) !== null && theirs.has(n))) return { ask: UNREAD };
  const asks = unitOf(pick.asks);
  const given = mine.length ? unitOf(want) : asks; // a rule with no number of their own ("the middle of the range") is in the unit of the range
  if (!asks) return { ask: 'I could not tell which currency or period this field wants' };
  if (!given) return { ask: `your note does not say ${!isCurrency(want.currency) ? 'the currency of your pay' : !PERIODS.includes(want.period) ? 'if your pay is by the year or by the hour' : 'if your pay is base or total pay'}` };
  if (mine.length && !fitsWords(words.join(' ; '), given)) return { ask: UNREAD };
  const apart = unlike(asks, given);
  if (apart) return { ask: `this form asks for pay ${apart[0]} and you gave yours ${apart[1]}` };
  let tier = null;
  if (pick.tier !== 'none' && (pick.tier || tiers.length)) {
    const t = tierPicked(pick.tier, job);
    if (!t || (t.min ?? t.max ?? null) === null) return { ask: UNREAD };
    // what the source gave in a field of its own wins; the writer reads the rest from the posting's words
    if (['currency', 'period', 'basis'].some((k) => t[k] && pick.tier[k] && t[k] !== pick.tier[k])) return { ask: UNREAD };
    const unit = unitOf({ currency: t.currency || pick.tier.currency, period: t.period || pick.tier.period, basis: t.basis || pick.tier.basis });
    if (!unit || (t.sign && !signFits(t.sign, unit.currency)) || !fitsWords(t.text || t.words, unit)) return { ask: 'I could not tell the currency or the period of the posted pay' };
    const far = unlike(asks, unit);
    if (far) return { ask: `this form asks for pay ${far[0]} and the posted pay is ${far[1].replace(/^as /, '')}` };
    tier = t;
  }
  const low = tier ? tier.min ?? null : null;
  const high = tier ? tier.max ?? null : null;
  const middle = low !== null && high !== null ? (low + high) / 2 : low;
  const top = mine.length ? Math.max(...mine) : null;
  if (ruled === null && top === null) return { ask: UNREAD };
  // The person's words can set another rule. Its number is still one of theirs, or the tier's low, middle or top.
  if (ruled !== null && ![...mine, low, middle, high].includes(ruled)) return { ask: tier ? 'I could not work out the number from your rule' : 'no pay is posted for this job and your note gives no number' };
  const n = Math.round((ruled ?? Math.min(high ?? Infinity, Math.max(top, middle ?? 0))) * 100) / 100;
  const unit = `${asks.currency}${PER[asks.period]}`;
  if (floor !== null && n < floor) return { ask: `${ruled !== null ? `your rule gives ${say(n)}` : `the posted pay stops at ${say(high)}`} ${unit}, under the ${say(floor)} you won't go below` };
  const range = tier && (low === high ? say(low) : high === null ? `${say(low)} and up` : low === null ? `pay up to ${say(high)}` : `${say(low)}–${say(high)}`);
  const where = low === high || low === null ? 'the' : n === high ? 'the top of the' : high === null ? 'the start of the' : 'the middle of the';
  const from = ruled !== null ? `by your words: "${words.join('" and "')}"${tier ? `; posted ${range} ${unit}` : ''}`
    : !tier ? `your number; ${tiers.length ? 'no posted range is for this place' : 'no pay is posted'}`
      : n === top ? `your number; posted ${range} ${unit}` : `${where} posted ${range} ${unit}; you want ${say(top)}`;
  const pay = { amount: n, ...asks, ...(mine.includes(n) ? {} : { reckoned: true }) };
  const options = (q.options || []).filter(Boolean);
  if (options.length) {
    // The choice that holds the number, from the writer's reading of each choice; a number that two choices share goes to the higher one.
    const holds = (Array.isArray(pick.brackets) ? pick.brackets : []).filter((b) => {
      if (!b || !options.includes(b.option) || (amount(b.min) === null && amount(b.max) === null)) return false;
      const its = amountsNamed(b.option);
      return [b.min, b.max].every((v) => amount(v) === null || its.has(v)) && n >= (amount(b.min) ?? 0) && n <= (amount(b.max) ?? Infinity);
    });
    const hit = holds.length > 1 ? holds.filter((b) => b.max !== n) : holds;
    if (hit.length !== 1) return { ask: `none of its choices clearly holds ${say(n)} ${unit}` };
    return { value: hit[0].option, pay: { ...pay, choice: true }, from: `it holds ${say(n)} ${unit}, ${from}` };
  }
  const full = `${n} ${unit}`;
  return { value: /number/i.test(String(q.type || '')) || (q.maxLength && full.length > q.maxLength) ? String(n) : full, pay, from };
}
