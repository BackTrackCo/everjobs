import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, fixture } from './helpers/env.mjs';
import { boardTarget, fetchBoard, parseBoardUrl, samePosting } from '../../skills/everjobs-start/scripts/lib/boards.mjs';
import { jobMatches, parseWords, readBoardFacts } from '../../skills/everjobs-start/scripts/lib/boardsearch.mjs';
import { takeOutUnlisted } from '../../skills/everjobs-start/scripts/lib/work.mjs';
import { mergeJobs } from '../../skills/everjobs-start/scripts/lib/dedupe.mjs';
import { guardedFetch } from '../../skills/everjobs-start/scripts/lib/net.mjs';
import { SYSTEMS, inTurn, resetSystems } from '../../skills/everjobs-start/scripts/lib/systems/index.mjs';
import teamtailor from '../../skills/everjobs-start/scripts/lib/systems/teamtailor.mjs';

// The hiring systems of lib/systems/. The fixtures are public answers recorded on 2026-12-28, cut to one posting, the fields that are read and a short text.
const FEED = fs.readFileSync(path.join(ROOT, 'tests', 'job-search', 'fixtures', 'teamtailor-feed.rss'), 'utf8');
const answer = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => body });
const read = async (ats, token, fetch, opts) => { resetSystems(); return fetchBoard({ ats, token, name: '' }, fetch, opts); };

const RECORDED = [
  ['teamtailor', 'polestar', FEED, { company: 'Polestar', rawLocation: 'Oslo, Norway', remote: false }],
  ['workable', 'huggingface', fixture('workable-widget.json'), { company: 'Hugging Face', rawLocation: 'Paris, Île-de-France, France | Remote', remote: true }],
  ['recruitee', 'bunq', fixture('recruitee-offers.json'), { company: 'bunq', rawLocation: 'Paris, Île-de-France, France', remote: false }],
  ['pinpoint', 'workwithus', fixture('pinpoint-postings.json'), { company: 'workwithus', rawLocation: 'London, London | Remote', remote: true }],
];

test('a recorded answer of each system becomes stored jobs, and each job link names its board', async () => {
  assert.deepEqual(RECORDED.map((r) => r[0]).sort(), SYSTEMS.map((s) => s.name));
  for (const [ats, token, body, first] of RECORDED) {
    const { jobs } = await read(ats, token, async () => answer(body));
    assert.equal(jobs.length, 1, ats);
    const j = jobs[0];
    assert.deepEqual({ company: j.company, rawLocation: j.rawLocation, remote: j.remote }, first, ats);
    assert.ok(j.title && j.desc, ats);
    assert.deepEqual([parseBoardUrl(j.url).jobId, boardTarget([{ url: j.url }]).token], [j.sourceId, token], ats);
  }
});

// Workable sends one entry for each place of a job, under one shortcode.
const entry = (city, region, country) => ({ title: 'Product Designer', shortcode: '5E494FB5A4', telecommuting: true, description: '<p>Design.</p>', city, state: region, country, locations: [{ city, region, country, hidden: false }] });
const PLACES = [entry('London', 'England', 'United Kingdom'), entry('', '', 'United States'), entry('', '', 'Germany')];

test('a Workable job in several places is one job that a search finds by each of them', async () => {
  const { jobs } = await read('workable', 'acme', async () => answer({ name: 'Acme', jobs: PLACES }));
  assert.deepEqual(jobs.map((j) => j.rawLocation), ['London, England, United Kingdom | Germany | United States | Remote']);
  for (const box of [{ place: ['london'] }, { place: ['germany'] }, { place: ['austin'], country: ['US'] }]) assert.equal(jobMatches(jobs[0], parseWords({ title: ['designer'], ...box })), true, JSON.stringify(box));
  assert.equal(jobMatches(jobs[0], parseWords({ title: ['designer'], place: ['austin'], country: ['CA'] })), false);
});

test('the next read of an unchanged Workable job in several places keeps its review, in any order of the entries', async () => {
  const state = { jobs: {} };
  const sweepOf = async (list) => mergeJobs(state, (await read('workable', 'acme', async () => answer({ name: 'Acme', jobs: list }))).jobs, new Date().toISOString());
  await sweepOf(PLACES);
  const [job] = Object.values(state.jobs);
  Object.assign(job, { status: 'reviewed', reviewedHash: job.hash });
  await sweepOf([...PLACES].reverse());
  assert.deepEqual([Object.keys(state.jobs).length, job.hash === job.reviewedHash, job.reviewAgain], [1, true, undefined]);
});

