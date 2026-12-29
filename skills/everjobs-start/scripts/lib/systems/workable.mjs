import { checkToken, plainHttps } from '../systemkit.mjs';

// Workable: one host for all companies, and the public read of its careers widget (`details=true` carries the posting text).
const TOKEN = /^[a-z0-9](?:[a-z0-9_-]{0,80})$/i;
const HOST = 'apply.workable.com';
const CODE = /^[A-Za-z0-9]{6,16}$/;
const hostedUrl = (token, jobId) => `https://${HOST}/${token}/j/${jobId}`;

export default {
  name: 'workable',
  hosts: [HOST],
  pauseMs: 1000,
  allows: (u) => u.hostname === HOST && plainHttps(u) && /^\/api\/v1\/widget\/accounts\/[A-Za-z0-9_-]+$/.test(u.pathname) && u.search === '?details=true',
  parseUrl: (u) => {
    if (u.hostname.toLowerCase() !== HOST) return null;
    const p = u.pathname.split('/').filter(Boolean);
    if (p[0] === 'api') return null;
    if (p[0] === 'j') return { token: null, jobId: p[1] || null };
    return { token: p[0] || null, jobId: p[1] === 'j' ? p[2] || null : null };
  },
  hostedUrl,
  apiUrl: (token) => `https://apply.workable.com/api/v1/widget/accounts/${checkToken(TOKEN, token)}?details=true`,
  normalize(json, entry, h) {
    if (!json || !Array.isArray(json.jobs)) return null;
    // A job that is open in several places comes as one entry for each place, under one shortcode: they are one job with all its places.
    const byCode = new Map();
    let partial = false;
    for (const j of json.jobs) {
      if (!j || typeof j.title !== 'string' || !CODE.test(String(j.shortcode || ''))) { partial = true; continue; }
      byCode.set(j.shortcode, [...(byCode.get(j.shortcode) || []), j]);
    }
    const text = (l) => [l.city, l.region || l.state, l.country].filter(Boolean).join(', ');
    const out = [];
    for (const entries of byCode.values()) {
      const j = entries[0];
      const listed = entries.flatMap((e) => (Array.isArray(e.locations) && e.locations.length ? e.locations.filter((l) => l && !l.hidden) : [e]));
      // One order on every read, whatever order the entries come in: an unchanged job keeps its hash. A place with a city comes first.
      const list = [...new Map(listed.map((l) => [text(l), l])).values()].sort((a, b) => Boolean(b.city) - Boolean(a.city) || text(a).localeCompare(text(b)));
      const all = list.map(text);
      const first = list[0] || {};
      const url = hostedUrl(entry.token, j.shortcode);
      const desc = h.strip(j.description);
      const remote = entries.some((e) => e.telecommuting === true);
      out.push({
        url, ats: 'workable', board: `workable:${entry.token}`, title: j.title, company: entry.name || json.name || entry.token,
        city: first.city || '', region: first.region || first.state || '', country: first.country || '', remote,
        posted: j.published_on || null, type: j.employment_type || '', salary: h.payOf(desc), applyLinks: [url], desc,
        ...h.withLoc(...all, remote ? 'Remote' : ''), place: `${first.city || ''}|${first.region || first.state || ''}`, sourceId: String(j.shortcode),
        ...(list.length > 1 ? { openInEachPlace: true } : {}),
      });
    }
    return json.jobs.length && !out.length ? null : Object.assign(out, { partial });
  },
};
