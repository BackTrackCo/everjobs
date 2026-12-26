import { checkToken, plainHttps } from '../systemkit.mjs';

// Teamtailor: a subdomain for each company (a region label "na" for some), and an RSS feed of 100 jobs a page. A company that serves its
// jobs on its own domain answers with a redirect, which is not followed: that board is reported as not read.
const TOKEN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.na)?$/i;
const HOST = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.na)?)\.teamtailor\.com$/;
const JOB_PATH = /\/jobs\/(\d+)(-[A-Za-z0-9._~%-]*)?\/?$/;
const PAGE = 100;
const MAX_PAGES = 100;

const tag = (xml, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1') : '';
};
const hostedUrl = (token, jobId, rest = '') => `https://${token}.teamtailor.com/jobs/${jobId}${rest}`;

function job(item, entry, company, h) {
  const text = (name, xml = item) => h.strip(tag(xml, name));
  let m = null;
  try { m = JOB_PATH.exec(new URL(text('link')).pathname); } catch { /* no link, no job */ }
  const title = text('title');
  if (!m || !title) return null;
  const places = (item.match(/<tt:location>[\s\S]*?<\/tt:location>/g) || []).map((l) => ({ name: text('tt:name', l), city: text('tt:city', l), country: text('tt:country', l) }));
  const first = places[0] || { city: '', country: '' };
  const status = text('remoteStatus');
  const all = places.map((p) => [p.city || p.name, p.country].filter(Boolean).join(', '));
  const url = hostedUrl(entry.token, m[1], m[2] || '');
  const desc = h.strip(tag(item, 'description'));
  const posted = Date.parse(tag(item, 'pubDate'));
  return {
    url, ats: 'teamtailor', board: `teamtailor:${entry.token}`, title, company: entry.name || company || entry.token,
    city: first.city || '', region: '', country: first.country || '', remote: status === 'fully' || (!status && h.isRemote(title, ...all)),
    posted: Number.isFinite(posted) ? new Date(posted).toISOString() : null, type: '', salary: h.payOf(desc), applyLinks: [url], desc,
    ...h.withLoc(...all, status === 'fully' ? 'Remote' : ''), place: `${first.city || ''}|`, sourceId: m[1],
  };
}

export function pageOf(xml, entry, h) {
  if (!/<rss[\s>]/.test(xml) || !/<\/rss>\s*$/.test(xml)) return null;
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  const company = h.strip(tag(xml.split('<item>')[0], 'title'));
  const jobs = items.map((i) => job(i, entry, company, h)).filter(Boolean);
  return items.length && !jobs.length ? null : { items: items.length, jobs };
}

export default {
  name: 'teamtailor',
  allows: (u) => {
    const m = HOST.exec(u.hostname);
    return Boolean(m) && plainHttps(u) && u.pathname === '/jobs.rss' && /^(\?offset=\d+)?$/.test(u.search);
  },
  parseUrl: (u) => {
    const m = HOST.exec(u.hostname.toLowerCase());
    if (!m || m[1] === 'www' || m[1] === 'app') return null;
    const j = /^\/jobs\/(\d+)/.exec(u.pathname);
    return { token: m[1], jobId: j ? j[1] : null };
  },
  hostedUrl: (token, jobId) => hostedUrl(token, jobId),
  apiUrl: (token) => `https://${checkToken(TOKEN, token).toLowerCase()}.teamtailor.com/jobs.rss`,
  // A board is every page or nothing: a page that fails leaves the board unread.
  async read(entry, get, h) {
    const base = this.apiUrl(entry.token);
    const seen = new Set();
    const jobs = [];
    for (let n = 0; n < MAX_PAGES; n++) {
      const res = await get(n ? `${base}?offset=${n * PAGE}` : base, 'application/rss+xml');
      if (res.status === 429) return { ok: false, reason: 'rate limited (429)' };
      if (res.status >= 300 && res.status < 400) return { ok: false, reason: 'the board is on another domain (a redirect), which is not read' };
      if (!res.ok) return { ok: false, reason: `http ${res.status}` };
      const page = pageOf(await res.text(), entry, h);
      if (!page) return { ok: false, reason: 'unexpected answer shape' };
      const fresh = page.jobs.filter((j) => !seen.has(j.sourceId));
      for (const j of fresh) { seen.add(j.sourceId); jobs.push(j); }
      if (page.items < PAGE) return jobs.length ? { ok: true, jobs } : { ok: false, reason: 'no postings returned' };
      if (!fresh.length) return { ok: false, reason: 'the pages of the feed repeat' };
    }
    return { ok: false, reason: `more than ${MAX_PAGES} pages` };
  },
  // The first page of a board, for the callers that hold one parsed answer.
  normalize: (xml, entry, h) => pageOf(String(xml), entry, h)?.jobs ?? null,
};
