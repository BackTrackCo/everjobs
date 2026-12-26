import test from 'node:test';
import assert from 'node:assert/strict';
import { boardTarget, fetchBoard, parseBoardUrl } from '../../skills/everjobs-start/scripts/lib/boards.mjs';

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
  assert.match(await why(async () => answer('', 301)), /another domain/);
  assert.equal(await why(async () => answer('<html>maintenance</html>')), 'unexpected answer shape');
  assert.equal(await why(async () => answer(rss(['<item><name>x</name></item>']))), 'unexpected answer shape');
  assert.equal(await why(async () => answer(rss([]))), 'no postings returned');
  let n = 0;
  assert.equal(await why(async () => (n++ ? answer('', 500) : answer(rss(Array.from({ length: 100 }, (_, i) => item(2000 + i)))))), 'http 500');
});

test('a company subdomain with the region label na parses', () => {
  assert.equal(parseBoardUrl('https://acme.na.teamtailor.com/jobs/1-x').token, 'acme.na');
});
