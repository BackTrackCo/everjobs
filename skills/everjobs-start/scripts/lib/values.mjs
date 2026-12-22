// Is what the form shows the value the sheet has? A site may write a value its own way ("$150,000" for 150000, "(415) 555-0134" for
// +14155550134). The field's kind says which difference is only a format. Anything this cannot tell is a no.
const text = (v) => String(v ?? '').normalize('NFKC').replace(/\r\n?/g, '\n').trim();

// ---- phone and date -----------------------------------------------------------------------------------------------------------------------
// The person's number has its country code. With none it is no phone yet: nobody said which country it is in, so the person is asked.
const digits = (v) => text(v).replace(/\D/g, '');
export const isPhone = (v) => text(v).startsWith('+') && digits(v).length >= 8 && digits(v).length <= 15;
// The same digits, or the same with no country code (one digit when it starts with 1 or 7, else two or three) and maybe a 0 in front.
function samePhone(want, got) {
  const [mine, its] = [digits(want), digits(got)];
  if (its === mine || text(got).startsWith('+')) return its === mine;
  return ('17'.includes(mine[0]) ? [1] : [2, 3]).some((n) => [mine.slice(n), `0${mine.slice(n)}`].includes(its));
}
// The country picker that belongs to a phone field shows the dial code of the person's own number ("+1", "Canada +1"). With no dial code it is a
// no: a question about where the person lives shows none.
export const countryOfPhone = (number, got) => { const code = /\+\s?(\d{1,3})\b/.exec(text(got)); return Boolean(code) && digits(number).startsWith(code[1]); };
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
// The currencies a sign can stand for. A bare dollar sign is any dollar.
const SIGNS = { $: /^(USD|CAD|AUD|NZD|SGD|HKD|MXN|TWD)$/, US$: /^USD$/, CA$: /^CAD$/, C$: /^CAD$/, A$: /^AUD$/, AU$: /^AUD$/, NZ$: /^NZD$/, S$: /^SGD$/, HK$: /^HKD$/, MX$: /^MXN$/, NT$: /^TWD$/, R$: /^BRL$/, '€': /^EUR$/, '£': /^GBP$/, '¥': /^(JPY|CNY)$/, '₹': /^INR$/ };
const signFits = (sign, currency) => Boolean(SIGNS[sign] && SIGNS[sign].test(currency));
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
  return field.kind === 'phone' && samePhone(field.value, got);
}
