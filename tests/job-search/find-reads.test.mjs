// The reads that were moved: each source once, the words box, the parse and the web guard. All people and companies are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAllowed, guardedFetch } from '../../skills/everjobs-start/scripts/lib/net.mjs';
import { jobMatches, parseWords, selectBoards } from '../../skills/everjobs-start/scripts/lib/boardsearch.mjs';
import { normalizeBoard, parseBoardUrl } from '../../skills/everjobs-start/scripts/lib/boards.mjs';
import { runFreelance } from '../../skills/everjobs-start/scripts/lib/freelance.mjs';
import { runYc } from '../../skills/everjobs-start/scripts/lib/yc.mjs';
import { dailyFiles, file, home, J, jobs, network, saved, state, change } from './helpers/find.mjs';

test('the web guard keeps its list of hosts and refuses all else', async () => {
  for (const ok of ['https://boards-api.greenhouse.io/v1/boards/a/jobs', 'https://api.lever.co/v0/postings/a', 'https://api.ashbyhq.com/posting-api/job-board/a']) assert.doesNotThrow(() => assertAllowed(ok), ok);
  for (const bad of ['https://example.com/', 'https://www.linkedin.com/jobs/view/1', 'https://news.ycombinator.com/item?id=1', 'https://www.ycombinator.com/jobs/role/software-engineer', 'https://luma.com/x']) assert.throws(() => assertAllowed(bad), bad);
  await assert.rejects(guardedFetch('https://example.com/', {}, async () => new Response('')), /host not allowed/);
  // The one link that the person gave may be outside the list. It is never read when it points inside, by its name or by what its name resolves to.
  let fetched = 0;
  const read = (url, address) => guardedFetch(url, {}, async () => { fetched += 1; return new Response(''); }, { allowUrl: url, lookup: async () => [{ address }] });
  for (const url of ['https://localhost/cv.pdf', 'https://127.0.0.1/cv.pdf', 'https://192.168.1.4/cv.pdf', 'https://[::1]/cv.pdf', 'https://nas.local/cv.pdf']) await assert.rejects(read(url, '93.184.216.34'), url);
  for (const address of ['10.0.0.5', '127.0.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.5', 'fd00::1']) await assert.rejects(read('https://files.example.org/cv.pdf', address), address);
  assert.equal(fetched, 0);
  await read('https://files.example.org/cv.pdf', '93.184.216.34');
  assert.equal(fetched, 1);
});

test('the three board systems parse the saved answers', () => {
  for (const [ats, name] of [['greenhouse', 'greenhouse-figma.json'], ['lever', 'lever-1inch.json'], ['ashby', 'ashby-linear.json']]) {
    const json = JSON.parse(saved(name));
    const list = normalizeBoard(ats, json, { ats, token: 'acme', region: 'us', name: 'Acme' });
    assert.ok(list.length, ats);
    for (const j of list) assert.ok(j.title && j.url.startsWith('https://') && j.sourceId && typeof j.desc === 'string', ats);
  }
  assert.equal(parseBoardUrl('https://jobs.lever.co/acme/11111111-2222'), null, 'a cut id is no job');
});

test('the words box: hyphens, place or remote', () => {
  const w = parseWords({ title: ['back end'], place: ['berlin'], remote: true });
  assert.equal(jobMatches({ title: 'Back-End Engineer', rawLocation: 'Berlin' }, w), true);
  assert.equal(jobMatches({ title: 'Backend Engineer', rawLocation: 'Paris', remote: true }, w), true);
  assert.equal(jobMatches({ title: 'Backend Engineer', rawLocation: 'Paris' }, w), false);
  assert.throws(() => parseWords({ title: [] }), /title word/);
  assert.throws(() => parseWords({ title: ['x'], city: ['berlin'] }), /nothing reads words\.city/);
  assert.throws(() => parseWords({ title: ['x'], country: ['US'] }), /nothing reads words\.country/);
});

const GH = { jobs: [{ id: 101, title: 'Backend Engineer', company_name: 'Acme', location: { name: 'Berlin, Germany' }, content: 'Go services. Salary: $150,000 - $180,000.', first_published: '2025-01-01T00:00:00Z' }, { id: 102, title: 'Designer', company_name: 'Acme', location: { name: 'Berlin' }, content: 'x' }] };

test('the sweep reads named boards, keeps an old posting and stores its words for a form', async () => {
  home();
  network([['https://boards-api.greenhouse.io/v1/boards/acme/', GH]]);
  const words = file({ title: ['engineer'], place: ['berlin'] });
  const r = await J('find', 'boards', '--words', words, '--only', file([{ name: 'Acme', board: 'greenhouse:acme' }]));
  assert.deepEqual([r.ok, r.found, r.new, r.search], [true, 1, 1, 's1']);
  const [j] = jobs();
  assert.equal(j.found, 'The company\'s careers page');
  assert.equal(j.place, 'Berlin, Germany');
  assert.equal(j.foundBy, 's1');
  assert.match(j.salary, /150,000/);
  assert.ok(j.warnings.includes('listed over 60 days'));
  assert.match(j.desc, /Go services/);
});

