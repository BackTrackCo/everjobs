import test from 'node:test';
import assert from 'node:assert/strict';
import { boardTarget, fetchBoard, parseBoardUrl, samePosting } from '../../skills/everjobs-start/scripts/lib/boards.mjs';
import teamtailor from '../../skills/everjobs-start/scripts/lib/systems/teamtailor.mjs';
import { resetSystems } from '../../skills/everjobs-start/scripts/lib/systems/index.mjs';

const item = (id, extra = '') => `<item><title>Engineer ${id}</title><description>&lt;p&gt;Build things. Salary: €90,000 - €110,000&lt;/p&gt;</description><pubDate>Wed, 09 Dec 2026 13:43:37 +0100</pubDate><link>https://careers.acme.example/jobs/${id}-engineer</link><remoteStatus>hybrid</remoteStatus>${extra}<tt:locations><tt:location><tt:name>HQ</tt:name><tt:city>Berlin</tt:city><tt:country>Germany</tt:country></tt:location></tt:locations></item>`;
const rss = (items) => `<?xml version="1.0"?><rss version="2.0" xmlns:tt="x"><channel><title>Acme</title>${items.join('')}</channel></rss>`;
const entry = { ats: 'teamtailor', token: 'acme', name: '' };
const answer = (body, status = 200) => ({ ok: status < 300, status, text: async () => body });

test('every page of a feed is read and each job is stored on the company subdomain', async () => {
  const urls = [];
  const res = await fetchBoard(entry, async (u) => {
    urls.push(u);
    return answer(rss(u.includes('offset=100') ? [item(20000001)] : Array.from({ length: 100 }, (_, i) => item(1000 + i))));
  });
  assert.deepEqual(urls, ['https://acme.teamtailor.com/jobs.rss', 'https://acme.teamtailor.com/jobs.rss?offset=100']);
  assert.equal(res.jobs.length, 101);
  const j = res.jobs.at(-1);
  assert.deepEqual([j.url, j.company, j.rawLocation, j.remote, j.sourceId], ['https://acme.teamtailor.com/jobs/20000001-engineer', 'Acme', 'Berlin, Germany', false, '20000001']);
  assert.match(j.desc, /Build things/);
  assert.match(j.salary, /90,000/);
  assert.equal(parseBoardUrl(j.url).jobId, '20000001');
  assert.equal(boardTarget([{ url: j.url }]).token, 'acme');
});

test('a feed that fails, redirects or has another shape is never a board with no jobs', async () => {
  const why = async (fetch) => (await fetchBoard(entry, fetch)).reason;
  assert.match(await why(async () => answer('', 301)), /redirects, which is not followed/);
  assert.equal(await why(async () => answer('<html>maintenance</html>')), 'unexpected answer shape');
  assert.equal(await why(async () => answer(rss(['<item><name>x</name></item>']))), 'unexpected answer shape');
  assert.equal(await why(async () => answer(rss([]))), 'no postings returned');
  let n = 0;
  assert.equal(await why(async () => (n++ ? answer('', 500) : answer(rss(Array.from({ length: 100 }, (_, i) => item(2000 + i)))))), 'http 500');
});

test('a company subdomain with the region label na parses', () => {
  assert.equal(parseBoardUrl('https://acme.na.teamtailor.com/jobs/1-x').token, 'acme.na');
});

// An employer's own host.
const own = { ats: 'teamtailor', token: 'host_careers.acme.example', name: '' };
const ownFeed = (items, mark = 'https://teamtailor.com/locations') => rss(items).replace('xmlns:tt="x"', `xmlns:tt="${mark}"`);
const publicName = async () => [{ address: '93.184.216.34', family: 4 }];
const read = async (entry, fetch, lookup = publicName) => { resetSystems(); return fetchBoard(entry, fetch, { lookup }); };
const redirect = (to) => ({ ok: false, status: 301, headers: { get: () => to }, text: async () => '' });
const counting = (answers) => { const urls = []; return { urls, fetch: async (u, o) => { urls.push(u); assert.equal(o.redirect, 'manual'); return answers(u); } }; };

