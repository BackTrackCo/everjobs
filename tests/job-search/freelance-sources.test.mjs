import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX, runJobs, tmpHome } from './helpers/env.mjs';

const HOME = tmpHome();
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
function fetcher(over = {}) {
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push({ url, opts });
    const u = new URL(url);
    if (over[u.host + u.pathname]) return over[u.host + u.pathname](opts);
    if (u.host === 'himalayas.app') return res(rd('himalayas.json'));
    if (u.host === 'weworkremotely.com') return u.pathname.includes('back-end') ? res(rd('wwr.xml'), 200, { etag: 'W/"abc"' }) : res('<rss><channel></channel></rss>');
    return res('', 404);
  };
  f.calls = calls;
  return f;
}
const noSleep = async () => {};

test('each curated path passes; any other path or host on these sites is refused; upwork and fiverr stay refused', () => {
  for (const ok of ['https://weworkremotely.com/categories/remote-programming-jobs.rss', 'https://himalayas.app/jobs/api?limit=20&cursor=x']) assert.doesNotThrow(() => net.assertAllowed(ok, { freelance: true }), ok);
  for (const bad of ['https://www.freelancer.com/api/users/0.1/users/', 'https://www.freelancer.com/api/projects/0.1/projects/active/?query=a&owner=1', 'https://www.freelancer.com/projects/x/y', 'https://freelancer.com/api/projects/0.1/projects/active/', 'https://www.guru.com/d/jobs/?q=react', 'https://www.guru.com/d/search/jobs/', 'https://weworkremotely.com/categories/other.rss', 'https://weworkremotely.com/remote-jobs/x', 'https://himalayas.app/jobs?q=react', 'https://himalayas.app/jobs/api/search?q=react', 'http://himalayas.app/jobs/api', 'https://www.upwork.com/nx/search/jobs/', 'https://www.fiverr.com/', 'https://www.freelancer.com:8443/api/projects/0.1/projects/active/']) assert.throws(() => net.assertAllowed(bad, { freelance: true }), /not a readable freelance page/, bad);
  // without the option the sites stay refused
  for (const u of ['https://www.freelancer.com/api/projects/0.1/projects/active/', 'https://www.guru.com/d/jobs/', 'https://www.upwork.com/', 'https://www.fiverr.com/']) assert.throws(() => net.assertAllowed(u), /never-automated host refused/);
  for (const u of ['https://weworkremotely.com/categories/remote-programming-jobs.rss', 'https://himalayas.app/jobs/api']) assert.throws(() => net.assertAllowed(u), /host not allowed/);
});

test('a read is GET, logged out, with no redirect followed', async () => {
  const f = fetcher();
  await net.guardedFetch('https://weworkremotely.com/categories/remote-programming-jobs.rss', { headers: { accept: 'text/html', cookie: 'a=b', authorization: 'x' }, method: 'POST' }, f, { freelance: true });
  const o = f.calls[0].opts;
  assert.equal(o.method, 'GET');
  assert.equal(o.redirect, 'manual');
  assert.equal(o.credentials, 'omit');
  assert.equal(Object.keys(o.headers).some((k) => /cookie|authorization/i.test(k)), false);
});

const posts = (r) => r.items.map((i) => i.post);

test('no project is dropped by what it says: the role words only give the order', async () => {
  const r = await fl.readWwr({ fetch: fetcher(), words: ['React developer'], since: 0, sleep: noSleep });
  assert.equal(posts(r).length, 2, 'both the project that holds the words and the one that does not are kept');
  const hits = Object.fromEntries(r.items.map((i) => [i.post.employer, i.hits]));
  assert.ok(hits['Example Co'] > hits['Demo Ltd'], 'a project that holds more of the words ranks higher');
  assert.equal(fl.matchCount('Fix a Next.js page', ['react']), 0);
  assert.equal(fl.matchCount('A reactive page', ['react developer']), 0);
});

