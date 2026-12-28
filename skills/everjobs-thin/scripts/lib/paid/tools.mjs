// The paid tools that a search may name, what each call sends, and how its answer becomes the hand-in that results.mjs takes.
import { ALL_SYSTEMS, parseBoardUrl } from '../find/boards.mjs';
import { graph } from '../find/graph.mjs';
import { upworkPosting } from '../find/marketplace.mjs';

const DAY = 86400000;
const since = (e, now) => new Date(now - e.days * DAY).toISOString().slice(0, 10);
// `noSave`: the seller's terms allow immediate use only, so its answer is never written to disk.
export const TOOLS = {
  'exa-search': { max: 400, noSave: true, web: true, input: (e) => ({ query: e.query, type: 'lite', numResults: 10, ...(e.hosts.length ? { includeDomains: e.hosts } : {}) }) },
  'openwebninja-jsearch': { max: 300, country: true, input: (e) => ({ query: e.query, num_pages: 20, date_posted: e.days <= 1 ? 'today' : e.days <= 3 ? '3days' : e.days <= 7 ? 'week' : 'month', ...(e.remote ? { work_from_home: true } : {}), ...(e.country ? { country: e.country } : {}) }) },
  'anyapi-x-search': { max: 500, posts: true, input: (e, now) => ({ query: /\bsince:/.test(e.query) ? e.query : `${e.query} since:${since(e, now)}`, queryType: 'Latest' }) },
  'anyapi-linkedin-search-posts': { max: 300, posts: true, notFound404: true, input: (e) => ({ query: e.query, datePosted: e.days <= 1 ? 'last-day' : e.days <= 7 ? 'last-week' : 'last-month' }) },
  'anyapi-upwork-jobs': { max: 100, input: (e) => ({ query: e.query, sort: 'newest', preferQuality: 'best_quality', limit: 25 }) },
  'career-sites': { off: true },
};
export const POSTING_READ = { tool: 'exa-contents', usd: 0.001 };
export const noSave = (tool) => tool === POSTING_READ.tool || tool.startsWith('companyenrich-') || Boolean(TOOLS[tool]?.noSave);

// The price from the tool's own spec, else the table. A spec that prices another way than by the call gives no price: nothing is paid.
export function priceOf(tool, spec) {
  if (/Price:/i.test(spec.text || '')) return Number((/Price:\s*\$\s*(\d+(?:\.\d+)?) per call/i.exec(spec.text) || [])[1]) || null;
  return (tool === POSTING_READ.tool ? POSTING_READ.usd : graph().paidSearches[tool]?.usd) || null;
}

// ---- nothing is paid for what a free read gives ----
const FREE_HOSTS = ['ycombinator.com', 'weworkremotely.com', 'himalayas.app'];
const free = (h) => {
  const host = h.split('/')[0].replace(/^www\./, '');
  return ALL_SYSTEMS.includes(parseBoardUrl(`https://${h}`)?.ats) || FREE_HOSTS.some((f) => host === f || host.endsWith(`.${f}`));
};
export const onlyFree = (hosts, query) => {
  const all = hosts.length ? hosts : [...query.matchAll(/(?:^|\s)site:([^\s)]+)/gi)].map((m) => m[1].toLowerCase());
  return all.length > 0 && all.every(free);
};

