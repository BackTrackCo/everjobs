import { LABEL, checkToken, plainHttps } from '../systemkit.mjs';

// Recruitee: a subdomain for each company and its public careers site API.
const HOST = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.recruitee\.com$/;
const SLUG = /^[A-Za-z0-9._~%-]+$/;
const hostedUrl = (token, jobId) => `https://${token}.recruitee.com/o/${jobId}`;
const payText = (s) => {
  const min = Number(s?.min) || null;
  const max = Number(s?.max) || null;
  if (!min && !max) return null;
  const range = min && max && min !== max ? `${min}-${max}` : `${min || max}`;
  const period = String(s.period || '').toLowerCase();
  return `${range} ${/^[A-Z]{3}$/.test(s.currency || '') ? s.currency : ''}`.trim() + (period && period !== 'year' ? ` per ${period}` : '');
};

export default {
  name: 'recruitee',
  allows: (u) => HOST.test(u.hostname) && plainHttps(u) && u.pathname === '/api/offers/' && !u.search,
  parseUrl: (u) => {
    const m = HOST.exec(u.hostname.toLowerCase());
    if (!m || m[1] === 'www' || m[1] === 'api') return null;
    const p = u.pathname.split('/').filter(Boolean);
    return { token: m[1], jobId: p[0] === 'o' ? p[1] || null : null };
  },
  hostedUrl,
  apiUrl: (token) => `https://${checkToken(LABEL, token).toLowerCase()}.recruitee.com/api/offers/`,
  normalize(json, entry, h) {
    if (!json || !Array.isArray(json.offers)) return null;
    const out = [];
    let partial = false;
    for (const j of json.offers) {
      // an offer that is not published is off the board; one with no title or slug says nothing
      if (j?.status && j.status !== 'published') continue;
      if (!j || typeof j.title !== 'string' || !SLUG.test(String(j.slug || ''))) { partial = true; continue; }
      const list = Array.isArray(j.locations) && j.locations.length ? j.locations : [j];
      const all = list.map((l) => [l.city, l.state || l.state_name, l.country].filter(Boolean).join(', '));
      const first = list[0] || {};
      const url = hostedUrl(entry.token, j.slug);
      const desc = h.strip([j.description, j.requirements].filter(Boolean).join(' '));
      const posted = Date.parse(String(j.published_at || j.created_at || '').replace(' UTC', 'Z').replace(' ', 'T'));
      const remote = j.remote === true;
      out.push({
        url, ats: 'recruitee', board: `recruitee:${entry.token}`, title: j.title, company: entry.name || j.company_name || entry.token,
        city: first.city || '', region: first.state || first.state_name || '', country: first.country || '', remote,
        posted: Number.isFinite(posted) ? new Date(posted).toISOString() : null, type: j.employment_type_code || '',
        salary: payText(j.salary) || h.payOf(desc), applyLinks: [url], desc,
        ...h.withLoc(j.location, all, remote ? 'Remote' : ''), place: `${first.city || ''}|${first.state || first.state_name || ''}`, sourceId: String(j.slug),
      });
    }
    return json.offers.length && !out.length ? null : Object.assign(out, { partial });
  },
};