test('a board on an employer own host is read there, and its job links stay on that host', async () => {
  const c = counting(() => answer(ownFeed([item(1), item(2).replace('careers.acme.example', 'evil.example'), item(3).replace('https://careers', 'http://careers')])));
  const res = await read(own, c.fetch);
  assert.deepEqual(c.urls, ['https://careers.acme.example/jobs.rss']);
  assert.deepEqual(res.jobs.map((j) => [j.url, j.board]), [['https://careers.acme.example/jobs/1-engineer', 'teamtailor:host_careers.acme.example']]);
});

test('a subdomain redirect is followed one time, over https, to the same feed path only', async () => {
  const c = counting((u) => (u.startsWith('https://acme.') ? redirect('https://careers.acme.example/jobs.rss') : answer(ownFeed([item(1)]))));
  const res = await read(entry, c.fetch);
  assert.deepEqual(c.urls, ['https://acme.teamtailor.com/jobs.rss', 'https://careers.acme.example/jobs.rss']);
  assert.equal(res.jobs[0].url, 'https://careers.acme.example/jobs/1-engineer');
  for (const to of ['http://careers.acme.example/jobs.rss', 'https://careers.acme.example/login', 'https://careers.acme.example/jobs.rss?x=1', 'https://a:b@careers.acme.example/jobs.rss', 'https://careers.acme.example:8443/jobs.rss', 'https://127.0.0.1/jobs.rss', 'https://[::1]/jobs.rss', 'https://localhost/jobs.rss', 'https://intranet/jobs.rss']) {
    const bad = counting(() => redirect(to));
    assert.match((await read(entry, bad.fetch)).reason, /not followed/, to);
    assert.equal(bad.urls.length, 1, to);
  }
  const twice = counting(() => redirect('https://careers.acme.example/jobs.rss'));
  assert.match((await read(entry, twice.fetch)).reason, /not followed/);
  assert.equal(twice.urls.length, 2);
  const direct = counting(() => redirect('https://other.acme.example/jobs.rss'));
  assert.match((await read(own, direct.fetch)).reason, /not followed/, 'a host from the board file follows no redirect');
  assert.equal(direct.urls.length, 1);
});

test('an address literal, a local name or a name that resolves inside is never read', async () => {
  const none = async () => assert.fail('not read');
  for (const h of ['127.0.0.1', '10.0.0.5', 'localhost', 'intranet', 'printer.local', 'db.internal', '[::1]']) {
    assert.match((await read({ ...own, token: `host_${h}` }, none)).reason, /bad board token/, h);
    assert.equal(teamtailor.rowToken(`https://${h}/jobs/1-x`), null, h);
  }
  for (const address of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '169.254.169.254', '::1', 'fd00::1']) assert.match((await read(own, none, async () => [{ address }])).reason, /local or private address/, address);
  assert.match((await read(own, none, async () => { throw new Error('nx'); })).reason, /did not resolve/);
  assert.match((await read({ ...own, token: 'host_www.linkedin.com' }, none)).reason, /never-automated/);
});

test('an own host must answer with a Teamtailor feed', async () => {
  for (const body of [ownFeed([item(1)], 'x'), rss([item(1)]), '<html></html>']) assert.equal((await read(own, async () => answer(body))).reason, 'unexpected answer shape');
});

test('a 403 from one own host stops that host only', async () => {
  resetSystems();
  const get = (token, status) => fetchBoard({ ...own, token }, async () => answer(ownFeed([item(1).replace('careers.acme.example', token.slice(5))]), status), { lookup: publicName });
  assert.equal((await get('host_careers.acme.example', 403)).reason, 'http 403');
  assert.match((await get('host_careers.acme.example', 200)).reason, /not read: teamtailor answered 403/);
  assert.equal((await get('host_jobs.other.example', 200)).ok, true);
  resetSystems();
});

test('a row on an own host names its board, and its page is that job on that host', () => {
  assert.equal(teamtailor.rowToken('https://careers.acme.example/jobs/7-engineer'), 'host_careers.acme.example');
  assert.equal(teamtailor.rowToken('https://acme.teamtailor.com/jobs/7-engineer'), null);
  const ep = { url: 'https://careers.acme.example/jobs/7-engineer', system: 'teamtailor', token: own.token, jobId: '7' };
  assert.equal(samePosting(ep, 'https://careers.acme.example/jobs/7-engineer/applications/new'), true);
  assert.equal(samePosting(ep, 'https://careers.acme.example/jobs/8-other'), false);
  assert.equal(samePosting(ep, 'https://elsewhere.example/jobs/7-engineer'), false);
});
