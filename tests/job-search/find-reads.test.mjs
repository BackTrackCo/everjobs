// The reads that were moved: each source once, the words box, the parse and the web guard. All people and companies are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assertAllowed, guardedFetch } from '../../skills/everjobs-start/scripts/lib/find/net.mjs';
import { jobMatches, parseWords, selectBoards } from '../../skills/everjobs-start/scripts/lib/find/boardsearch.mjs';
import { normalizeBoard, parseBoardUrl } from '../../skills/everjobs-start/scripts/lib/find/boards.mjs';
import { rowRule, fileSystems } from '../../skills/everjobs-start/scripts/lib/find/filejobs.mjs';
import { runFreelance } from '../../skills/everjobs-start/scripts/lib/find/freelance.mjs';
import { runYc } from '../../skills/everjobs-start/scripts/lib/find/yc.mjs';
import { change, dailyFiles, dir, file, home, J, jobs, network, saved, state } from './helpers/find.mjs';

test('the web guard keeps its list of hosts and refuses all else', async () => {
  for (const ok of ['https://boards-api.greenhouse.io/v1/boards/a/jobs', 'https://api.lever.co/v0/postings/a', 'https://api.ashbyhq.com/posting-api/job-board/a', 'https://acme.recruitee.com/api/offers/']) assert.doesNotThrow(() => assertAllowed(ok), ok);
  for (const bad of ['https://example.com/', 'https://www.linkedin.com/jobs/view/1', 'https://news.ycombinator.com/item?id=1', 'https://www.ycombinator.com/jobs/role/software-engineer', 'https://acme.recruitee.com/other', 'https://luma.com/x']) assert.throws(() => assertAllowed(bad), bad);
  await assert.rejects(guardedFetch('https://example.com/', {}, async () => new Response('')), /host not allowed/);
});

test('the three board systems parse the saved answers', () => {
  for (const [ats, name] of [['greenhouse', 'greenhouse-figma.json'], ['lever', 'lever-1inch.json'], ['ashby', 'ashby-linear.json']]) {
    const json = JSON.parse(saved(name));
    const list = normalizeBoard(ats, json, { ats, token: 'acme', region: 'us', name: 'Acme' });
    assert.ok(list.length, ats);
    for (const j of list) assert.ok(j.title && j.url.startsWith('https://') && j.sourceId && typeof j.desc === 'string', ats);
  }
  assert.equal(parseBoardUrl('https://jobs.lever.co/acme/11111111-2222'), null, 'a cut id is no job');
  assert.equal(parseBoardUrl('https://acme.recruitee.com/o/engineer').ats, 'recruitee');
});

