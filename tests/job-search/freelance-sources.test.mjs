import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX, tmpHome } from './helpers/env.mjs';

tmpHome();
const S = '../../skills/everjobs-start/scripts/lib';
const store = await import(`${S}/store.mjs`);
const net = await import(`${S}/net.mjs`);
const fl = await import(`${S}/freelance.mjs`);
const marketplace = await import(`${S}/marketplace.mjs`);
const ss = await import(`${S}/searchstate.mjs`);
const reader = await import(`${S}/reader.mjs`);
const paid = await import(`${S}/paid.mjs`);
const prices = await import(`${S}/prices.mjs`);
const rows = await import(`${S}/suppliers/rows.mjs`);
const { graph } = await import(`${S}/graph.mjs`);

const rd = (f) => fs.readFileSync(path.join(FIX, 'freelance', f), 'utf8');
const NOW = Date.parse('2026-12-15T00:00:00Z');
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });
const profile = { search: { role: 'React developer', roleWords: ['react'], place: '' }, remote: true, freelance: 'only' };
const res = (body, status = 200, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] || null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), json: async () => (typeof body === 'string' ? JSON.parse(body) : body) });
const GURU = rd('guru.html');
function fetcher(over = {}) {
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push({ url, opts });
    const u = new URL(url);
    if (over[u.host + u.pathname]) return over[u.host + u.pathname](opts);
    if (u.host === 'www.freelancer.com') return res(rd('freelancer.json'));
    if (u.host === 'www.guru.com') return res(GURU);
    if (u.host === 'himalayas.app') return res(rd('himalayas.json'));
    if (u.host === 'weworkremotely.com') return u.pathname.includes('back-end') ? res(rd('wwr.xml'), 200, { etag: 'W/"abc"' }) : res('<rss><channel></channel></rss>');
    return res('', 404);
  };
  f.calls = calls;
  return f;
}
const noSleep = async () => {};

test('each curated path passes; any other path or host on these sites is refused; upwork and fiverr stay refused', () => {
  for (const ok of ['https://www.freelancer.com/api/projects/0.1/projects/active/?query=react&limit=50&full_description=true&job_details=true&sort_field=time_updated', 'https://www.guru.com/d/jobs/', 'https://weworkremotely.com/categories/remote-programming-jobs.rss', 'https://himalayas.app/jobs/api?limit=20&cursor=x']) assert.doesNotThrow(() => net.assertAllowed(ok, { freelance: true }), ok);
  for (const bad of ['https://www.freelancer.com/api/users/0.1/users/', 'https://www.freelancer.com/api/projects/0.1/projects/active/?query=a&owner=1', 'https://www.freelancer.com/projects/x/y', 'https://freelancer.com/api/projects/0.1/projects/active/', 'https://www.guru.com/d/jobs/?q=react', 'https://www.guru.com/d/search/jobs/', 'https://weworkremotely.com/categories/other.rss', 'https://weworkremotely.com/remote-jobs/x', 'https://himalayas.app/jobs?q=react', 'https://himalayas.app/jobs/api/search?q=react', 'http://himalayas.app/jobs/api', 'https://www.upwork.com/nx/search/jobs/', 'https://www.fiverr.com/', 'https://www.freelancer.com:8443/api/projects/0.1/projects/active/']) assert.throws(() => net.assertAllowed(bad, { freelance: true }), /not a readable freelance page/, bad);
  // without the option the sites stay refused
  for (const u of ['https://www.freelancer.com/api/projects/0.1/projects/active/', 'https://www.guru.com/d/jobs/', 'https://www.upwork.com/', 'https://www.fiverr.com/']) assert.throws(() => net.assertAllowed(u), /never-automated host refused/);
  for (const u of ['https://weworkremotely.com/categories/remote-programming-jobs.rss', 'https://himalayas.app/jobs/api']) assert.throws(() => net.assertAllowed(u), /host not allowed/);
});