// ---- the entries of a search file ----
const FIELDS = ['query', 'host', 'remote', 'country', 'days'];
const text = (v) => (typeof v === 'string' ? v.trim() : '');
export function searchEntries(raw, personal) {
  if (!Array.isArray(raw) || !raw.length) return { faults: ['the file is a JSON list: [{"tool": "<id>", "input": {"query": "..."}}]'] };
  const faults = [];
  const entries = raw.map((r, i) => {
    const bad = (what) => { faults.push(`[${i}] ${what}`); };
    const f = r?.input;
    const t = Object.hasOwn(TOOLS, r?.tool || '') ? TOOLS[r.tool] : null;
    if (!t) return bad(`tool is one of ${Object.keys(TOOLS).join(', ')}`);
    if (t.off) return bad(`${r.tool} is switched off`);
    if (!f || typeof f !== 'object' || Object.keys(r).some((k) => !['tool', 'input'].includes(k)) || Object.keys(f).some((k) => !FIELDS.includes(k))) return bad(`an entry is {tool, input}, and input holds ${FIELDS.join(', ')}`);
    const query = text(f.query).replace(/\s+/g, ' ');
    if (!query || query.length > t.max) return bad(`input.query is 1 to ${t.max} characters`);
    let hosts = f.host === undefined ? [] : [f.host].flat().map((h) => text(h).toLowerCase());
    if (hosts.length && (!t.web || !hosts.every((h) => h === 'boards' || /^[a-z0-9][a-z0-9.-]*(\/\S*)?$/.test(h)))) return bad('input.host is a host name, a list of them or "boards", for exa-search only');
    hosts = [...new Set(hosts.flatMap((h) => (h === 'boards' ? ['jobs.ashbyhq.com', 'job-boards.greenhouse.io', 'boards.greenhouse.io', 'jobs.lever.co'] : [h])))];
    if (hosts.length > 20) return bad('input.host holds 20 hosts at most');
    if (f.remote !== undefined && typeof f.remote !== 'boolean') return bad('input.remote is true or false');
    if (f.country !== undefined && !(t.country && /^[a-z]{2}$/i.test(f.country))) return bad('input.country is a two-letter code, for openwebninja-jsearch only');
    if (f.days !== undefined && !(Number.isInteger(f.days) && f.days >= 1)) return bad('input.days is a whole number of days');
    const named = personal(`${query} ${hosts.join(' ')}`);
    if (named) return bad(`holds the person's ${named}: a search names no one`);
    return { tool: r.tool, query, hosts, remote: f.remote === true, country: f.country ? f.country.toLowerCase() : null, days: f.days || 30 };
  });
  return { faults, entries };
}

