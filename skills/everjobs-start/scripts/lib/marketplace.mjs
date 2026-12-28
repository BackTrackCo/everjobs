// The posting shape of a freelance marketplace project, for the free readers (freelance.mjs).
// A marketplace project has no employer name: the employer is the site's client, and the project's own link is its only key. Each one
// is "apply yourself": the person opens it and answers on the site. `marketplace` names the site, results.mjs reads it.
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const plain = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
export const plainText = plain;
export const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

// One marketplace project as an ingest posting. `salary` is {min, max, currency, period} or null.
// The one form of an unnamed client: references/slice.md names the same text, and the review holds a job with it.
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
