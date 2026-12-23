// The amounts and the currencies that a text about pay names.
const text = (v) => String(v ?? '').normalize('NFKC').trim();

const isCurrency = (c) => typeof c === 'string' && /^[A-Z]{3}$/.test(c) && Intl.supportedValuesOf('currency').includes(c);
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
// The currencies a text names, each as the list of what it can stand for: a bare "$" is any dollar, and says nothing next to a currency that is
// exact ("$150,000 USD", "USD ($)").
const SIGNS = { $: ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN', 'TWD'], US$: ['USD'], CA$: ['CAD'], C$: ['CAD'], A$: ['AUD'], AU$: ['AUD'], NZ$: ['NZD'], S$: ['SGD'], HK$: ['HKD'], MX$: ['MXN'], NT$: ['TWD'], R$: ['BRL'], '€': ['EUR'], '£': ['GBP'], '¥': ['JPY', 'CNY'], '₹': ['INR'] };
const MARK = /(?<![a-z])(?:[a-z]{0,2}\$|[a-z]{3}(?![a-z]))|[€£¥₹]/gi;
const markOf = (m) => SIGNS[m.toUpperCase()] || (isCurrency(m) ? [m] : null);
export function currenciesIn(v) {
  const all = (text(v).match(MARK) || []).map(markOf).filter(Boolean);
  const exact = all.filter((c) => c.length === 1);
  return exact.length ? exact : all;
}
// A text says which currency its pay is in: a code, or a sign that only one currency has.
export const saysCurrency = (v) => currenciesIn(v).some((c) => c.length === 1);
