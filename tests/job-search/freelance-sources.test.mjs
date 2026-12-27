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
const reader = await import(`${S}/reader.mjs`);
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
    if (u.host === 'weworkremotely.com') return u.pathname.includes('back-end') ? res(rd('wwr.xml')) : res('<rss><channel></channel></rss>');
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

test('a project is stored once with its own link, a second read stores nothing new, and two same-title projects of a marketplace stay two jobs', async () => {
  reset();
  const p = { ...profile, freelance: 'also' };
  const first = await fl.runFreelance({ fetch: fetcher(), profile: p, now: NOW, sleep: noSleep, foundBy: 's1' });
  assert.equal(first.kept, 3);
  const jobs = Object.values(store.loadState().jobs);
  assert.ok(jobs.every((j) => j.key === j.url.split('?')[0] && j.applyLinks.length === 1));
  const n = jobs.length;
  const second = await fl.runFreelance({ fetch: fetcher(), profile: p, now: NOW + 3600000, sleep: noSleep, foundBy: 's2' });
  assert.equal(second.kept, 0);
  assert.equal(Object.keys(store.loadState().jobs).length, n);
  // two projects with the same title and the same client label never merge
  const posting = (id) => ({ title: 'React developer', employer: 'Upwork, client not named', marketplace: 'Upwork', city: '', region: '', country: '', remote: true, postedAt: null, employmentType: '', salary: null, applyLinks: [{ url: `https://www.upwork.com/jobs/react-developer-${id}`, publisher: 'Upwork' }], description: 'x', sourceUrl: `https://www.upwork.com/jobs/react-developer-${id}` });
  reset();
  const ingest = await import(`${S}/ingest.mjs`);
  for (const id of [1, 2]) await ingest.ingest({ obj: { need: 'job_postings', status: 'fulfilled', query: { role: 'r', place: '', remote: true, since: null }, postings: [posting(id)] }, state: store.loadState(), profile, overlay: { rules: [] }, fetch: async () => { throw new Error('no network'); }, now: NOW });
  assert.equal(Object.keys(store.loadState().jobs).length, 2);
});

test('Upwork: the recorded answer reads into marketplace postings, drops jobs older than the look-back and stores every row', () => {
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
  assert.equal(reader.readResult('freelance_jobs', many, {}).ingest.postings.length, 40, 'every row of an answer is stored, none is cut to the limit');
  // paymentVerified null never drops a job
  const nulls = { output: { found: true, data: { items: answer.output.data.items.map((i) => ({ ...i, paymentVerified: null })) } } };
  assert.equal(reader.readResult('freelance_jobs', nulls, {}).ingest.postings.length, 6);
});

test('a feed that does not answer writes one held line and the other feeds are still read', async () => {
  reset();
  const down = fetcher({ 'weworkremotely.com/categories/remote-programming-jobs.rss': () => res('', 503) });
  const out = await fl.runFreelance({ fetch: down, profile: { ...profile, freelance: 'also' }, now: NOW, sleep: noSleep, foundBy: 's1' });
  assert.equal(out.kept, 3);
  assert.ok(out.lines.some((l) => /^freelance:wwr: 1 feed did not answer/.test(l)));
});