test('pay that a system gives as fields is kept', async () => {
  const offer = { ...fixture('recruitee-offers.json').offers[0], salary: { min: 4000, max: 5000, currency: 'EUR', period: 'month' } };
  assert.equal((await read('recruitee', 'bunq', async () => answer({ offers: [offer] }))).jobs[0].salary, '4000-5000 EUR per month');
});

test('a failed read, another shape or a redirect is never a board with no jobs', async () => {
  const why = async (ats, body, status) => (await read(ats, 'acme', async () => answer(body, status))).reason;
  for (const [ats, empty] of [['workable', { jobs: [] }], ['recruitee', { offers: [] }], ['pinpoint', { data: [] }], ['teamtailor', '<rss><channel></channel></rss>']]) {
    assert.equal(await why(ats, empty), 'no postings returned', ats);
    assert.equal(await why(ats, ats === 'teamtailor' ? '<html></html>' : { error: 'x' }), 'unexpected answer shape', ats);
    assert.equal(await why(ats, '', 404), 'http 404', ats);
  }
  assert.match(await why('teamtailor', '', 301), /redirects, which is not followed/);
});

// The check that closes a saved job (boardsearch.mjs readBoardFacts, work.mjs takeOutUnlisted), for a job of each system.
test('a saved job closes only when a whole read of its board no longer lists it', async () => {
  const BROKEN = { teamtailor: (b) => b.replace('</channel>', '<item><title>no link</title></item></channel>'), workable: (b) => ({ ...b, jobs: [...b.jobs, { title: 'no code' }] }), recruitee: (b) => ({ offers: [...b.offers, { title: 'no slug' }] }), pinpoint: (b) => ({ data: [...b.data, { title: 'no path' }] }) };
  const OTHER = { teamtailor: (b) => b.replace(/\/jobs\/\d+/g, '/jobs/1'), workable: (b) => ({ ...b, jobs: b.jobs.map((j) => ({ ...j, shortcode: 'AAAAAAAAAA' })) }), recruitee: (b) => ({ offers: b.offers.map((j) => ({ ...j, slug: 'another-role' })) }), pinpoint: (b) => ({ data: b.data.map((j) => ({ ...j, path: '/en/postings/00000000-0000-0000-0000-000000000000' })) }) };
  for (const [ats, token, body] of RECORDED) {
    const after = async (next, status) => {
      const state = { jobs: {}, approvals: {}, applications: [] };
      mergeJobs(state, (await read(ats, token, async () => answer(body))).jobs, new Date(Date.now() - 3 * 86400000).toISOString());
      Object.values(state.jobs)[0].status = 'reviewed';
      resetSystems();
      await readBoardFacts({ keys: Object.keys(state.jobs), fetch: async () => answer(next, status), since: Date.now(), load: () => state, update: (f) => f(state) });
      takeOutUnlisted(state);
      const [j] = Object.values(state.jobs);
      return [j.status, j.boardSays.says];
    };
    assert.deepEqual(await after(body), ['reviewed', 'listed'], ats);
    assert.deepEqual(await after(OTHER[ats](body)), ['closed', 'not_listed'], ats);
    assert.deepEqual(await after(BROKEN[ats](OTHER[ats](body))), ['reviewed', 'unread'], `${ats}: an entry that says nothing`);
    assert.deepEqual(await after('', 404), ['reviewed', 'unread'], `${ats}: not read`);
  }
});

test('each system allows its own read address and no other, as a logged out GET that follows no redirect', async () => {
  for (const s of SYSTEMS) {
    const url = new URL(s.apiUrl('acme'));
    assert.equal(s.allows(url), true, s.name);
    for (const bad of [`http://${url.host}${url.pathname}${url.search}`, `https://${url.host}/admin`, `https://${url.host}.example.com${url.pathname}${url.search}`, `https://user@${url.host}${url.pathname}${url.search}`]) assert.equal(s.allows(new URL(bad)), false, bad);
    for (const bad of ['../x', 'a.b.c', 'x/y', '', 'evil.com#']) assert.throws(() => s.apiUrl(bad), /bad board token/, `${s.name} ${bad}`);
    let seen = null;
    await guardedFetch(url.href, { redirect: 'follow', method: 'POST', headers: { cookie: 'a=1' } }, async (u, o) => { seen = o; return { ok: true }; });
    assert.deepEqual([seen.method, seen.redirect, seen.headers.cookie], ['GET', 'manual', undefined], s.name);
  }
});

test('after a 429 or a 403 a system is not asked again in the command', async () => {
  for (const status of [429, 403]) {
    resetSystems();
    let calls = 0;
    const get = () => inTurn({ name: 'fake', pauseMs: 0 }, async () => { calls++; return { status }; });
    await get();
    await assert.rejects(get(), new RegExp(`not read: fake answered ${status}`));
    assert.equal(calls, 1);
  }
  resetSystems();
});