// What no query holds: the person's name, email, phone and profile handles, as their resume and their document give them.
export function personalOf(resume, document) {
  const both = `${resume}\n${document}`;
  const out = [];
  const add = (label, value) => out.push({ label, value: value.toLowerCase() });
  for (const e of both.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g) || []) {
    add('email', e);
    const parts = e.split('@')[0].split(/[._-]+/).filter((p) => /^[a-z]{2,}$/i.test(p));
    if (parts.length > 1) add('name', parts.join(' '));
  }
  for (const m of both.match(/\+?\d[\d ().-]{5,}\d/g) || []) { const d = m.replace(/\D/g, ''); if (d.length >= 10 && d.length <= 15) out.push({ label: 'phone', digits: d.slice(-10) }); }
  for (const m of both.matchAll(/(?:linkedin\.com\/in|github\.com)\/([A-Za-z0-9_-]{5,})(?=\/?(?:[\s)\],;|?#.!:]|$))/gi)) add('profile link', m[1]);
  const line = (name) => [...document.matchAll(new RegExp(`^[\\s*-]*${name}:\\s*(.+?)\\s*$`, 'gim'))].map((m) => m[1]);
  for (const name of [...line('(?:full )?name'), line('first name').concat(line('last name')).join(' ')]) if (name.trim().split(/\s+/).length > 1) add('name', name.trim());
  for (const p of line('(?:phone|mobile)(?: number)?')) { const d = p.replace(/\D/g, ''); if (d.length >= 7) out.push({ label: 'phone', digits: d.slice(-10) }); }
  // The name stands in one of the first lines of a resume, and one of its words shows in an email's part before the @. A title does not.
  const locals = (both.match(/[A-Za-z0-9._%+-]+(?=@)/g) || []).join(' ').toLowerCase();
  const name = resume.split('\n').slice(0, 5).flatMap((l) => l.split(/[|,]| - /)).map((p) => p.replace(/^[\s#*]+|[\s*]+$/g, '').split(/\s+/))
    .find((w) => w.length >= 2 && w.length <= 4 && !/\d/.test(w.join('')) && w.some((x) => x.length >= 3 && locals.includes(x.toLowerCase())));
  if (name) add('name', name.join(' '));
  return (q) => {
    const t = q.toLowerCase();
    return out.find((x) => (x.value ? t.includes(x.value) : t.replace(/\D/g, '').includes(x.digits)))?.label || null;
  };
}

// ---- the answer to a hand-in ----
const at = (o, p) => p.split('.').reduce((v, k) => (v && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), o);
const first = (o, names) => { for (const n of names.split(' ')) { const v = at(o, n); if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) return v; } return ''; };
const str = (o, names) => { const v = first(o, names); return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; };
const num = (o, names) => { const v = first(o, names); return typeof v === 'number' ? v : null; };
const date = (v) => { const d = typeof v === 'number' ? v * (v > 1e12 ? 1 : 1000) : Date.parse(v); return v && d > 0 ? new Date(d).toISOString() : null; };
const http = (u) => /^https?:\/\//i.test(u);
function lists(v, out = [], depth = 0) {
  if (Array.isArray(v)) out.push(v);
  else if (v && typeof v === 'object' && depth < 5) for (const x of Object.values(v)) lists(x, out, depth + 1);
  return out;
}
// The list of the answer whose items give the most rows. null: there are items and none can be read.
export function rowsOf(result, row) {
  const all = lists(result);
  const best = all.map((l) => l.filter((x) => x && typeof x === 'object').map(row).filter(Boolean)).sort((a, b) => b.length - a.length)[0] || [];
  return best.length || !all.some((l) => l.some((x) => x && typeof x === 'object')) ? best : null;
}

const posting = (r) => {
  const title = str(r, 'job_title title');
  const employer = str(r, 'employer_name employer company_name companyName company');
  if (!title || !employer) return null;
  const country = str(r, 'job_country country');
  const options = [first(r, 'apply_options applyOptions')].flat().map((o) => ({ url: str(o, 'apply_link applyLink url link'), publisher: str(o, 'publisher') })).filter((o) => http(o.url));
  const own = str(r, 'job_apply_link apply_link applyUrl apply_url');
  if (http(own) && !options.some((o) => o.url === own)) options.unshift({ url: own, publisher: str(r, 'job_publisher publisher') });
  const [min, max] = [num(r, 'job_min_salary min_salary salaryMin'), num(r, 'job_max_salary max_salary salaryMax')];
  // pay with no currency is US dollars only for a job in the US or in no named country
  const currency = str(r, 'job_salary_currency salary_currency currency') || (!country || /^(us|usa|united states(?: of america)?)$/i.test(country) ? 'USD' : '');
  return {
    title, employer, employerWebsite: str(r, 'employer_website companyWebsite website') || undefined,
    city: str(r, 'job_city city'), region: str(r, 'job_state state region'), country, remote: ['true', true].includes(first(r, 'job_is_remote is_remote isRemote remote')),
    postedAt: date(first(r, 'job_posted_at_datetime_utc posted_at postedAt date_posted datePosted')), employmentType: str(r, 'job_employment_type employment_type employmentType'),
    salary: min === null && max === null ? null : { min, max, currency, period: str(r, 'job_salary_period salary_period period').toLowerCase() || 'year' },
    applyLinks: options, description: str(r, 'job_description description'), sourceUrl: options[0]?.url || str(r, 'job_google_link url link') || 'router:no-link',
  };
};
const upwork = (cut) => (r) => {
  const createdUtc = first(r, 'createdUtc created_utc createdAt postedAt');
  const when = date(createdUtc);
  if (when && when < cut) return null;
  return upworkPosting({ ...r, url: str(r, 'url link'), createdUtc: when ? Date.parse(when) / 1000 : null });
};
const post = (r) => {
  const url = str(r, 'url link permalink tweetUrl postUrl');
  const body = [str(r, 'text fullText full_text content body'), str(r, 'repostText')].filter(Boolean).join('\n');
  if (!http(url) || !body) return null;
  const links = r.entities ? [r.entities.urls || []].flat().map((u) => u?.expanded_url) : [...body.matchAll(/https:\/\/[^\s<>"')\]]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, '')).concat(str(r, 'articleUrl') || []);
  return { url, title: '', snippet: body, author: str(r, 'author.username authorUsername username screenName handle'), postedAt: date(first(r, 'created_at createdAt createdUtc created_utc date timestamp')), links: [...new Set(links.filter((u) => u && http(u)))] };
};
export const webResult = (r) => {
  const url = str(r, 'url link');
  if (!http(url)) return null;
  return { url, title: str(r, 'title'), snippet: [first(r, 'highlights text summary')].flat().join(' '), postedAt: date(first(r, 'publishedDate published_date published date')) };
};
// {obj, n} for takeResults, or null when the answer cannot be read.
export function handIn(tool, result, days, now) {
  const t = TOOLS[tool];
  const key = t.web || t.posts ? 'results' : 'postings';
  const rows = rowsOf(result, t.web ? webResult : t.posts ? post : tool === 'anyapi-upwork-jobs' ? upwork(new Date(now - days * DAY).toISOString()) : posting);
  return rows && { obj: { [key]: rows }, n: rows.length };
}
