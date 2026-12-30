import { LABEL, checkToken, plainHttps } from '../systemkit.mjs';

// The hiring systems that answer one public read with the whole board as a list of jobs. One entry of SITES for each. What is common to
// them is below the list: the address shape, the loop over the jobs and the stored job.
//   name, list        the id in a board ("name:token"), and the key of the job list in the answer
//   domain, feed      a subdomain of `domain` for each company, read at the path `feed`
//   reserved          subdomains that are no company
//   jobId(u)          the job id that a posting link names, or null
//   posting           the path of a posting on the company's subdomain, before the job id
//   host, address     instead of the five above, for one host for all companies: its own token shape and addresses
//   offBoard(job)     true for a job that the answer lists and the board does not
//   id(job)           the job's id, or null for an entry that says nothing about a job
//   mergeById         entries with one id are one job
//   read(jobs, json, h)  the fields of one job. `jobs` holds its entries, one without mergeById. `places` goes to h.withLoc.
const PINPOINT_JOB = /\/postings\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;
const SLUG = /^[A-Za-z0-9._~%-]+$/;
const WORKABLE = 'apply.workable.com';
const WORKABLE_TOKEN = /^[a-z0-9](?:[a-z0-9_-]{0,80})$/i;
const CODE = /^[A-Za-z0-9]{6,16}$/;
const pathParts = (u) => u.pathname.split('/').filter(Boolean);
const payText = (s) => {
  const min = Number(s?.min) || null;
  const max = Number(s?.max) || null;
  if (!min && !max) return null;
  const range = min && max && min !== max ? `${min}-${max}` : `${min || max}`;
  const period = String(s.period || '').toLowerCase();
  return `${range} ${/^[A-Z]{3}$/.test(s.currency || '') ? s.currency : ''}`.trim() + (period && period !== 'year' ? ` per ${period}` : '');
};

const SITES = [
  {
    // The answer has no country and no date posted.
    name: 'pinpoint', list: 'data',
    domain: 'pinpointhq.com', feed: '/postings.json', reserved: ['www', 'app'],
    posting: '/en/postings/', jobId: (u) => PINPOINT_JOB.exec(u.pathname)?.[1] ?? null,
    id: (j) => PINPOINT_JOB.exec(String(j.path || j.url || ''))?.[1],
    read([j]) {
      const loc = j.location || {};
      const remote = j.workplace_type === 'remote';
      return {
        city: loc.city || '', region: loc.province || '', country: '', remote, posted: null, type: j.employment_type_text || '',
        salary: j.compensation_visible && typeof j.compensation === 'string' && j.compensation.slice(0, 120),
        text: [j.description, j.key_responsibilities, j.skills_knowledge_expertise, j.benefits].filter(Boolean).join(' '),
        places: [[loc.city, loc.province].filter(Boolean).join(', '), loc.name],
      };
    },
  },
  {
    // The public careers site API.
    name: 'recruitee', list: 'offers',
    domain: 'recruitee.com', feed: '/api/offers/', reserved: ['www', 'api'],
    posting: '/o/', jobId: (u) => (pathParts(u)[0] === 'o' ? pathParts(u)[1] || null : null),
    offBoard: (j) => j.status && j.status !== 'published',
    id: (j) => (SLUG.test(String(j.slug || '')) ? j.slug : null),
    read([j]) {
      const list = Array.isArray(j.locations) && j.locations.length ? j.locations : [j];
      const all = list.map((l) => [l.city, l.state || l.state_name, l.country].filter(Boolean).join(', '));
      const first = list[0] || {};
      const posted = Date.parse(String(j.published_at || j.created_at || '').replace(' UTC', 'Z').replace(' ', 'T'));
      return {
        company: j.company_name, city: first.city || '', region: first.state || first.state_name || '', country: first.country || '',
        remote: j.remote === true, posted: Number.isFinite(posted) ? new Date(posted).toISOString() : null, type: j.employment_type_code || '',
        salary: payText(j.salary), text: [j.description, j.requirements].filter(Boolean).join(' '), places: [j.location, all],
      };
    },
  },
  {
    // The public read of its careers widget (`details=true` carries the posting text).
    name: 'workable', list: 'jobs',
    host: WORKABLE,
    pauseMs: 1000,
    address: {
      allows: (u) => u.hostname === WORKABLE && plainHttps(u) && /^\/api\/v1\/widget\/accounts\/[A-Za-z0-9_-]+$/.test(u.pathname) && u.search === '?details=true',
      parseUrl: (u) => {
        if (u.hostname.toLowerCase() !== WORKABLE) return null;
        const p = pathParts(u);
        if (p[0] === 'api') return null;
        if (p[0] === 'j') return { token: null, jobId: p[1] || null };
        return { token: p[0] || null, jobId: p[1] === 'j' ? p[2] || null : null };
      },
      hostedUrl: (token, jobId) => `https://${WORKABLE}/${token}/j/${jobId}`,
      apiUrl: (token) => `https://${WORKABLE}/api/v1/widget/accounts/${checkToken(WORKABLE_TOKEN, token)}?details=true`,
    },
    // A job that is open in several places comes as one entry for each place, under one shortcode: they are one job with all its places.
    id: (j) => (CODE.test(String(j.shortcode || '')) ? j.shortcode : null),
    mergeById: true,
    read(entries, json) {
      const [j] = entries;
      const text = (l) => [l.city, l.region || l.state, l.country].filter(Boolean).join(', ');
      const listed = entries.flatMap((e) => (Array.isArray(e.locations) && e.locations.length ? e.locations.filter((l) => l && !l.hidden) : [e]));
      // One order on every read, whatever order the entries come in: an unchanged job keeps its hash. A place with a city comes first.
      const list = [...new Map(listed.map((l) => [text(l), l])).values()].sort((a, b) => Boolean(b.city) - Boolean(a.city) || text(a).localeCompare(text(b)));
      const first = list[0] || {};
      return {
        company: json.name, city: first.city || '', region: first.region || first.state || '', country: first.country || '',
        remote: entries.some((e) => e.telecommuting === true), posted: j.published_on || null, type: j.employment_type || '',
        text: j.description, places: list.map(text), more: list.length > 1 ? { openInEachPlace: true } : {},
      };
    },
  },
];

