import { createRequire } from 'node:module';

// Is what the form shows the value the sheet has? A site may write a value its own way ("$150,000" for 150000, "(415) 555-0134" for
// +14155550134, "Mar 3, 2027" for 2027-03-03). The field's kind says which difference is only a format. Anything this cannot tell is a no.
export const text = (v) => String(v ?? '').normalize('NFKC').replace(/\r\n?/g, '\n').trim();

// ---- phone: libphonenumber, vendored (vendor/libphonenumber) ---------------------------------------------------------------------------
let lib = null;
const phoneLib = () => (lib ||= createRequire(import.meta.url)('./vendor/libphonenumber/libphonenumber-min.cjs'));
const phoneOf = (v, country) => { try { const n = phoneLib().parsePhoneNumber(v, country); return n.isPossible() ? n : null; } catch { return null; } };
// The person's number is read with its country code, and the form's number in that same country ("020 7946 0958" is +442079460958 for a
// number saved with +44). A saved number with no country code matches only a form that shows none either: nobody said which country it is
// in, so a code that the form's picker put before it may be a wrong one.
function samePhone(want, got) {
  const mine = phoneOf(want);
  if (mine) { const shown = phoneOf(got, mine.country); return Boolean(shown) && shown.number === mine.number; }
  const digits = (v) => (/[^\d\s().\-/]/.test(v) ? null : v.replace(/\D/g, ''));
  return Boolean(digits(want)) && digits(want) === digits(got);
}

// The country picker that belongs to a phone field: it shows the dial code of the person's own number ("+1", "Canada +1"), and no other
// country's name. With no dial code it is a no: a question about where the person lives shows none.
const COUNTRY_NAME = new Intl.DisplayNames(['en'], { type: 'region' });
export function countryOfPhone(number, got) {
  const mine = phoneOf(text(number));
  const code = /\+\s?(\d{1,3})\b/.exec(text(got));
  if (!mine || !code || code[1] !== mine.countryCallingCode) return false;
  const name = text(got).replace(/\(?\+\s?\d{1,3}\)?/, '').trim().toLowerCase();
  return !name || (Boolean(mine.country) && [mine.country, COUNTRY_NAME.of(mine.country)].some((x) => x.toLowerCase() === name));
}

// ---- date -------------------------------------------------------------------------------------------------------------------------------
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthOf = (w) => { const i = MONTHS.findIndex((m) => m === w || m.slice(0, 3) === w || (w === 'sept' && m === 'september')); return i < 0 ? null : i + 1; };
const day = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d ?? 1)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === (d ?? 1) ? t.toISOString().slice(0, d ? 10 : 7) : null; };
// A written date as YYYY-MM-DD, or YYYY-MM with no day. Null when its format is not clear: 03/04/2027 is two dates, unless the form's own
// `format` ("MM/DD/YYYY") says which.
export function dateOf(v, format = '') {
  const t = text(v).toLowerCase().replace(/(\d)(?:st|nd|rd|th)\b/g, '$1');
  let m = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/.exec(t);
  if (m) return day(+m[1], +m[2], m[3] ? +m[3] : null);
  m = /^([a-z]+)\.? (?:(\d{1,2}),? )?(\d{4})$/.exec(t);
  if (m && monthOf(m[1])) return day(+m[3], monthOf(m[1]), m[2] ? +m[2] : null);
  m = /^(\d{1,2})[ -]([a-z]+)\.?,?[ -](\d{4})$/.exec(t);
  if (m && monthOf(m[2])) return day(+m[3], monthOf(m[2]), +m[1]);
  m = /^(\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) return day(+m[2], +m[1], null);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (!m) return null;
  const [a, b, y] = [+m[1], +m[2], +m[3]];
  const f = String(format || '').toLowerCase();
  const first = /^m{1,2}\W+d/.test(f) ? 'm' : /^d{1,2}\W+m/.test(f) ? 'd' : a > 12 ? 'd' : b > 12 || a === b ? 'm' : null;
  return first ? (first === 'm' ? day(y, a, b) : day(y, b, a)) : null;
}
// The date as the form's own `format` writes it, or null when the date or the format is not clear.
export function dateIn(v, format) {
  const iso = dateOf(v);
  const f = String(format || '').trim();
  if (!iso || iso.length !== 10 || !/^(?=.*y{4})(?=.*m{2})(?=.*d{2})[ymd./\- ]+$/i.test(f)) return null;
  const [y, m, d] = iso.split('-');
  return f.replace(/y{4}/i, y).replace(/m{2}/i, m).replace(/d{2}/i, d);
}
const sameDate = (want, got, format) => { const d = dateOf(want, format); return d !== null && d === dateOf(got, format); };

