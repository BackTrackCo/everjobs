// One job as one short line for a message to the person: "Company, Title · Place · Pay". The first report's pick lists the jobs this
// way.

// A yearly pay range in US dollars, euros or pounds, as "$200K–$320K". Anything else (more than one tier, one amount, an hourly or monthly
// pay, another currency) is null and the line leaves pay out: a short pay that is wrong is worse than none.
const SIGN = { USD: '$', EUR: '€', GBP: '£' };
const NOT_YEARLY = /\b(?:hour|hr|day|week|month|hourly|daily|weekly|monthly)\b/i;
export function payShort(tiers) {
  const [t] = tiers || [];
  if (!t || tiers.length !== 1 || (t.period || 'year') !== 'year' || NOT_YEARLY.test(t.text || '')) return null;
  const sign = t.currency ? SIGN[t.currency] : Object.values(SIGN).includes(t.sign) ? t.sign : null;
  if (!sign || !(t.min >= 1000 && t.max > t.min)) return null;
  return [t.min, t.max].map((n) => `${sign}${Math.round(n / 1000)}K`).join('–');
}

// Where the job is, in a few words: the city (else the region or the country), and remote when the job is remote.
const placeShort = (j) => {
  const at = String(j.city || j.region || j.country || '').trim();
  if (!j.remote || /\bremote\b/i.test(at)) return at;
  return at ? `${at} or remote` : 'Remote';
};

export const jobLine = (j) => [`${j.company}, ${j.title}`, placeShort(j), payShort(j.pay)].filter(Boolean).join(' · ');