test('a sweep says which near titles and which places its words left out', () => {
  const row = (title, location) => ({ title, location, country: '', company: 'Acme', url: 'https://jobs.lever.co/acme/1' });
  const rows = [row('Backend Engineer', 'Toronto'), row('Software Engineer, Backend', 'Toronto'), row('Account Executive', 'Toronto'), row('Backend Engineer', 'Paris'), row('Backend Engineer', 'Paris'), row('Backend Engineer', 'Remote - North America'), row('Engineer', 'Paris')];
  const { matched, leftOut } = selectBoards({ lever: rows }, {}, parseWords({ title: ['backend engineer'], place: ['toronto'] }));
  assert.equal(matched, 1);
  assert.deepEqual(leftOut, { byTitle: 1, titles: ['Software Engineer, Backend (1)'], byPlace: 3, places: ['Remote - North America (1)', 'Paris (2)'] });
});

test('a sweep over the limit reads nothing and leaves no entry', async () => {
  home();
  process.env.JOB_SEARCH_SWEEP_LIMIT = '1';
  const net = network(dailyFiles());
  // two known boards, so the count is over the limit also where this Node does not read the daily file
  change((s) => { (s.search ||= { history: [] }).boards = ['acme', 'zeta'].map((token) => ({ name: token, ats: 'ashby', token, region: 'us', from: 'model', lastRead: null })); });
  const r = await J('find', 'boards', '--words', file({ title: ['e'] }));
  delete process.env.JOB_SEARCH_SWEEP_LIMIT;
  assert.equal(r.why, 'too_wide', JSON.stringify(r));
  assert.equal(net.calls.some((u) => u.includes('api.')), false);
  assert.equal(state().search.history.length, 0);
});

test('company names become boards', async () => {
  home();
  network([['https://api.ashbyhq.com/posting-api/job-board/zeta', { jobs: [{ id: 'a', title: 'x', location: 'Berlin' }] }]]);
  const r = await J('find', 'companies', file(['Zeta']));
  assert.deepEqual([r.ok, r.new, r.added[0].board], [true, 1, 'ashby:zeta']);
});

test('Hacker News: thread comments and job stories wait as posts, and a failed half is a note', async () => {
  home();
  network([
    ['https://hn.algolia.com/api/v1/search_by_date', { hits: [{ objectID: '1', title: 'Ask HN: Who is hiring?', created_at_i: 1 }] }],
    ['https://hn.algolia.com/api/v1/search?', { hits: [{ objectID: '11', parent_id: 1, author: 'a', created_at_i: 2, comment_text: 'Acme is hiring a backend engineer, write to jobs@acme.example' }] }],
    ['https://hacker-news.firebaseio.com/v0/jobstories.json', 500],
  ]);
  const r = await J('find', 'hn', '--words', 'backend, go');
  assert.deepEqual([r.ok, r.found, r.posts], [true, 1, 1]);
  assert.match(r.notes[0], /job stories/);
  assert.equal(state().posts[0].foundBy, r.search);
});

test('Y Combinator pages and the freelance feeds store jobs with where they were found', async () => {
  home();
  const slug = 'software-engineer';
  network([[`https://www.ycombinator.com/jobs/role/${slug}`, saved('yc/role-software-engineer.html')], ['https://www.ycombinator.com/companies/', saved('yc/company-placeholder.html')]]);
  // the reader itself, with no wait between two pages
  const y = await runYc({ fetch: globalThis.fetch, profile: { places: [], search: { ycRole: slug } }, sleep: async () => {} });
  assert.ok(y.kept > 0, JSON.stringify(y));
  assert.ok(jobs().every((j) => j.found === 'Y Combinator\'s job pages' && j.url.startsWith('https://www.ycombinator.com/companies/')));
  home();
  network([]);
  const none = await J('find', 'yc', '--role', slug);
  assert.deepEqual([none.ok, none.new, none.notes.length], [true, 0, 1]);
  home();
  network([['https://himalayas.app/', saved('freelance/himalayas.json')], ['https://weworkremotely.com/categories/remote-back-end', saved('freelance/wwr.xml')], ['https://weworkremotely.com/', '<rss><channel></channel></rss>']]);
  const f = await runFreelance({ fetch: globalThis.fetch, profile: {}, now: Date.parse('2026-11-25T00:00:00Z'), sleep: async () => {}, foundBy: 's9' });
  assert.ok(f.kept > 0, JSON.stringify(f));
  assert.deepEqual([...new Set(jobs().map((j) => j.found))].sort(), ['Himalayas', 'We Work Remotely']);
});

test('a search that never ran to its end stays open in the history, and one that did is not', async () => {
  home();
  const during = [];
  network([['https://www.ycombinator.com/', () => { during.push(state().search.history[0].open); return 404; }]]); // what a session that dies here leaves
  await J('find', 'yc', '--role', 'software-engineer');
  assert.equal(during[0], true);
  const [h] = (await J('searches')).history;
  assert.deepEqual([h.kind, h.open, Boolean(Date.parse(h.at))], ['yc', undefined, true]);
});
