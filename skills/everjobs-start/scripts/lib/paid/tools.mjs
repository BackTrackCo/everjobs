// What the money gate reads of any paid tool: its price from its own text, and its answer as jobs, posts and links. No tool is chosen here: the
// helper takes one, reads its text and writes its input.
import { ALL_SYSTEMS, parseBoardUrl, splitPlace } from '../find/boards.mjs';
import { upworkPosting } from '../find/marketplace.mjs';
import { resultKind } from '../find/results.mjs';
import { isNever } from '../sites.mjs';

// The terms of these sellers allow immediate use only, so their answers are never written to disk.
export const noSave = (tool) => /^(exa|companyenrich)-/.test(tool);

// The price of this very call. A price "per call" is the price. One that varies with the input is the listed price times the count that is asked over
// the count of the text's example, else the most that the text names. With neither, or with a second price beside it, null: nothing is paid.
export function priceOf(spec, input) {
  const text = String(spec.text || '');
  const [, listed, rest] = /^Price:\s*\$\s*(\d+(?:\.\d+)?) per call([^\n]*)/im.exec(text) || [];
  if (!(Number(listed) > 0) || /\$/.test(rest.replace(/up to \$/i, ''))) return null;
  if (!/varies|up to/i.test(rest)) return Number(listed);
  const most = Number((/up to \$\s*(\d+(?:\.\d+)?)/i.exec(rest) || [])[1]) || null;
  let example = {};
  try { example = JSON.parse((/^Example input:\s*(\{.*\})\s*$/m.exec(text) || [])[1]); } catch {}
  const counts = Object.keys(example).filter((k) => typeof example[k] === 'number' && example[k] > 0 && /^(limit|count|size|rows|results|(num|max)_?results|page_?size|per_?page)$/i.test(k));
  const asked = counts.length === 1 ? Number(input[counts[0]]) : NaN;
  const usd = Number.isInteger(asked) && asked > 0 ? (Number(listed) * asked) / example[counts[0]] : null;
  return usd && most ? Math.min(usd, most) : usd || most;
}

