// The posting shape of a freelance marketplace project, for the free readers (freelance.mjs) and the paid Upwork answer (reader.mjs).
// A marketplace project has no employer name: the employer is the site's client, and the project's own link is its only key. Each one
// is "apply yourself": the person opens it and answers on the site. `marketplace` names the site; ingest reads it.
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const plain = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
export const plainText = plain;
export const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

// One marketplace project as an ingest posting. `salary` is {min, max, currency, period} or null.
// The one form of an unnamed client: references/review.md names the same text, and the review holds a job with it.
// Freelancer's API terms (section 5) ask that cached data is refreshed at least every 24 hours. A Freelancer.com project that everjobs keeps
// carries the id of the project and the time of its last read from the API (`readAt`): one that was not read in the last 24 hours is stale.
export const FREELANCER_FRESH_MS = 24 * 3600000;
export const freelancerStale = (j, now) => Boolean(j && j.marketplace === 'Freelancer.com' && j.freelancerId && !(Date.parse(j.readAt) > now - FREELANCER_FRESH_MS));

export const unnamedClient = (site) => `${site}, client not named`;

export function marketplacePosting({ site, title, url, postedAt = null, description = '', salary = null, employmentType = '', note = '' }) {
  const t = str(title).replace(/\s+/g, ' ');
  const link = str(url);
  if (!t || !/^https:\/\//.test(link)) return null;
  return {
    title: t,
    employer: unnamedClient(site),
    marketplace: site,
    city: '',
    region: '',
    country: '',
    remote: true,
    postedAt: postedAt || null,
    employmentType,
    salary,
    applyLinks: [{ url: link, publisher: site }],
    description: [plain(description).slice(0, 4000), note].filter(Boolean).join('\n\n'),
    sourceUrl: link,
  };
}

// "$100", "$1,500" or "100 USD" as one number, else null.
export const amountOf = (v) => {
  const m = /(\d[\d,]*(?:\.\d+)?)/.exec(str(v));
  return m ? Number(m[1].replace(/,/g, '')) : null;
};

// An Upwork job from the router's answer (the fields of reads.json `freelance_jobs`). Hourly jobs carry a rate range, fixed-price
// jobs a budget.
export function upworkPosting(r) {
  const hourly = /hour/i.test(r.jobType || '');
  const budget = amountOf(r.budget);
  const lo = typeof r.hourlyRateMin === 'number' ? r.hourlyRateMin : null;
  const hi = typeof r.hourlyRateMax === 'number' ? r.hourlyRateMax : null;
  const currency = r.currency || 'USD';
  const salary = hourly ? (lo !== null || hi !== null ? { min: lo, max: hi, currency, period: 'hour' } : null) : budget !== null ? { min: budget, max: budget, currency, period: 'project' } : null;
  const facts = [r.experienceLevel && `Experience level: ${r.experienceLevel}.`, r.duration && `Duration: ${r.duration}.`, r.paymentVerified === true && 'The client has a verified payment method.', typeof r.proposals === 'number' && `${r.proposals} proposals so far.`, Array.isArray(r.tags) && r.tags.length && `Skills: ${r.tags.join(', ')}.`].filter(Boolean).join(' ');
  return marketplacePosting({ site: 'Upwork', title: r.title, url: r.url, postedAt: r.createdUtc ? iso(Number(r.createdUtc) > 1e12 ? Number(r.createdUtc) : Number(r.createdUtc) * 1000) : null, description: r.description, salary, employmentType: hourly ? 'Freelance, hourly' : 'Freelance, fixed price', note: facts });
}