// Teamtailor: a feed of 100 jobs a page, also on an employer's own host.
const item = (id, host = 'careers.acme.example') => `<item><title>Engineer ${id}</title><link>https://${host}/jobs/${id}-engineer</link></item>`;
const rss = (items, mark = 'https://teamtailor.com/locations') => `<rss xmlns:tt="${mark}"><channel><title>Acme</title>${items.join('')}</channel></rss>`;
const OWN = 'host_careers.acme.example';
const publicName = async () => [{ address: '93.184.216.34', family: 4 }];
const redirect = (to) => ({ ok: false, status: 301, headers: { get: () => to }, text: async () => '' });
const counting = (answers) => { const urls = []; return { urls, fetch: async (u, o) => { urls.push(u); assert.equal(o.redirect, 'manual'); return answers(u); } }; };

test('every page of a feed is read', async () => {
  const c = counting((u) => answer(rss(u.includes('offset=100') ? [item(20000001)] : Array.from({ length: 100 }, (_, i) => item(1000 + i)))));
  const res = await read('teamtailor', 'acme', c.fetch);
  assert.deepEqual(c.urls, ['https://acme.teamtailor.com/jobs.rss', 'https://acme.teamtailor.com/jobs.rss?offset=100']);
  assert.deepEqual([res.jobs.length, res.jobs.at(-1).url], [101, 'https://acme.teamtailor.com/jobs/20000001-engineer']);
});

test('an employer own host is read with a Teamtailor feed only, and its job links stay on it', async () => {
  const c = counting(() => answer(rss([item(1), item(2, 'evil.example'), item(3).replace('https://', 'http://')])));
  const res = await read('teamtailor', OWN, c.fetch, { lookup: publicName });
  assert.deepEqual(c.urls, ['https://careers.acme.example/jobs.rss']);
  assert.deepEqual(res.jobs.map((j) => [j.url, j.board]), [['https://careers.acme.example/jobs/1-engineer', `teamtailor:${OWN}`]]);
  assert.equal((await read('teamtailor', OWN, async () => answer(rss([item(1)], 'x')), { lookup: publicName })).reason, 'unexpected answer shape');
  assert.equal(teamtailor.rowToken('https://careers.acme.example/jobs/7-engineer'), OWN);
  const ep = { url: 'https://careers.acme.example/jobs/7-engineer', system: 'teamtailor', token: OWN, jobId: '7' };
  assert.equal(samePosting(ep, `${ep.url}/applications/new`), true);
  assert.equal(samePosting(ep, 'https://elsewhere.example/jobs/7-engineer'), false);
});

test('a subdomain redirect is followed one time, over https, to the same feed path only', async () => {
  const c = counting((u) => (u.startsWith('https://acme.') ? redirect('https://careers.acme.example/jobs.rss') : answer(rss([item(1)]))));
  assert.equal((await read('teamtailor', 'acme', c.fetch, { lookup: publicName })).jobs.length, 1);
  assert.deepEqual(c.urls, ['https://acme.teamtailor.com/jobs.rss', 'https://careers.acme.example/jobs.rss']);
  for (const to of ['http://careers.acme.example/jobs.rss', 'https://careers.acme.example/login', 'https://careers.acme.example/jobs.rss?x=1', 'https://a:b@careers.acme.example/jobs.rss', 'https://careers.acme.example:8443/jobs.rss', 'https://127.0.0.1/jobs.rss', 'https://localhost/jobs.rss']) {
    const bad = counting(() => redirect(to));
    assert.match((await read('teamtailor', 'acme', bad.fetch, { lookup: publicName })).reason, /not followed/, to);
    assert.equal(bad.urls.length, 1, to);
  }
  const twice = counting(() => redirect('https://careers.acme.example/jobs.rss'));
  assert.match((await read('teamtailor', 'acme', twice.fetch, { lookup: publicName })).reason, /not followed/);
  assert.equal(twice.urls.length, 2);
});

test('an address literal, a local name or a name that resolves inside is never read', async () => {
  const none = async () => assert.fail('not read');
  const why = async (host, lookup = publicName) => (await read('teamtailor', `host_${host}`, none, { lookup })).reason;
  for (const h of ['127.0.0.1', 'localhost', 'intranet', 'printer.local', '[::1]']) assert.match(await why(h), /bad board token/, h);
  for (const address of ['127.0.0.1', '10.1.2.3', '169.254.169.254', 'fd00::1']) assert.match(await why('careers.acme.example', async () => [{ address }]), /local or private address/, address);
  assert.match(await why('www.linkedin.com'), /never-automated/);
});
