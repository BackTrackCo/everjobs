// Is what the form shows the value the sheet has? A site may write a value its own way ("$150,000" for 150000, "(415) 555-0134" for
// +14155550134). The field's kind says which difference is only a format. Anything this cannot tell is a no.
const text = (v) => String(v ?? '').normalize('NFKC').replace(/\r\n?/g, '\n').trim();

// ---- phone and date -----------------------------------------------------------------------------------------------------------------------
// The person's number has its country code. With none it is no phone yet: nobody said which country it is in, so the person is asked.
const digits = (v) => text(v).replace(/\D/g, '');
export const isPhone = (v) => text(v).startsWith('+') && digits(v).length >= 8 && digits(v).length <= 15;
// The same digits, or the same with no country code and maybe a 0 in front. Only a code that is known is left out: 1 or 7, or the one that the
// form's own country picker shows (`code`).
function samePhone(want, got, code) {
  const [mine, its] = [digits(want), digits(got)];
  if (its === mine || text(got).startsWith('+')) return its === mine;
  const known = '17'.includes(mine[0]) ? mine[0] : code;
  return Boolean(known) && [mine.slice(known.length), `0${mine.slice(known.length)}`].includes(its);
}
// The country picker that belongs to a phone field shows the dial code of the person's own number ("+1", "Canada +1"): that code. With no dial
// code it is null: a question about where the person lives shows none.
export const countryOfPhone = (number, got) => { const [, code] = /\+\s?(\d{1,3})\b/.exec(text(got)) || []; return code && digits(number).startsWith(code) ? code : null; };
// A date is kept as YYYY-MM-DD and typed the way the form's box shows it ("MM/DD/YYYY"). Any other date or format is typed as it is.
export function dateIn(v, format) {
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text(v)) || [];
  const typed = String(format || '').replace(/yyyy/i, y).replace(/mm/i, m).replace(/dd/i, d);
  return y && /^[\d./ -]{10}$/.test(typed) ? typed : v;
}

// ---- money ------------------------------------------------------------------------------------------------------------------------------
export const PERIODS = ['year', 'month', 'two_weeks', 'week', 'day', 'hour'];
export const BASES = ['base', 'total'];
export const isCurrency = (c) => typeof c === 'string' && /^[A-Z]{3}$/.test(c) && Intl.supportedValuesOf('currency').includes(c);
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
// What a text itself names: its currencies, periods, and base or total pay, each as the list of what it can stand for (a bare "$" is any dollar).
// `code` counts in small letters too ("150k cad").
const SIGNS = { $: ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN', 'TWD'], US$: ['USD'], CA$: ['CAD'], C$: ['CAD'], A$: ['AUD'], AU$: ['AUD'], NZ$: ['NZD'], S$: ['SGD'], HK$: ['HKD'], MX$: ['MXN'], NT$: ['TWD'], R$: ['BRL'], '€': ['EUR'], '£': ['GBP'], '¥': ['JPY', 'CNY'], '₹': ['INR'] };
const per = (word, short) => new RegExp(`(?<!semi[ -]|bi[ -])\\b(?:${word})\\b|(?:/|\\bper|\\ban?)\\s*${short}\\b`, 'i');
const PERIOD = { year: per('year|yearly|annum|annual|annually', 'yr'), month: per('month|monthly', 'mo'), two_weeks: /\bbi[ -]?week(?:ly)?\b|\b(?:two|2) weeks?\b/i, week: per('week|weekly', 'wk'), day: per('day|daily', 'day'), hour: per('hour|hourly', 'hr') };
const BASIS = { base: /\bbase\b/i, total: /\b(?:total|tc|ote)\b/i };
export function named(v, code = '') {
  const t = text(v).replace(/_/g, ' ');
  const marks = t.match(/(?<![a-z])(?:[a-z]{0,2}\$|[a-z]{3}(?![a-z]))|[€£¥₹]/gi) || [];
  const has = (words) => Object.keys(words).filter((k) => words[k].test(t)).map((k) => [k]);
  return { currency: marks.map((m) => SIGNS[m.toUpperCase()] || (isCurrency(m) || m.toUpperCase() === code ? [m.toUpperCase()] : null)).filter(Boolean), period: has(PERIOD), basis: has(BASIS) };
}
// A text says which currency its pay is in: a code, or a sign that only one currency has.
export const saysCurrency = (v, code) => named(v, code).currency.some((c) => c.length === 1);
// A text against somebody's reading of it: of each kind it names nothing, or the reading's (`every`: and nothing else).
export function fits(v, unit, how = 'some') {
  const its = named(v, unit.currency);
  return ['currency', 'period', 'basis'].every((k) => !its[k].length || its[k][how]((x) => x.includes(unit[k])));
}
// The pay of the sheet, or an amount the person typed for this form, against what the field shows: the same amounts, and no currency, period
// or base/total that is not the sheet's. A field may put its own currency beside an amount typed with none.
function sameMoney({ value, pay }, got) {
  const [mine, its] = [pay ? { currency: [[pay.currency]], period: [[pay.period]], basis: [[pay.basis]] } : named(value), named(got)];
  const amounts = pay ? [pay.amount] : amountsIn(value);
  return amounts.length > 0 && amounts.join() === amountsIn(got).join()
    && Object.keys(its).every((k) => (k === 'currency' && !mine[k].length) || its[k].every((x) => mine[k].some((m) => m.some((c) => x.includes(c)))));
}

// One field of the sheet against what the form shows for it. `code`: the dial code that the form's country picker shows.
const TICKED = /^(true|checked|yes|on)$/i;
export function sameValue(field, got, code = null) {
  if (got === undefined || got === null) return false;
  if (field.tag === 'ack' && field.value === 'checked') return got === true || TICKED.test(text(got));
  if (text(got) === text(field.value)) return true;
  if (field.kind === 'money') return sameMoney(field, got);
  return field.kind === 'phone' && samePhone(field.value, got, code);
}