// ---- nothing is paid for what a free read gives ----
const FREE_HOSTS = ['ycombinator.com', 'weworkremotely.com', 'himalayas.app'];
const free = (h) => {
  const host = h.split('/')[0].replace(/^www\./, '');
  return ALL_SYSTEMS.includes(parseBoardUrl(`https://${h}`)?.ats) || FREE_HOSTS.some((f) => host === f || host.endsWith(`.${f}`));
};
// Whether each site that the input names, in a list or as `site:`, is one that we read for nothing.
export function onlyFree(input) {
  input = Object.fromEntries(Object.entries(input).filter(([k]) => !/exclude/i.test(k))); // what is left out is not searched
  const named = Object.values(input).filter(Array.isArray).flat().filter((h) => typeof h === 'string' && /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(h)).map((h) => h.replace(/^https?:\/\//i, ''));
  const all = named.length ? named : [...Object.values(input).join(' ').matchAll(/(?:^|\s)site:([^\s)]+)/gi)].map((m) => m[1]);
  return all.length > 0 && all.every((h) => free(h.toLowerCase()));
}

// What no input holds: the person's name, email, phone and profile handles, as their resume and their document give them.
const undated = (t) => t.replace(/\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?/g, ' '); // a date and time is no phone number
const bare = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); // with no accents
const plain = (t) => { try { t = decodeURIComponent(t); } catch {} return ` ${bare(t).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `; };
export const valuesOf = (v, key = '') => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => valuesOf(x, Array.isArray(v) ? key : k)) : [{ key, v: String(v ?? '') }]);
export function personalOf(resume, document) {
  const both = undated(`${resume}\n${document}`);
  const out = [];
  const add = (label, value) => out.push({ label, value: value.toLowerCase() });
  for (const e of both.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g) || []) {
    add('email', e);
    const parts = e.split('@')[0].split(/[._-]+/).filter((p) => /^[a-z]{2,}$/i.test(p));
    if (parts.length > 1) add('name', parts.join(' '));
  }
  for (const m of both.match(/\+?\d[\d ().-]{5,}\d/g) || []) { const d = m.replace(/\D/g, ''); if (d.length >= 10 && d.length <= 15) out.push({ label: 'phone', digits: d.slice(-10) }); }
  for (const m of both.matchAll(/(?:linkedin\.com\/in|github\.com)\/([A-Za-z0-9_-]{5,})(?=\/?(?:[\s)\],;|?#.!:]|$))/gi)) add('profile link', m[1]);
  // first name first or last, with or without a middle one, also with its parts in two fields that are named for a name
  const fullName = (n) => { const w = plain(n).trim().split(' '); const [a, z] = [w[0], w.at(-1)]; out.push({ label: 'name', parts: [a, z], forms: [w.join(' '), `${a} ${z}`, `${z} ${a}`, `${z} ${w.slice(0, -1).join(' ')}`] }); };
  const line = (name) => [...document.matchAll(new RegExp(`^[\\s*-]*${name}:\\s*(.+?)\\s*$`, 'gim'))].map((m) => m[1]);
  for (const name of [...line('(?:full )?name'), line('first name').concat(line('last name')).join(' ')]) if (name.trim().split(/\s+/).length > 1) fullName(name);
  for (const p of line('(?:phone|mobile)(?: number)?')) { const d = p.replace(/\D/g, ''); if (d.length >= 7) out.push({ label: 'phone', digits: d.slice(-10) }); }
  // The name stands in one of the first lines of a resume, and one of its words shows in an email's part before the @. A title does not.
  const mail = bare((both.match(/[A-Za-z0-9._%+-]+(?=@)/g) || []).join(' '));
  const name = resume.split('\n').slice(0, 5).flatMap((l) => l.split(/[|,]| - /)).map((p) => p.replace(/^[\s#*]+|[\s*]+$/g, '').split(/\s+/))
    .find((w) => w.length >= 2 && w.length <= 4 && !/\d/.test(w.join('')) && w.some((x) => x.length >= 3 && mail.includes(bare(x))));
  if (name) fullName(name.join(' '));
  return (input) => {
    const all = valuesOf(input);
    const words = (l) => l.map((x) => plain(x.v.replace(/(?:linkedin\.com\/in|github\.com)\/[\w-]+/gi, ' '))); // a profile link has its own rule above
    const texts = words(all);
    const names = words(all.filter((x) => /name/i.test(x.key) && !/company|employer|country|job/i.test(x.key))).join('');
    const holds = (x) => (x.parts ? x.parts.every((w) => names.includes(` ${w} `)) || x.forms.some((f) => texts.some((t) => t.includes(` ${f} `))) : x.digits ? all.some(({ v }) => undated(v).replace(/\D/g, '').includes(x.digits))
      : all.some(({ v }) => v.toLowerCase().includes(x.value)) || (x.label === 'name' && texts.some((t) => t.includes(` ${x.value} `))));
    return out.find(holds)?.label || null;
  };
}

// ---- the answer, by the names that fields have in general ----
const at = (o, p) => p.split('.').reduce((v, k) => (v && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), o);
const first = (o, names) => { for (const n of names.split(' ')) { const v = at(o, n); if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) return v; } return ''; };
const str = (o, names) => { const v = first(o, names); return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; };
const num = (o, names) => { const v = first(o, names); return typeof v === 'number' ? v : null; };
const date = (v) => { const d = typeof v === 'number' ? v * (v > 1e12 ? 1 : 1000) : Date.parse(v); return v && d > 0 && d < 8e15 ? new Date(d).toISOString() : null; };
const http = (u) => /^https?:\/\//i.test(u);
function lists(v, out = [], depth = 0) {
  if (Array.isArray(v)) out.push(v);
  else if (v && typeof v === 'object' && depth < 5) for (const x of Object.values(v)) lists(x, out, depth + 1);
  return out;
}
const posting = (r) => {
  const title = str(r, 'job_title title');
  const employer = str(r, 'employer_name employer company_name companyName company organization');
  const country = str(r, 'job_country country');
  const options = [first(r, 'apply_options applyOptions')].flat().map((o) => ({ url: str(o, 'apply_link applyLink url link'), publisher: str(o, 'publisher') })).filter((o) => http(o.url));
  const link = str(r, 'job_google_link url link');
  const own = str(r, 'job_apply_link apply_link applyUrl apply_url') || (isNever(link) ? '' : link);
  if (http(own) && !options.some((o) => o.url === own)) options.unshift({ url: own, publisher: str(r, 'job_publisher publisher') });
  const description = str(r, 'job_description description description_text');
  if (!title || !employer || !(description || http(link) || options.length)) return null;
  const places = [first(r, 'locations_normalized locations_derived locations')].flat().filter((p) => p && typeof p === 'string');
  // a person has a title and a company too, and so has a piece of news
  if (str(r, 'name full_name fullName first_name firstName') || !(description || options.some((o) => o.url !== link) || str(r, 'job_city city country location date_posted employment_type employmentType') || places.length)) return null;
  const [min, max] = [num(r, 'job_min_salary min_salary salaryMin ai_salary_min_value ai_salary_value'), num(r, 'job_max_salary max_salary salaryMax ai_salary_max_value ai_salary_value')];
  // pay with no currency is US dollars only for a job in the US or in no named country
  const currency = str(r, 'job_salary_currency salary_currency currency ai_salary_currency') || (!country || /^(us|usa|united states(?: of america)?)$/i.test(country) ? 'USD' : '');
  return {
    title, employer, employerWebsite: str(r, 'employer_website companyWebsite website') || undefined,
    ...(places.length ? { ...splitPlace(places[0]), rawLocation: places.join(' | ') } : { city: str(r, 'job_city city'), region: str(r, 'job_state state region') }), country,
    remote: ['true', true].includes(first(r, 'job_is_remote is_remote isRemote remote')) || /^remote/i.test(str(r, 'work_arrangement ai_work_arrangement')) || str(r, 'location_type') === 'TELECOMMUTE',
    postedAt: date(first(r, 'job_posted_at_datetime_utc posted_at postedAt date_posted datePosted')), employmentType: [first(r, 'job_employment_type employment_type employmentType')].flat().join(', '),
    salary: min === null && max === null ? null : { min, max, currency, period: str(r, 'job_salary_period salary_period period ai_salary_unit_text').toLowerCase() || 'year' },
    applyLinks: options, description, sourceUrl: options[0]?.url || link || 'router:no-link',
  };
};
// A project on Upwork names no employer. Its own link is its only key.
const project = (r) => {
  const url = str(r, 'url link');
  const when = date(first(r, 'createdUtc created_utc createdAt postedAt'));
  return /^https:\/\/([\w-]+\.)?upwork\.com\//i.test(url) ? upworkPosting({ ...r, url, createdUtc: when ? Date.parse(when) / 1000 : null }) : null;
};
const post = (r) => {
  const url = ['permalink', 'url', 'link', 'tweetUrl', 'postUrl'].map((k) => str(r, k)).map((u) => (u.startsWith('/r/') ? `https://www.reddit.com${u}` : u)).find((u) => resultKind(u).post);
  const body = [str(r, 'text fullText full_text content body selftext title'), str(r, 'repostText')].filter(Boolean).join('\n');
  if (!url || !body) return null;
  const links = r.entities ? [r.entities.urls || []].flat().map((u) => u?.expanded_url) : [...body.matchAll(/https:\/\/[^\s<>"')\]]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, '')).concat(str(r, 'articleUrl') || []);
  return { url, title: '', snippet: body, author: str(r, 'author.username authorUsername username screenName handle authorName author'), postedAt: date(first(r, 'created_at createdAt createdUtc created_utc date timestamp')), links: [...new Set(links.filter((u) => u && http(u)))] };
};
const page = (r) => {
  const url = str(r, 'url link');
  return http(url) ? { url, title: str(r, 'title'), snippet: [first(r, 'highlights text summary')].flat().join(' '), postedAt: date(first(r, 'publishedDate published_date published date')) } : null;
};
const objectsOf = (l) => l.filter((x) => x && typeof x === 'object');
// The rows of all lists of the answer: {items, postings, results}. `items` is null when the answer holds no list at all.
export function rowsOf(result) {
  const all = lists(result);
  const items = all.flatMap(objectsOf);
  const postings = items.map((x) => project(x) || posting(x));
  const results = items.map((x, i) => (postings[i] ? null : post(x) || page(x)));
  return { items: all.length ? items.length : null, postings: postings.filter(Boolean), results: results.filter(Boolean) };
}
export const linksOf = (result) => lists(result).flatMap(objectsOf).map(page).filter(Boolean);
// The text of the page `url`. An answer with several pages gives it only from the one with this link.
export function pageText(result, url) {
  const rows = lists(result).flatMap(objectsOf);
  const same = (u) => u.replace(/\/$/, '') === url.replace(/\/$/, '');
  return textOf(rows.length > 1 ? rows.find((r) => same(str(r, 'url link'))) : result);
}
// The longest text that the answer holds under a name for it.
function textOf(v) {
  if (!v || typeof v !== 'object') return '';
  return Object.entries(v).map(([k, x]) => (typeof x !== 'string' ? textOf(x) : /^(text|content|markdown|body|full_?text)$/i.test(k) ? x.trim() : '')).sort((a, b) => b.length - a.length)[0] || '';
}