test('the words box: hyphens, place or remote, a listed country, days on file rows only', () => {
  const w = parseWords({ title: ['back end'], place: ['berlin'], remote: true });
  assert.equal(jobMatches({ title: 'Back-End Engineer', rawLocation: 'Berlin' }, w), true);
  assert.equal(jobMatches({ title: 'Backend Engineer', rawLocation: 'Paris', remote: true }, w), true);
  assert.equal(jobMatches({ title: 'Backend Engineer', rawLocation: 'Paris' }, w), false);
  assert.throws(() => parseWords({ title: [] }), /title word/);
  assert.throws(() => parseWords({ title: ['x'], city: ['berlin'] }), /nothing reads words\.city/);
  const rule = rowRule(parseWords({ title: ['product'], place: ['austin'], country: ['US'], days: 5 }), Date.parse('2026-12-01'));
  assert.equal(rule({ title: 'Product Manager', location: 'Austin', country: 'US', remote: false, posted: '2026-11-01' }), 'no');
  assert.equal(rule({ title: 'Product Manager', location: 'Austin', country: 'US', remote: false, posted: null }), 'yes');
  assert.deepEqual(fileSystems(['greenhouse', 'recruitee', 'builtin', 'workday']), ['workday']);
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

test('the sweep reads the daily files too, and counting stores nothing', async () => {
  home();
  network(dailyFiles());
  const words = file({ title: ['product manager'], place: ['austin'], remote: true, country: ['US'] });
  const c = await J('find', 'boards', '--words', words, '--count');
  assert.equal(c.ok, true);
  assert.ok(c.files.rows > 0);
  assert.deepEqual([jobs().length, (state().search?.history ?? []).length], [0, 0]);
  const r = await J('find', 'boards', '--words', words);
  assert.equal(r.ok, true);
  assert.ok(r.new > 0, JSON.stringify(r));
  assert.equal(r.new, jobs().length);
  assert.ok(jobs().every((j) => j.via === 'files' && j.found === 'The company\'s careers page' && j.warnings.includes('not confirmed open')));
});

test('a read with no search under way frees the disk of the downloaded pages, and keeps the light rows and each text', async () => {
  home();
  const files = path.join(dir(), 'find', 'daily-files');
  const rows = () => fs.readdirSync(files).filter((f) => f.endsWith('.rows'));
  network(dailyFiles());
  await J('read', '--person', file({ role: 'Product manager', roleWords: ['product'], remote: true, freelance: 'off', places: ['Austin'], facts: {} }));
  await J('find', 'boards', '--words', file({ title: ['product manager'], place: ['austin'], remote: true, country: ['US'] }));
  const kept = rows();
  assert.ok(kept.length);
  fs.mkdirSync(path.join(files, 'pages'));
  fs.writeFileSync(path.join(files, 'pages', 'workday-1'), 'x'); // the saved files have no page of the kind that is kept
  const other = (at) => change((s) => { s.search.history = s.search.history.filter((h) => !h.open).concat({ id: 's9', kind: 'boards', input: {}, at: new Date(at).toISOString(), open: true }); });
  other(Date.now() - 3600000);
  assert.equal((await J('read')).ok, true);
  assert.deepEqual(fs.readdirSync(path.join(files, 'pages')), ['workday-1'], 'another box still reads them');
  other(Date.now() - 3 * 3600000); // a search that died
  fs.chmodSync(path.join(files, 'pages'), 0o500);
  const stuck = await J('read', '--again');
  fs.chmodSync(path.join(files, 'pages'), 0o700);
  assert.ok(stuck.jobs > 0, 'pages that cannot be removed stop no read');
  assert.ok(fs.existsSync(path.join(files, 'pages', 'workday-1')));
  const r = await J('read', '--again');
  assert.equal(fs.existsSync(path.join(files, 'pages')), false);
  assert.deepEqual(rows(), kept);
  const shown = await J('read', '--file', r.calls.flat().find((c) => c.kind === 'slice').file);
  for (const j of JSON.parse(fs.readFileSync(shown.file, 'utf8')).jobs) assert.ok([j.text].flat().join('').trim(), j.key);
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

test('the hiring systems of the added readers: one board of each is read', async () => {
  const rss = `<rss xmlns:tt="https://teamtailor.com/locations"><channel><title>Acme</title><item><title>Engineer</title><link>https://acme.teamtailor.com/jobs/7-engineer</link><description>Go</description></item></channel></rss>`;
  const cases = [
    ['teamtailor', 'https://acme.teamtailor.com/jobs.rss', rss],
    ['workable', 'https://apply.workable.com/api/v1/widget/accounts/acme', { jobs: [{ title: 'Engineer', shortcode: 'ABC123', description: 'Go' }] }],
    ['recruitee', 'https://acme.recruitee.com/api/offers/', { offers: [{ title: 'Engineer', slug: 'engineer', status: 'published', description: 'Go' }] }],
    ['pinpoint', 'https://acme.pinpointhq.com/postings.json', { data: [{ title: 'Engineer', path: '/en/postings/11111111-2222-3333-4444-555555555555', description: 'Go' }] }],
  ];
  for (const [ats, url, body] of cases) {
    home();
    network([[url, body]]);
    const r = await J('find', 'boards', '--words', file({ title: ['engineer'] }), '--only', file([{ name: 'Acme', board: `${ats}:acme` }]));
    assert.deepEqual([r.ok, r.new], [true, 1], `${ats} ${JSON.stringify(r)}`);
    assert.equal(jobs()[0].ats, ats);
  }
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