test('a read is GET, logged out, with no redirect followed', async () => {
  const f = fetcher();
  await net.guardedFetch('https://www.guru.com/d/jobs/', { headers: { accept: 'text/html', cookie: 'a=b', authorization: 'x' }, method: 'POST' }, f, { freelance: true });
  const o = f.calls[0].opts;
  assert.equal(o.method, 'GET');
  assert.equal(o.redirect, 'manual');
  assert.equal(o.credentials, 'omit');
  assert.equal(Object.keys(o.headers).some((k) => /cookie|authorization/i.test(k)), false);
});

const posts = (r) => r.items.map((i) => i.post);

test('no project is dropped by what it says: the role words only give the order', async () => {
  const r = await fl.readFreelancer({ fetch: fetcher(), words: ['React developer', 'react'], since: 0, sleep: noSleep });
  const titles = posts(r).map((p) => p.title);
  assert.equal(titles.length, 8, 'every project the API returned is kept, the logo and the Python script too');
  assert.ok(titles.includes('Logo design for a bakery') && titles.includes('Python script to clean spreadsheets'));
  const hits = Object.fromEntries(r.items.map((i) => [i.post.title, i.hits]));
  assert.ok(hits['React dashboard for a small shop'] > hits['Logo design for a bakery'], 'a project that holds more of the words ranks higher');
  assert.ok(posts(r).every((p) => p.marketplace === 'Freelancer.com' && p.employer === 'Freelancer.com, client not named' && p.applyLinks[0].url.startsWith('https://www.freelancer.com/projects/')));
  assert.equal(fl.matchCount('Fix a Next.js page', ['react']), 0);
  assert.equal(fl.matchCount('A reactive page', ['react developer']), 0);
});

test('Freelancer.com asks for at most three words, and a fixed budget is a project pay and an hourly one an hourly pay', async () => {
  const f = fetcher();
  await fl.readFreelancer({ fetch: f, words: ['zzz', 'yyy', 'xxx', 'react'], since: 0, sleep: noSleep });
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls.every((c) => new URL(c.url).searchParams.get('limit') === '50'));
  const g = posts(await fl.readFreelancer({ fetch: fetcher(), words: ['react'], since: 0, sleep: noSleep }));
  assert.equal(g.find((p) => /Hourly React/.test(p.title)).salary.period, 'hour');
  assert.equal(g.find((p) => /dashboard/.test(p.title)).salary.period, 'project');
});

test('Guru: the list parses, and a page that parses zero titles on a 200 is a held layout change, never an empty list', async () => {
  assert.equal(fl.parseGuru(GURU, NOW).length, 3);
  const r = await fl.readGuru({ fetch: fetcher(), words: ['react', 'python'], since: 0, now: NOW });
  assert.deepEqual(posts(r).map((p) => p.applyLinks[0].url), ['https://www.guru.com/jobs/react-dashboard-developer/9100001', 'https://www.guru.com/jobs/logo-for-a-cafe/9100002', 'https://www.guru.com/jobs/python-data-script/9100003']);
  assert.match(posts(r)[0].description, /Budget: Hourly \| \$45 - \$65/);
  await assert.rejects(fl.readGuru({ fetch: fetcher({ 'www.guru.com/d/jobs/': () => res('<html><body>changed</body></html>') }), words: ['react'], since: 0, now: NOW }), /layout changed/);
  reset();
  const out = await fl.runFreelance({ fetch: fetcher({ 'www.guru.com/d/jobs/': () => res('<html>changed</html>') }), profile, now: NOW, sleep: noSleep, only: ['guru'] });
  assert.match(out.lines[0], /^freelance:guru: the layout changed/);
  assert.ok(store.loadState().held.some((h) => h.detail.startsWith('freelance:guru: the layout changed')));
  assert.equal(store.loadState().freelance.guru.lastAt, undefined, 'the cursor does not move on a held source');
});

