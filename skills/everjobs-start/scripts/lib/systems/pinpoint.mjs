import { LABEL, checkToken, plainHttps } from '../systemkit.mjs';

// Pinpoint: a subdomain for each company and its job postings JSON. The answer has no country and no date posted.
const HOST = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.pinpointhq\.com$/;
const JOB_PATH = /\/postings\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;
const hostedUrl = (token, jobId) => `https://${token}.pinpointhq.com/en/postings/${jobId}`;

export default {
  name: 'pinpoint',
  allows: (u) => HOST.test(u.hostname) && plainHttps(u) && u.pathname === '/postings.json' && !u.search,
  parseUrl: (u) => {
    const m = HOST.exec(u.hostname.toLowerCase());
    if (!m || m[1] === 'www' || m[1] === 'app') return null;
    const j = JOB_PATH.exec(u.pathname);
    return { token: m[1], jobId: j ? j[1] : null };
  },
  hostedUrl,
  apiUrl: (token) => `https://${checkToken(LABEL, token).toLowerCase()}.pinpointhq.com/postings.json`,
  normalize(json, entry, h) {
    if (!json || !Array.isArray(json.data)) return null;
    const out = [];
    let partial = false;
    for (const j of json.data) {
      const m = j && typeof j.title === 'string' ? JOB_PATH.exec(String(j.path || j.url || '')) : null;
      if (!m) { partial = true; continue; }
      const loc = j.location || {};
      const url = hostedUrl(entry.token, m[1]);
      const desc = h.strip([j.description, j.key_responsibilities, j.skills_knowledge_expertise, j.benefits].filter(Boolean).join(' '));
      const remote = j.workplace_type === 'remote';
      out.push({
        url, ats: 'pinpoint', board: `pinpoint:${entry.token}`, title: j.title, company: entry.name || entry.token,
        city: loc.city || '', region: loc.province || '', country: '', remote, posted: null, type: j.employment_type_text || '',
        salary: (j.compensation_visible && typeof j.compensation === 'string' && j.compensation.slice(0, 120)) || h.payOf(desc), applyLinks: [url], desc,
        ...h.withLoc([loc.city, loc.province].filter(Boolean).join(', '), loc.name, remote ? 'Remote' : ''), place: `${loc.city || ''}|${loc.province || ''}`, sourceId: m[1],
      });
    }
    return json.data.length && !out.length ? null : Object.assign(out, { partial });
  },
};
