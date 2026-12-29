import { checkToken, plainHttps } from '../systemkit.mjs';

// Teamtailor: a subdomain for each company (a region label "na" for some), and an RSS feed of 100 jobs a page. Many companies serve their
// career site on their own domain. Such a board is read at the same path there: its subdomain redirects to it (followed one time), or the
// board file names only the host, and then the board's token is "host_<host>".
const TOKEN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.na)?$/i;
const HOST = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.na)?)\.teamtailor\.com$/;
const JOB_PATH = /\/jobs\/(\d+)(-[A-Za-z0-9._~%-]*)?\/?$/;
const PAGE = 100;
const MAX_PAGES = 100;
const MAX_BYTES = 20 * 1024 * 1024;
const OWN = 'host_';
// A host an employer's own career site can have: a public looking name, so no address literal, no single label and no local name. The
// network door (net.mjs) also resolves the name and refuses a local or private address before each read.
const OWN_HOST = /^(?=.{4,253}$)(?!.*\.(?:local|localhost|internal)$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;
const ownHost = (h) => OWN_HOST.test(h) && h !== 'teamtailor.com' && !h.endsWith('.teamtailor.com');
const feed = (u) => plainHttps(u) && u.pathname === '/jobs.rss' && /^(\?offset=\d+)?$/.test(u.search);
const parsed = (s, base) => { try { return new URL(s, base); } catch { return null; } };
// Only a feed served by Teamtailor's own namespace counts on a host that the scripts do not know.
const MARK = /<rss[^>]*\sxmlns:tt="https:\/\/teamtailor\.com\/locations"/;

const tag = (xml, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1') : '';
};
const hostedUrl = (token, jobId, rest = '') => `https://${token}.teamtailor.com/jobs/${jobId}${rest}`;

function job(item, entry, company, h, own) {
  const text = (name, xml = item) => h.strip(tag(xml, name));
  const link = parsed(text('link'));
  const m = link && JOB_PATH.exec(link.pathname);
  const title = text('title');
  if (!m || !title) return null;
  // On an employer's own host, a job link must be on the host of its feed. On a Teamtailor subdomain the link's host is not used.
  if (own && (link.protocol !== 'https:' || link.host !== own)) return null;
  const places = (item.match(/<tt:location>[\s\S]*?<\/tt:location>/g) || []).map((l) => ({ name: text('tt:name', l), city: text('tt:city', l), country: text('tt:country', l) }));
  const first = places[0] || { city: '', country: '' };
  const status = text('remoteStatus');
  const all = places.map((p) => [p.city || p.name, p.country].filter(Boolean).join(', '));
  const url = own ? `https://${own}/jobs/${m[1]}${m[2] || ''}` : hostedUrl(entry.token, m[1], m[2] || '');
  const desc = h.strip(tag(item, 'description'));
  const posted = Date.parse(tag(item, 'pubDate'));
  return {
    url, ats: 'teamtailor', board: `teamtailor:${entry.token}`, title, company: entry.name || company || entry.token,
    city: first.city || '', region: '', country: first.country || '', remote: status === 'fully' || (!status && h.isRemote(title, ...all)),
    posted: Number.isFinite(posted) ? new Date(posted).toISOString() : null, type: '', salary: h.payOf(desc), applyLinks: [url], desc,
    ...h.withLoc(...all, status === 'fully' ? 'Remote' : ''), place: `${first.city || ''}|`, sourceId: m[1],
  };
}

export function pageOf(xml, entry, h, own = null) {
  if (!/<rss[\s>]/.test(xml) || !/<\/rss>\s*$/.test(xml) || (own && !MARK.test(xml))) return null;
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  const company = h.strip(tag(xml.split('<item>')[0], 'title'));
  const jobs = items.map((i) => job(i, entry, company, h, own)).filter(Boolean);
  return items.length && !jobs.length ? null : { items: items.length, jobs };
}

// The answer's text, up to the size limit: a longer one is not read.
async function textOf(res) {
  if (!res.body?.getReader) return res.text();
  const parts = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > MAX_BYTES) return null;
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

export default {
  name: 'teamtailor',
  allows: (u) => {
    const m = HOST.exec(u.hostname);
    return Boolean(m) && feed(u);
  },
  parseUrl: (u) => {
    const m = HOST.exec(u.hostname.toLowerCase());
    if (!m || m[1] === 'www' || m[1] === 'app') return null;
    const j = /^\/jobs\/(\d+)/.exec(u.pathname);
    return { token: m[1], jobId: j ? j[1] : null };
  },
  // The token of a board that a posting link names by its own host only, or null.
  rowToken: (url) => {
    const u = parsed(url);
    return u && plainHttps(u) && ownHost(u.hostname) && JOB_PATH.test(u.pathname) ? `${OWN}${u.hostname}` : null;
  },
  // Is `page` the posting `ep` on an employer's own host: the same host and job id. Undefined for a posting on a Teamtailor subdomain.
  ownPage: (ep, page) => {
    const a = parsed(ep.url);
    if (!a || !ownHost(a.hostname)) return undefined;
    const b = parsed(page);
    return Boolean(b) && b.protocol === 'https:' && b.host === a.host && /^\/jobs\/(\d+)/.exec(b.pathname)?.[1] === String(ep.jobId);
  },
  hostedUrl: (token, jobId) => (token.startsWith(OWN) ? `https://${token.slice(OWN.length)}/jobs/${jobId}` : hostedUrl(token, jobId)),
  apiUrl: (token) => {
    if (!String(token).startsWith(OWN)) return `https://${checkToken(TOKEN, token).toLowerCase()}.teamtailor.com/jobs.rss`;
    const host = String(token).slice(OWN.length).toLowerCase();
    if (!ownHost(host)) throw new Error('bad board token');
    return `https://${host}/jobs.rss`;
  },
  // A board is every page or nothing: a page that fails leaves the board unread.
  async read(entry, get, h) {
    let base = this.apiUrl(entry.token);
    let own = entry.token.startsWith(OWN) ? new URL(base).host : null;
    const request = (url) => get(url, 'application/rss+xml', own ? { ownHost: own } : {});
    const seen = new Set();
    const jobs = [];
    let partial = false;
    for (let n = 0; n < MAX_PAGES; n++) {
      let res = await request(n ? `${base}?offset=${n * PAGE}` : base);
      // A subdomain may answer with a redirect to the company's own domain: one hop, to the same feed path, and never a second one.
      if (!n && !own && res.status >= 300 && res.status < 400) {
        const to = parsed(res.headers?.get('location') || '', base);
        if (to && feed(to) && !to.search && (HOST.test(to.hostname) || ownHost(to.hostname))) {
          base = to.href;
          if (ownHost(to.hostname)) own = to.host;
          res = await request(base);
        }
      }
      if (res.status === 429) return { ok: false, reason: 'rate limited (429)' };
      if (res.status >= 300 && res.status < 400) return { ok: false, reason: 'the board redirects, which is not followed' };
      if (!res.ok) return { ok: false, reason: `http ${res.status}` };
      const xml = await textOf(res);
      if (xml === null) return { ok: false, reason: 'the feed is too large' };
      const page = pageOf(xml, entry, h, own);
      if (!page) return { ok: false, reason: 'unexpected answer shape' };
      // An item that is no job, or more than one page (a job can move between two reads of the feed), can hide a posting.
      partial ||= n > 0 || page.jobs.length < page.items;
      const fresh = page.jobs.filter((j) => !seen.has(j.sourceId));
      for (const j of fresh) { seen.add(j.sourceId); jobs.push(j); }
      if (page.items < PAGE) return jobs.length ? { ok: true, jobs, partial } : { ok: false, reason: 'no postings returned' };
      if (!fresh.length) return { ok: false, reason: 'the pages of the feed repeat' };
    }
    return { ok: false, reason: `more than ${MAX_PAGES} pages` };
  },
  // The first page of a board, for the callers that hold one parsed answer.
  normalize: (xml, entry, h) => pageOf(String(xml), entry, h)?.jobs ?? null,
};