// The addresses of a system with a subdomain for each company.
function subdomains({ domain, feed, reserved, posting, jobId }) {
  const host = new RegExp(`^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\\.${domain.replaceAll('.', '\\.')}$`);
  return {
    allows: (u) => host.test(u.hostname) && plainHttps(u) && u.pathname === feed && !u.search,
    parseUrl: (u) => {
      const m = host.exec(u.hostname.toLowerCase());
      if (!m || reserved.includes(m[1])) return null;
      return { token: m[1], jobId: jobId(u) };
    },
    hostedUrl: (token, id) => `https://${token}.${domain}${posting}${id}`,
    apiUrl: (token) => `https://${checkToken(LABEL, token).toLowerCase()}.${domain}${feed}`,
  };
}

// An answer as the jobs that boards.mjs stores, or null when it has another shape. `partial` says that an entry was left out.
function normalize(site, hostedUrl, json, entry, h) {
  const listed = json?.[site.list];
  if (!Array.isArray(listed)) return null;
  const found = new Map();
  let partial = false;
  for (const j of listed) {
    if (j && site.offBoard?.(j)) continue;
    const id = j && typeof j.title === 'string' ? site.id(j) : null;
    if (!id) { partial = true; continue; }
    const key = site.mergeById ? id : j;
    if (!found.has(key)) found.set(key, { id, jobs: [] });
    found.get(key).jobs.push(j);
  }
  const out = [...found.values()].map(({ id, jobs }) => {
    const f = site.read(jobs, json, h);
    const url = hostedUrl(entry.token, id);
    const desc = h.strip(f.text);
    return {
      url, ats: site.name, board: `${site.name}:${entry.token}`, title: jobs[0].title, company: entry.name || f.company || entry.token,
      city: f.city, region: f.region, country: f.country, remote: f.remote, posted: f.posted, type: f.type,
      salary: f.salary || h.payOf(desc), applyLinks: [url], desc,
      ...h.withLoc(...f.places, f.remote ? 'Remote' : ''), place: `${f.city}|${f.region}`, sourceId: String(id), ...f.more,
    };
  });
  return listed.length && !out.length ? null : Object.assign(out, { partial });
}

export default SITES.map((site) => {
  const address = site.address || subdomains(site);
  return {
    name: site.name,
    ...(site.host ? { hosts: [site.host] } : {}),
    pauseMs: site.pauseMs,
    ...address,
    normalize: (json, entry, h) => normalize(site, address.hostedUrl, json, entry, h),
  };
});