test('no code path sends a request to www.freelancer.com or www.guru.com: a full free read and the guard', async () => {
  reset();
  const f = fetcher();
  await fl.runFreelance({ fetch: f, profile: { ...profile, freelance: 'also' }, now: NOW, sleep: noSleep });
  assert.ok(f.calls.length > 0 && f.calls.every((c) => !/(freelancer|guru)\.com/.test(new URL(c.url).hostname)));
  assert.deepEqual(fl.SOURCES, ['wwr', 'himalayas']);
  assert.throws(() => net.assertAllowed('https://www.guru.com/d/jobs/', { freelance: true }), /not a readable freelance page/);
  assert.throws(() => net.assertAllowed('https://www.freelancer.com/api/projects/0.1/projects/active/', { freelance: true }), /not a readable freelance page/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'graph.json'), 'utf8')).neverHosts.includes('freelancer.com') && JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'graph.json'), 'utf8')).neverHosts.includes('guru.com'), 'both stay on the never-automated list');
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
  graph().freelanceRead.perRun = 1;
  try {
    const p = { ...profile, freelance: 'also' };
    const first = await fl.runFreelance({ fetch: fetcher(), profile: p, now: NOW, sleep: noSleep, only: ['wwr'] });
    assert.equal(first.kept, 1);
    assert.equal(first.sources.wwr.waiting, 1);
    const st = store.loadState();
    assert.equal(st.freelance.wwr.carry.length, 1, 'the rest is in state');
    assert.ok(Object.values(st.jobs).some((j) => /React/.test(j.title)), 'the project that holds the words comes first');
    // the person changes their words: the carried projects stay
    const second = await fl.runFreelance({ fetch: fetcher(), profile: { ...p, search: { role: 'logo designer', roleWords: ['logo'] } }, now: NOW + 1000, sleep: noSleep, only: ['wwr'] });
    assert.equal(second.kept, 1);
    assert.equal(Object.keys(store.loadState().jobs).length, 2, 'both projects are stored');
    assert.equal(store.loadState().freelance.wwr.carry, undefined);
  } finally { graph().freelanceRead.perRun = per; }
});

test('a project is stored once with its own link, a second read stores nothing new, and two same-title projects of a marketplace stay two jobs', async () => {
  reset();
  const p = { ...profile, freelance: 'also' };
  const first = await fl.runFreelance({ fetch: fetcher(), profile: p, now: NOW, sleep: noSleep, only: ['wwr'] });
  assert.equal(first.kept, 2);
  const jobs = Object.values(store.loadState().jobs);
  assert.ok(jobs.every((j) => j.key === j.url.split('?')[0] && j.applyLinks.length === 1));
  const n = jobs.length;
  const second = await fl.runFreelance({ fetch: fetcher(), profile: p, now: NOW + 3600000, sleep: noSleep, only: ['wwr'] });
  assert.equal(second.kept, 0);
  assert.equal(Object.keys(store.loadState().jobs).length, n);
  // two projects with the same title and the same client label never merge
  const posting = (id) => ({ title: 'React developer', employer: 'Upwork, client not named', marketplace: 'Upwork', city: '', region: '', country: '', remote: true, postedAt: null, employmentType: '', salary: null, applyLinks: [{ url: `https://www.upwork.com/jobs/react-developer-${id}`, publisher: 'Upwork' }], description: 'x', sourceUrl: `https://www.upwork.com/jobs/react-developer-${id}` });
  reset();
  const ingest = await import(`${S}/ingest.mjs`);
  for (const id of [1, 2]) await ingest.ingest({ obj: { need: 'job_postings', status: 'fulfilled', query: { role: 'r', place: '', remote: true, since: null }, postings: [posting(id)] }, state: store.loadState(), profile, overlay: { rules: [] }, fetch: async () => { throw new Error('no network'); }, now: NOW });
  assert.equal(Object.keys(store.loadState().jobs).length, 2);
});

test('a carried project leaves by age only: an old one goes, a fresh one and a dated-by-entry one stay', async () => {
  reset();
  const mk = (id, postedAt, since) => ({ ...(since ? { since } : {}), post: { title: `Carried ${id}`, employer: 'Upwork, client not named', marketplace: 'Upwork', city: '', region: '', country: '', remote: true, postedAt, employmentType: '', salary: null, applyLinks: [{ url: `https://www.upwork.com/jobs/carried-${id}`, publisher: 'Upwork' }], description: 'x', sourceUrl: `https://www.upwork.com/jobs/carried-${id}` } });
  const day = 86400000;
  const p = { ...profile, freelance: 'also' };
  const emptyFeed = fetcher({ 'weworkremotely.com/categories/remote-back-end-programming-jobs.rss': () => res('<rss><channel></channel></rss>') });
  store.updateState((st) => { st.freelance = { lastRunAt: null, wwr: { carry: [
    mk('old', new Date(NOW - 30 * day).toISOString()),
    mk('fresh', new Date(NOW - 2 * day).toISOString()),
    mk('undated-old', null, new Date(NOW - 30 * day).toISOString()),
    mk('undated-new', null, new Date(NOW - day).toISOString()),
  ] } }; });
  await fl.runFreelance({ fetch: emptyFeed, profile: p, now: NOW, sleep: noSleep, only: ['wwr'] });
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
  const job = (o) => ({ title: 'React developer', company: 'Acme', place: 'remote', url: 'https://www.upwork.com/jobs/a/1', ...o });
  const state = { jobs: {} };
  dd.mergeJobs(state, [job({ marketplace: 'Upwork' })], new Date(NOW).toISOString());
  const later = dd.mergeJobs(state, [job({ url: 'https://boards.example.com/acme/react' })], new Date(NOW).toISOString());
  assert.equal(later.length, 1, 'a job of the same company, title and place does not become a twin of the marketplace row');
  assert.equal(Object.keys(state.jobs).length, 2);
});