test('We Work Remotely and Himalayas drop nothing by words, and each checks its own job type field exactly', async () => {
  const f = fetcher();
  const r = await fl.readWwr({ fetch: f, words: ['react', 'designer'], since: 0, sleep: noSleep });
  assert.deepEqual(posts(r).map((p) => p.employer), ['Example Co', 'Demo Ltd'], 'the feed\'s own type field drops Full-Time exactly, and a post with no type (Demo Ltd) is kept');
  assert.equal(posts(r)[0].employmentType, 'Contract');
  assert.ok(posts(r).every((p) => p.applyLinks[0].url.startsWith('https://weworkremotely.com/remote-jobs/') && !p.applyLinks[0].url.includes('?')));
  assert.equal(f.calls.length, graph().freelanceRead.wwrCategories.length);
  assert.equal(r.etags['remote-back-end-programming-jobs'], 'W/"abc"');
  const f2 = fetcher({ 'weworkremotely.com/categories/remote-back-end-programming-jobs.rss': (o) => { assert.equal(o.headers['if-none-match'], 'W/"abc"'); return res('', 304); } });
  const again = await fl.readWwr({ fetch: f2, words: ['react'], since: 0, sleep: noSleep, etags: r.etags });
  assert.equal(again.items.length, 0);
  const h = posts(await fl.readHimalayas({ fetch: fetcher(), words: ['zzz'], since: 0, sleep: noSleep }));
  assert.ok(h.length > 0, 'no word match is needed');
  assert.ok(h.every((p) => p.employmentType === 'Contract' && /Source: Himalayas, https:\/\/himalayas\.app\//.test(p.description) && p.applyLinks[0].publisher === 'Himalayas'));
});

test('a run takes the first projects in order and carries the rest, so none is dropped or lost', async () => {
  reset();
  const per = graph().freelanceRead.perRun;
  graph().freelanceRead.perRun = 3;
  try {
    const p = { ...profile, freelance: 'also' };
    const first = await fl.runFreelance({ fetch: fetcher(), profile: p, now: NOW, sleep: noSleep, only: ['freelancer'] });
    assert.equal(first.kept, 3);
    assert.equal(first.sources.freelancer.waiting, 5);
    const st = store.loadState();
    assert.equal(st.freelance.freelancer.carry.length, 5, 'the rest is in state');
    const firstTitles = Object.values(st.jobs).map((j) => j.title);
    assert.ok(firstTitles.some((t) => /React/.test(t)), 'the projects that hold the words come first');
    // the person changes their words: the carried projects stay
    const second = await fl.runFreelance({ fetch: fetcher(), profile: { ...p, search: { role: 'logo designer', roleWords: ['logo'] } }, now: NOW + 1000, sleep: noSleep, only: ['freelancer'] });
    assert.equal(second.kept, 3);
    const third = await fl.runFreelance({ fetch: fetcher(), profile: p, now: NOW + 2000, sleep: noSleep, only: ['freelancer'] });
    assert.equal(third.kept, 2);
    assert.equal(Object.keys(store.loadState().jobs).length, 8, 'all eight projects are stored');
    assert.equal(store.loadState().freelance.freelancer.carry, undefined);
  } finally { graph().freelanceRead.perRun = per; }
});

test('a project is stored once with its own link; a second read stores nothing new; two same-title projects stay two jobs', async () => {
  reset();
  const p = { ...profile, freelance: 'also' };
  const first = await fl.runFreelance({ fetch: fetcher(), profile: p, now: NOW, sleep: noSleep, only: ['freelancer', 'guru'] });
  assert.ok(first.kept >= 2);
  const jobs = Object.values(store.loadState().jobs);
  assert.ok(jobs.every((j) => j.marketplace && j.unresolved === 'marketplace' && !j.employerPosting && j.openConfirmed === false));
  assert.ok(jobs.every((j) => j.key === j.url && j.applyLinks.length === 1));
  assert.ok(jobs.some((j) => j.siteLinks.some((s) => s.site === 'Freelancer')), 'the project is a job-site link: apply yourself');
  const n = jobs.length;
  const second = await fl.runFreelance({ fetch: fetcher(), profile: p, now: NOW + 3600000, sleep: noSleep, only: ['freelancer', 'guru'] });
  assert.equal(second.kept, 0);
  assert.equal(Object.keys(store.loadState().jobs).length, n);
  // two projects with the same title and the same client label never merge
  const posting = (id) => ({ title: 'React developer', employer: 'Guru, client not named', marketplace: 'Guru', city: '', region: '', country: '', remote: true, postedAt: null, employmentType: '', salary: null, applyLinks: [{ url: `https://www.guru.com/jobs/react-developer/${id}`, publisher: 'Guru' }], description: 'x', sourceUrl: `https://www.guru.com/jobs/react-developer/${id}` });
  reset();
  const ingest = await import(`${S}/ingest.mjs`);
  for (const id of [1, 2]) await ingest.ingest({ obj: { need: 'job_postings', status: 'fulfilled', query: { role: 'r', place: '', remote: true, since: null }, postings: [posting(id)] }, state: store.loadState(), profile, overlay: { rules: [] }, fetch: async () => { throw new Error('no network'); }, now: NOW });
  assert.equal(Object.keys(store.loadState().jobs).length, 2);
});

test('a carried project leaves by age only: an old one goes, a fresh one and a dated-by-entry one stay', async () => {
  reset();
  const mk = (id, postedAt, since) => ({ ...(since ? { since } : {}), post: { title: `Carried ${id}`, employer: 'Freelancer.com client', marketplace: 'Freelancer.com', city: '', region: '', country: '', remote: true, postedAt, employmentType: '', salary: null, applyLinks: [{ url: `https://www.freelancer.com/projects/carried-${id}`, publisher: 'Freelancer.com' }], description: 'x', sourceUrl: `https://www.freelancer.com/projects/carried-${id}` } });
  const day = 86400000;
  const p = { ...profile, freelance: 'also' };
  const emptyFeed = fetcher({ 'www.freelancer.com/api/projects/0.1/projects/active/': () => res(JSON.stringify({ status: 'success', result: { projects: [] } }), 200) });
  store.updateState((st) => { st.freelance = { lastRunAt: null, freelancer: { carry: [
    mk('old', new Date(NOW - 30 * day).toISOString()),
    mk('fresh', new Date(NOW - 2 * day).toISOString()),
    mk('undated-old', null, new Date(NOW - 30 * day).toISOString()),
    mk('undated-new', null, new Date(NOW - day).toISOString()),
  ] } }; });
  await fl.runFreelance({ fetch: emptyFeed, profile: p, now: NOW, sleep: noSleep, only: ['freelancer'] });
  const titles = Object.values(store.loadState().jobs).map((j) => j.title).sort();
  assert.deepEqual(titles, ['Carried fresh', 'Carried undated-new']);
});

test('freelanceDue: only for also and only, and once the source interval has passed', () => {
  const st = { freelance: { lastRunAt: new Date(NOW - 3600000).toISOString() } };
  assert.equal(fl.freelanceDue({}, { ...profile, freelance: 'off' }, NOW), false);
  assert.equal(fl.freelanceDue({}, { search: profile.search }, NOW), false);
  assert.equal(fl.freelanceDue({}, { ...profile, freelance: 'only' }, NOW), true);
  assert.equal(fl.freelanceDue({}, { ...profile, freelance: 'also' }, NOW), true);
  assert.equal(fl.freelanceDue(st, profile, NOW), false);
  assert.equal(fl.freelanceDue(st, profile, NOW + 24 * 3600000), true);
});

test('Upwork: the mapper sends the query with the fixed inputs, the file check takes only a query, and the price is 0.8 cents', () => {
  assert.deepEqual(rows.upworkJobs.mapper({ query: 'react nextjs' }), { query: 'react nextjs', sort: 'newest', preferQuality: 'best_quality', limit: 25 });
  assert.equal(paid.validatePaidFile([{ tool: 'anyapi-upwork-jobs', input: { query: 'react nextjs' } }]).entries[0].tool, 'anyapi-upwork-jobs');
  assert.ok(paid.validatePaidFile([{ tool: 'anyapi-upwork-jobs', input: { query: 'react', host: 'boards' } }]).faults.some((x) => /host only goes with exa-search/.test(x)));
  assert.equal(prices.toolCents('anyapi-upwork-jobs'), 0.8);
  const base = prices.monthlyEstimate({ frequency: 'daily' }).cents;
  assert.ok(prices.monthlyEstimate({ frequency: 'daily', freelance: 'also' }).cents > base, 'Upwork searches count for a person with freelance on');
  assert.equal(prices.monthlyEstimate({ frequency: 'daily', freelance: 'off' }).cents, base);
});

test('Upwork: the recorded answer reads into marketplace postings, drops jobs older than the look-back and caps the rows', () => {
  const answer = JSON.parse(fs.readFileSync(path.join(FIX, 'router', 'upwork-jobs.json'), 'utf8'));
  const r = reader.readResult('freelance_jobs', answer, { since: '2026-12-14' });
  assert.equal(r.ok, true);
  assert.equal(r.ingest.postings.length, 6);
  const [hourly, fixed] = r.ingest.postings;
  assert.deepEqual(hourly.salary, { min: 15, max: 35, currency: 'USD', period: 'hour' });
  assert.deepEqual(fixed.salary, { min: 100, max: 100, currency: 'USD', period: 'project' });
  assert.ok(r.ingest.postings.every((p) => p.employer === 'Upwork, client not named' && p.marketplace === 'Upwork' && p.applyLinks[0].url.startsWith('https://www.upwork.com/jobs/')));
  assert.equal(reader.readResult('freelance_jobs', answer, { since: '2026-12-15' }).ingest.postings.length, 0, 'every job is older than the look-back');
  const many = { output: { found: true, data: { items: Array.from({ length: 40 }, (_, i) => ({ ...answer.output.data.items[0], jobId: String(i), url: `https://www.upwork.com/jobs/~${i}` })) } } };
  assert.equal(reader.readResult('freelance_jobs', many, {}).ingest.postings.length, 25);
  // paymentVerified null never drops a job
  const nulls = { output: { found: true, data: { items: answer.output.data.items.map((i) => ({ ...i, paymentVerified: null })) } } };
  assert.equal(reader.readResult('freelance_jobs', nulls, {}).ingest.postings.length, 6);
});

test('a marketplace row is never a twin of a later job', async () => {
  const dd = await import(`${S}/dedupe.mjs`);
  const job = (o) => ({ title: 'React developer', company: 'Acme', place: 'remote', url: 'https://www.guru.com/jobs/a/1', ...o });
  const state = { jobs: {} };
  dd.mergeJobs(state, [job({ marketplace: 'Guru' })], new Date(NOW).toISOString());
  const later = dd.mergeJobs(state, [job({ url: 'https://boards.example.com/acme/react' })], new Date(NOW).toISOString());
  assert.equal(later.length, 1, 'a job of the same company, title and place does not become a twin of the marketplace row');
  assert.equal(Object.keys(state.jobs).length, 2);
});

test('an unnamed client has one form in the reader and in review.md, so the review hold fires for Freelancer.com, Guru and Upwork projects', async () => {
  const dir = path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'references');
  const review = fs.readFileSync(path.join(dir, 'review.md'), 'utf8');
  const form = /employer is `<Site>(, client not named)`, add warning `unnamed company`/.exec(review);
  assert.ok(form, 'review.md names the form of an unnamed client');
  const f = await fl.readFreelancer({ fetch: fetcher(), words: ['react'], since: 0, sleep: noSleep });
  const g = await fl.readGuru({ fetch: fetcher(), words: ['react'], since: 0, sleep: noSleep, now: NOW });
  const named = (site) => `${site}${form[1]}`;
  assert.ok(posts(f).every((p) => p.employer === named('Freelancer.com')));
  assert.ok(posts(g).every((p) => p.employer === named('Guru')));
  assert.equal(marketplace.unnamedClient('Upwork'), named('Upwork'));
});

test('projects of the free freelance read are lines of a slice: no number, read last, a number sorts them', async () => {
  reset();
  await fl.runFreelance({ fetch: fetcher(), profile: { ...profile, freelance: 'also' }, now: NOW, sleep: noSleep, only: ['freelancer'] });
  const st = store.loadState();
  const jobs = Object.values(st.jobs);
  assert.ok(jobs.length > 0 && jobs.every((j) => j.slice === true && ss.checkRank(j) === -1), 'no free-read project ranks first');
  const keys = Object.keys(st.jobs);
  store.updateState((s) => { ss.markFinder(s, [{ key: keys[0], fit: 90, why: 'matches' }]); });
  assert.equal(ss.checkRank(store.loadState().jobs[keys[0]]), 90);
});