// ---- money ------------------------------------------------------------------------------------------------------------------------------
export const PERIODS = ['year', 'month', 'two_weeks', 'week', 'day', 'hour'];
export const BASES = ['base', 'total'];
export const isCurrency = (c) => typeof c === 'string' && /^[A-Z]{3}$/.test(c) && Intl.supportedValuesOf('currency').includes(c);
// The currencies a sign can stand for. A bare dollar sign is any dollar.
const SIGNS = { $: /^(USD|CAD|AUD|NZD|SGD|HKD|MXN|TWD)$/, US$: /^USD$/, CA$: /^CAD$/, C$: /^CAD$/, A$: /^AUD$/, AU$: /^AUD$/, NZ$: /^NZD$/, S$: /^SGD$/, HK$: /^HKD$/, MX$: /^MXN$/, NT$: /^TWD$/, R$: /^BRL$/, '€': /^EUR$/, '£': /^GBP$/, '¥': /^(JPY|CNY)$/, '₹': /^INR$/ };
export const signFits = (sign, currency) => Boolean(SIGNS[sign] && SIGNS[sign].test(currency));
const PERIOD_WORDS = { year: /^(?:\/|per|a|an|each)?\s*(?:year|yr|annum|annual|annually|yearly)$/, month: /^(?:\/|per|a|each)?\s*(?:month|mo|monthly)$/, two_weeks: /^(?:every|per)?\s*two weeks$|^bi-?weekly$/, week: /^(?:\/|per|a|each)?\s*(?:week|wk|weekly)$/, day: /^(?:\/|per|a|each)?\s*(?:day|daily)$/, hour: /^(?:\/|per|an|each)?\s*(?:hour|hr|hourly)$/ };
// Every amount written in a text, as numbers: "150k" is 150000, "150,000.00", "150.000" and "150 000" are read by their groups.
const AMOUNT = /\d+(?:[.,\s'\u2019]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d+)?/g;
export function amountsIn(v) {
  const t = text(v);
  return [...t.matchAll(AMOUNT)].map((m) => {
    const grouped = /^\d+(?:[.,\s'\u2019]\d{3})+(?:[.,]\d{1,2})?$/.test(m[0]);
    const cents = grouped ? /[.,]\d{1,2}$/.exec(m[0]) : null;
    const whole = grouped ? m[0].slice(0, cents ? -cents[0].length : undefined).replace(/\D/g, '') + (cents ? `.${cents[0].slice(1)}` : '') : m[0].replace(',', '.');
    return Number(whole) * (/^\s?k\b/i.test(t.slice(m.index + m[0].length)) ? 1000 : 1);
  });
}
// The words and signs beside the amounts: "$150,000 CAD per year" has "$", "CAD" and "per year".
const beside = (v) => text(v).replace(AMOUNT, ' ').replace(/(^|\s)k\b/gi, ' ').replace(/[(),]/g, ' ').match(/(?:[A-Z]{0,2}[$])|[€£¥₹]|\/\s*[a-z]+|(?:per|a|an|each|every)\s+(?:two\s+)?[a-z]+|[^\s$€£¥₹/]+/gi) || [];
const markOf = (w) => { const u = w.toUpperCase(); return SIGNS[u] || isCurrency(u) ? u : null; };
const sameMark = (a, b) => a === b || signFits(a, b) || signFits(b, a);
// The currency, the period and base or total pay that a text itself names ("$85 an hour", "250k TC"), against how somebody read it. A text
// that names none of them, or more than one, leaves the reading open.
export function fitsWords(words, u) {
  const t = text(words);
  const marks = (t.match(/(?:\b[A-Z]{1,2})?\$|[€£¥₹]|\b[A-Z]{3}\b/g) || []).filter((m) => SIGNS[m] || isCurrency(m));
  const after = [...t.matchAll(AMOUNT)].map((m) => /^\s?(?:k\b)?\s*(?:[A-Z]{3}\b)?\s*(\/\s*[a-z]+|(?:per|an?|each|every)\s+(?:two\s+)?[a-z]+|[a-z-]+ly\b)/i.exec(t.slice(m.index + m[0].length))).filter(Boolean).map((m) => m[1].toLowerCase().replace(/\s+/g, ' '));
  const periods = PERIODS.filter((p) => after.some((w) => PERIOD_WORDS[p].test(w)));
  const bases = [/\bbase\b/i.test(t) && 'base', /\b(?:total|tc|ote)\b/i.test(t) && 'total'].filter(Boolean);
  return (!marks.length || marks.some((m) => sameMark(m, u.currency))) && (!periods.length || periods.includes(u.period)) && (!bases.length || bases.includes(u.basis));
}
// The pay of the sheet against what the field shows: one amount, the same number, and each currency, period or base/total word next to
// it must be the sheet's. Any other word is a no.
function sameMoney(want, got) {
  const amounts = amountsIn(got);
  if (amounts.length !== 1 || amounts[0] !== want.amount) return false;
  return beside(got).every((w) => {
    const word = w.toLowerCase().replace(/\s+/g, ' ');
    const mark = markOf(w);
    return mark ? sameMark(mark, want.currency) : PERIOD_WORDS[want.period].test(word) || word === want.basis || (want.basis === 'base' && word === 'salary');
  });
}
// An amount the person typed for this form ("150000"): the same amounts, and no word they did not write. A field may put its own currency
// sign before an amount they gave with none.
function sameTypedMoney(want, got) {
  const mine = beside(want);
  const marks = mine.map(markOf).filter(Boolean);
  const words = mine.map((w) => w.toLowerCase());
  return amountsIn(want).length > 0 && amountsIn(want).join() === amountsIn(got).join()
    && beside(got).every((w) => (markOf(w) ? !marks.length || marks.some((m) => sameMark(m, markOf(w))) : words.includes(w.toLowerCase())));
}

// One field of the sheet against what the form shows for it.
const TICKED = /^(true|checked|yes|on)$/i;
export function sameValue(field, got) {
  if (got === undefined || got === null) return false;
  if (field.tag === 'ack' && field.value === 'checked') return got === true || TICKED.test(text(got));
  if (field.pay && !field.pay.choice) return sameMoney(field.pay, got);
  if (text(got) === text(field.value)) return true;
  if (field.kind === 'money') return sameTypedMoney(field.value, got);
  if (field.kind === 'phone') return samePhone(text(field.value), text(got));
  if (field.kind === 'date') return sameDate(field.value, got, field.format);
  return false;
}