test('an unnamed client has one form in the reader and in review.md, so the review hold fires for Upwork projects', async () => {
  const dir = path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'references');
  const review = fs.readFileSync(path.join(dir, 'review.md'), 'utf8');
  const form = /employer is `<Site>(, client not named)`, add warning `unnamed company`/.exec(review);
  assert.ok(form, 'review.md names the form of an unnamed client');
  const named = (site) => `${site}${form[1]}`;
  assert.equal(marketplace.unnamedClient('Upwork'), named('Upwork'));
});

test('projects of the free freelance read are lines of a slice: no number, read last, a number sorts them', async () => {
  reset();
  await fl.runFreelance({ fetch: fetcher(), profile: { ...profile, freelance: 'also' }, now: NOW, sleep: noSleep, only: ['wwr'] });
  const st = store.loadState();
  const jobs = Object.values(st.jobs);
  assert.ok(jobs.length > 0 && jobs.every((j) => j.slice === true && ss.checkRank(j) === -1), 'no free-read project ranks first');
  const keys = Object.keys(st.jobs);
  store.updateState((s) => { ss.markFinder(s, [{ key: keys[0], fit: 90, why: 'matches' }]); });
  assert.equal(ss.checkRank(store.loadState().jobs[keys[0]]), 90);
});

test('when one We Work Remotely feed fails, the cursor stays, so its older posts are read in the next run', async () => {
  const rss = (at) => `<rss><channel><item><title>Later Co: Older project</title><type>Contract</type><pubDate>${new Date(at).toUTCString()}</pubDate><description>x</description><guid>https://weworkremotely.com/remote-jobs/later-co-older</guid><link>https://weworkremotely.com/remote-jobs/later-co-older</link></item></channel></rss>`;
  const down = fetcher({ 'weworkremotely.com/categories/remote-programming-jobs.rss': () => res('', 503) });
  const since = Date.parse('2026-12-14T00:00:00Z');
  const r1 = await fl.readWwr({ fetch: down, words: ['react'], since, sleep: noSleep });
  assert.equal(r1.failed.length, 1);
  assert.equal(r1.newest, since, 'a failed feed holds the cursor back');
  assert.ok(posts(r1).length > 0, 'the other feeds are still read');
  const up = fetcher({ 'weworkremotely.com/categories/remote-programming-jobs.rss': () => res(rss(Date.parse('2026-12-14T10:00:00Z'))) });
  const r2 = await fl.readWwr({ fetch: up, words: ['react'], since: r1.newest, sleep: noSleep });
  assert.ok(posts(r2).some((p) => p.employer === 'Later Co'), 'the older post of the feed that failed is read');
});

test('the projects of the watcher\'s free read can be listed and marked by a slice, and then reach the check in score order', async () => {
  reset();
  await fl.runFreelance({ fetch: fetcher(), profile: { ...profile, freelance: 'also' }, now: NOW, sleep: noSleep, only: ['wwr'] });
  const keys = Object.keys(store.loadState().jobs);
  assert.equal(keys.length, 2);
  const listed = runJobs(HOME, ['search', 'jobs', '--search', 'freelance', '--unmarked']);
  assert.equal(listed.code, 0, listed.stdout);
  assert.deepEqual([listed.json.total, listed.json.listed], [2, 2]);
  assert.ok(listed.json.lines.every((l) => keys.some((k) => l.includes(k))), 'each line ends with the job key');
  assert.equal(runJobs(HOME, ['search', 'jobs', '--search', 'nosuch']).code, 2, 'any other id that is no search is still refused');
  const file = path.join(HOME, 'marks.json');
  fs.writeFileSync(file, JSON.stringify([{ key: keys[1], fit: 88, why: 'matches the role' }]));
  const marked = runJobs(HOME, ['search', 'mark', '--file', file]);
  assert.equal(marked.json.stored, 1, marked.stdout);
  const after = runJobs(HOME, ['search', 'jobs', '--search', 'freelance', '--unmarked']);
  assert.deepEqual([after.json.total, after.json.marked, after.json.listed], [2, 1, 1]);
  const work = await import(`${S}/work.mjs`);
  const wl = work.workList({ now: NOW, check: 1 });
  const order = wl.items.filter((i) => i.reason === 'new_job').map((i) => i.key);
  assert.deepEqual(order, [keys[1]], 'the scored project reaches the check first, the one with no number waits');
});
