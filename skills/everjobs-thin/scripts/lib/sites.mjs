// Sites and company names. The deny list, the hosts of one form system and the word match of a name are copied from everjobs-start.
export const NEVER_HOSTS = ['linkedin.com', 'indeed.com', 'glassdoor.com', 'ziprecruiter.com', 'monster.com', 'simplyhired.com', 'careerbuilder.com', 'dice.com', 'wellfound.com', 'ycombinator.com', 'workatastartup.com', 'x.com', 'twitter.com', 'reddit.com', 'upwork.com', 'fiverr.com', 'freelancer.com', 'toptal.com', 'contra.com', 'guru.com', 'peopleperhour.com'];
const SYSTEMS = [['boards.greenhouse.io', 'job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io'], ['jobs.lever.co', 'jobs.eu.lever.co'], ['jobs.ashbyhq.com']];

export function hostOf(url) { try { return new URL(url).hostname.toLowerCase().replace(/\.+$/, ''); } catch { return null; } }
const within = (host, domain) => host === domain || host.endsWith(`.${domain}`);
export const isNever = (url) => { const h = hostOf(url); return Boolean(h) && NEVER_HOSTS.some((d) => within(h, d)); };
export const isPage = (url) => /^https:\/\//.test(String(url || '')) && Boolean(hostOf(url));
export const hostsOf = (url) => SYSTEMS.find((s) => s.includes(hostOf(url))) || [hostOf(url)];

// The board and the job that a page of a known form system names. Null for any other page: its host decides.
export function postingOf(url) {
  if (!isPage(url)) return null;
  const u = new URL(url);
  const parts = u.pathname.split('/').filter(Boolean);
  const h = hostOf(url);
  if (within(h, 'greenhouse.io')) return parts[0] === 'embed' ? { board: u.searchParams.get('for'), id: u.searchParams.get('token') } : { board: parts[0] || null, id: (parts[1] === 'jobs' && parts[2]) || u.searchParams.get('gh_jid') };
  if (within(h, 'lever.co') || h === 'jobs.ashbyhq.com') return { board: parts[0] || null, id: parts[1] || null };
  return null;
}
// Two pages of one form: a host of the same system, and the same job where both name one.
export function samePage(a, b) {
  if (!isPage(b) || !hostsOf(a).includes(hostOf(b))) return false;
  const [x, y] = [postingOf(a), postingOf(b)];
  if (!x || !x.id) return true;
  return Boolean(y) && x.id === y.id && (!x.board || !y.board || x.board.toLowerCase() === y.board.toLowerCase());
}

// One posting under two names or keys is still one form.
const plain = (url) => String(url || '').replace(/#.*$/, '').replace(/([?&])(?:utm_\w+|ref|src|source)=[^&]*/gi, '$1').replace(/[?&/]+$/, '').toLowerCase();
export function onePosting(a, b) {
  const pages = (j) => [j.url, (j.form || {}).url].filter(isPage);
  const sameTitle = raw(a.title).join(' ') === raw(b.title).join(' ');
  return pages(a).some((p) => pages(b).some((q) => {
    const [x, y] = [postingOf(p), postingOf(q)];
    return x && y && x.id && y.id ? x.id === y.id && hostsOf(p).includes(hostOf(q)) : sameTitle && plain(p) === plain(q);
  }));
}

// The same page of one company with no job id in it, under whatever title.
export const samePlainPage = (a, b) => companyKey(a) === companyKey(b) && [a.url, (a.form || {}).url].filter(isPage).some((p) => [b.url, (b.form || {}).url].filter(isPage).some((q) => plain(p) === plain(q)));

const LEGAL = ['inc', 'llc', 'ltd', 'limited', 'corp', 'co', 'company', 'plc', 'gmbh', 'ag', 'sa', 'bv', 'oy', 'ab', 'pte'];
export const onlyLegalForm = (name) => { const w = words(name); return !w.length || (w.length === 1 && LEGAL.includes(w[0])); };
// The name in a site: "acme" of acme.com, acme.co.uk and www.acme.com.au.
const labelOf = (site) => { const p = site.toLowerCase().split('.'); return p.length > 2 && ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'].includes(p.at(-2)) ? p.at(-3) : p.at(-2); };
const raw = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w && w !== 'and');
function words(name) { const w = raw(name); return w.length > 1 && LEGAL.includes(w[w.length - 1]) ? w.slice(0, -1) : w; }
// The person's own list against one job: 'same' (the name or its site), 'like' (a name that only looks like it), or null.
export function companyMatch(entry, job) {
  const mail = ((job.form || {}).email || '').split('@')[1];
  const hosts = [mail && `https://${mail}`, job.url, job.website && (/^https?:/.test(job.website) ? job.website : `https://${job.website}`), job.form && job.form.url].map(hostOf).filter(Boolean);
  if (entry.sites.some((d) => hosts.some((h) => within(h, d)))) return 'same';
  const c = words(job.company);
  if (c.join(' ') === words(entry.name).join(' ')) return 'same';
  // A site alone ("acme.com") also names a company, but only by its look.
  const r = entry.sites.includes(entry.name.toLowerCase().replace(/^www\./, '')) ? raw(labelOf(entry.name)) : words(entry.name);
  if (!r.length || !c.length) return null;
  const holds = (a, b) => a.some((_, i) => b.every((w, k) => a[i + k] === w));
  if (r.join('') === c.join('') || holds(c, r) || holds(r, c)) return 'like';
  const boards = [job.url, job.form && job.form.url].map((u) => (postingOf(u) || {}).board).filter(Boolean);
  return boards.some((b) => raw(b).join('') === r.join('')) ? 'like' : null;
}
export const companyKey = (job) => words(job.company).join(' ');
export const sameJobKey = (job) => `${companyKey(job)}|${raw(job.title).join(' ')}`;
