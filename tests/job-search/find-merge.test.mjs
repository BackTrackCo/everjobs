// Results to stored jobs: what a second read keeps and changes, where a job was found, posts, pages and the searches. All invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mergeJobs, needsPage, takeResults } from '../../skills/everjobs-start/scripts/lib/results.mjs';
import { emailForm } from '../../skills/everjobs-start/scripts/lib/form.mjs';
import { change, dir, file, home, J, jobs, network, state } from './helpers/find.mjs';

const NOW = '2026-12-01T10:00:00.000Z';
const board = (more = {}) => ({ url: 'https://jobs.ashbyhq.com/acme/1', ats: 'ashby', board: 'ashby:acme', sourceId: '1', title: 'Backend Engineer', company: 'Acme', city: 'Berlin', region: '', country: 'DE', rawLocation: 'Berlin | Remote', remote: false, desc: 'Go services.', place: 'Berlin|', applyLinks: ['https://jobs.ashbyhq.com/acme/1'], ...more });
const merge = (list) => change((s) => mergeJobs(s, list, NOW));

test('a second read keeps the key, and a changed text is read again with the holds of the reader gone', () => {
  home();
  const [key] = merge([board()]);
  change((s) => Object.assign(s.jobs[key], { fit: 80, mark: 'fit', holdWarnings: ['visa'], readHolds: ['unnamed company'], warnings: ['visa', 'kept'] }));
  assert.deepEqual(merge([board()]), []);
  assert.equal(state().jobs[key].reread, undefined);
  merge([board({ url: 'https://jobs.ashbyhq.com/acme/1?utm_source=x', desc: 'Rust services.' })]);
  const j = state().jobs[key];
  assert.deepEqual([jobs().length, j.key, j.desc, j.reread, j.warnings, j.holdWarnings, j.readHolds], [1, key, 'Rust services.', 'posting changed after it was read', ['visa', 'kept'], ['visa'], undefined]);
});

test('twins are compared by city and region, not by the words of the place', () => {
  home();
  merge([board({ url: 'https://a.example/1', ats: null, board: null, sourceId: undefined })]);
  merge([board({ url: 'https://b.example/2', ats: null, board: null, sourceId: undefined, rawLocation: 'Berlin, Germany' })]);
  assert.equal(jobs().length, 1);
  assert.deepEqual(jobs()[0].alsoAt, ['https://b.example/2']);
  merge([board({ url: 'https://c.example/3', ats: null, board: null, sourceId: undefined, city: 'Munich' })]);
  assert.equal(jobs().length, 2);
  merge([board({ url: 'https://d.example/4', company: 'Zeta', board: 'ashby:zeta', sourceId: '2' })]);
  merge([board({ url: 'https://e.example/5', company: 'Zeta', board: 'ashby:zeta', sourceId: '3' })]);
  assert.equal(jobs().length, 4, 'another city, and two openings of one board, are jobs of their own');
});

test('found is set once, and its arrival drops answers that wait', () => {
  home();
  change((s) => {
    s.jobs.a = { key: 'a', company: 'Acme', title: 'Backend Engineer', url: 'https://jobs.ashbyhq.com/acme/1', answers: { waits: [{ label: 'heard' }] } };
    s.jobs.b = { key: 'b', company: 'Bcme', title: 'Backend Engineer', url: 'https://jobs.ashbyhq.com/bcme/1', found: 'Indeed', answers: { waits: [{ label: 'x' }] } };
  });
  merge([board({ url: 'https://jobs.ashbyhq.com/acme/1' }), board({ url: 'https://jobs.ashbyhq.com/bcme/1', company: 'Bcme', board: 'ashby:bcme', found: 'LinkedIn' })]);
  const { a, b } = state().jobs;
  assert.deepEqual([a.found, a.answers, b.found, Boolean(b.answers)], ['The company\'s careers page', undefined, 'Indeed', true]);
});

test('a web hand-in: posts wait, platform results become jobs, and each says where it was found', async () => {
  home();
  network([]);
  const raw = [{ query: 'q', results: [
    { url: 'https://www.linkedin.com/jobs/view/1', title: 'Backend Engineer', company: 'Acme', snippet: 'Go', city: 'Berlin' },
    { url: 'https://careers.example/jobs/2', title: 'Data Engineer', company: 'Acme', snippet: 'SQL' },
    { url: 'https://x.com/acme/status/5', title: 'We are hiring', snippet: 'Acme hires a backend engineer', author: 'acme' },
    { url: 'https://www.reddit.com/r/forhire/1', title: '[hiring]', snippet: 'Kappa hires a designer for a short project' },
  ] }];
  const r = await J('find', 'web', file({ raw }), '--slice', 'berlin backend');
  assert.deepEqual([r.ok, r.new, r.posts], [true, 2, 2]);
  assert.deepEqual(jobs().map((j) => j.found).sort(), ['A web search', 'LinkedIn']);
  assert.ok(jobs().every((j) => j.foundBy === r.search && j.warnings.includes('not confirmed open') && j.openConfirmed === false));
  assert.equal((await J('find', 'web', file({ raw: 'x' }), '--slice', 'bad')).ok, false);
  assert.equal(state().search.history.length, 1, 'a refused file leaves no entry');
});

test('the post review: an opening with no page becomes a job that an email form takes', async () => {
  home();
  network([]);
  const text = 'Acme is hiring a backend engineer in Berlin. Write to jobs@acme.example with a short note about your work.';
  change((s) => { s.posts = [{ url: 'hn:1', author: 'a', text, status: 'new', source: 'hn', kind: 'comment', foundBy: 's7' }, { url: 'hn:2', author: 'b', text: 'no job here', status: 'new', source: 'hn', kind: 'job' }, { url: 'hn:3', author: 'c', text: 'waits', status: 'new', source: 'hn', kind: 'job' }]; });
  const posting = { title: 'Backend Engineer', employer: 'Acme', city: 'Berlin', region: '', country: '', remote: false, postedAt: null, employmentType: '', salary: null, applyLinks: [], description: 'A longer line that the reviewer wrote about this opening, with more words than the post has in it, but no address at all.', sourceUrl: 'hn:1' };
  const r = await J('posts', file({ batch: ['hn:1', 'hn:2', 'hn:3'], outcomes: [{ url: 'hn:1', outcome: 'job' }, { url: 'hn:2', outcome: 'not_hiring' }], postings: [posting] }));
  assert.deepEqual([r.ok, r.new, r.waiting], [true, 1, 1]);
  const [j] = jobs();
  assert.deepEqual([j.key, j.found, j.foundBy, j.desc], ['hn:1', 'Hacker News, Who is hiring', 's7', text]);
  assert.equal(emailForm(j, 'jobs@acme.example').email, 'jobs@acme.example');
  assert.equal(needsPage(j), true);
  await assert.rejects(takeResults({ obj: { batch: ['hn:3'], outcomes: [{ url: 'hn:3', outcome: 'job' }], postings: [] } }), /no posting with that sourceUrl/);
});

test('a bought answer is stored whole: a posting of a site where we do not apply, a project with no employer and a post', async () => {
  home();
  network([]);
  const text = `${'A long posting text. '.repeat(400)}The last line.`;
  const row = (more) => ({ title: 'Backend Engineer', employer: 'Acme', city: 'Berlin', region: '', country: '', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: [], description: text, ...more });
  assert.equal((await J('find', 'web', file({ postings: [row({ sourceUrl: 'https://www.linkedin.com/jobs/view/1' }), row({ marketplace: 'Upwork', employer: 'Upwork, client not named', sourceUrl: 'https://www.upwork.com/jobs/2' })] }), '--slice', 'paid, 0.02: x')).new, 2);
  assert.equal((await J('find', 'web', file({ results: [{ url: 'https://x.com/a/status/1', title: '', snippet: text }] }), '--slice', 'paid, 0.01: y')).posts, 1);
  assert.deepEqual(jobs().map((j) => [j.url, j.desc === text, j.marketplace]), [['https://www.linkedin.com/jobs/view/1', true, undefined], ['https://www.upwork.com/jobs/2', true, 'Upwork']]);
  assert.equal(needsPage(jobs()[0]), true);
  assert.equal(state().posts[0].body, text);
});

test('J page gives a page or ends it for good, and a later read keeps it', async () => {
  home();
  merge([board({ url: 'https://www.linkedin.com/jobs/view/1', ats: null, board: null, sourceId: undefined }), board({ url: 'https://www.indeed.com/2', company: 'Bcme', ats: null, board: null, sourceId: undefined })]);
  const [a, b] = jobs().map((j) => j.key);
  assert.equal((await J('page', a, 'https://www.linkedin.com/jobs/view/1')).ok, false);
  assert.equal((await J('page', a, 'https://acme.example/apply')).ok, true);
  assert.equal((await J('page', b, 'none', '--why', 'closed to outside people')).ok, true);
  merge([board({ url: 'https://www.linkedin.com/jobs/view/1', ats: null, board: null, sourceId: undefined })]);
  const s = state().jobs;
  assert.deepEqual([s[a].url, s[a].alsoAt, needsPage(s[a]), needsPage(s[b])], ['https://acme.example/apply', ['https://www.linkedin.com/jobs/view/1'], false, false]);
});

test('J find pages takes the same title on the board of the company, once for a company', async () => {
  home();
  merge([board({ url: 'https://www.linkedin.com/jobs/view/1', company: 'Zeta', ats: null, board: null, sourceId: undefined }), board({ url: 'https://www.linkedin.com/jobs/view/2', company: 'Zeta', title: 'Designer', ats: null, board: null, sourceId: undefined })]);
  change((s) => { for (const j of Object.values(s.jobs)) Object.assign(j, { fit: 80, mark: 'fit', action: 'send' }); });
  const net = network([['https://api.ashbyhq.com/posting-api/job-board/zeta', { jobs: [{ id: 'aa', title: 'Backend  Engineer', location: 'Berlin' }] }]]);
  const r = await J('find', 'pages');
  assert.deepEqual([r.ok, r.found, r.remaining], [true, 1, 1], JSON.stringify(r));
  assert.ok(net.calls.length <= 9, String(net.calls.length));
  assert.equal(jobs().find((j) => j.title === 'Backend Engineer').url, 'https://jobs.ashbyhq.com/zeta/aa');
  const before = net.calls.length;
  await J('find', 'pages');
  assert.equal(net.calls.length, before);
});

test('a paid input with the name, email, phone or profile link of the person is refused before the call, and is not stored after it', async () => {
  home({ document: ['CHECKED BEFORE EACH SEND', 'Send: show you first', 'Most: no number', 'Paid: searches', 'Never:', 'Ask first:', 'END', '', 'I like small teams such as github.com/vercel. I want 120000 - 140000 a year.', 'My profile is linkedin.com/in/robinvale-dev', ''].join('\n') });
  fs.writeFileSync(path.join(dir(), 'resume.txt'), 'Resume\nRobin Vale | Backend Engineer\nrvale@example.org\n+1 (416) 555-0134\ngithub.com/robincodes\n');
  const stored = async (slice, raw = []) => { const r = await J('find', 'web', file(raw.length ? { raw } : { results: [{ url: 'https://jobs.ashbyhq.com/acme/1', title: 'Backend Engineer', snippet: 'Go services.' }] }), '--slice', slice); return r.ok ? 'stored' : r.say; };
  const OWN = { name: [{ q: 'jobs for robin  vale' }, { q: 'Vale, Robin' }, { q: 'Robin%20Vale' }, { q: 'robin+vale' }, { first_name: 'Robin', last_name: 'Vale' }], email: [{ q: 'RVale@example.org' }, { q: 'rvale%40example.org' }], phone: [{ q: 'call 416-555-0134' }], 'profile link': [{ url: 'https://github.com/robincodes' }, { q: 'robinvale-dev' }] };
  for (const [kind, inputs] of Object.entries(OWN)) for (const input of inputs) {
    const r = await J('paid', file(input));
    assert.deepEqual([r.ok, r.why], [false, 'own_data'], JSON.stringify(input));
    assert.match(r.say, new RegExp(`person's ${kind}`), JSON.stringify(input));
    assert.match(await stored(`paid, 40.00: ${JSON.stringify({ tool: 'a-search', input })}`), new RegExp(`person's ${kind}`));
  }
  assert.match(await stored('paid, 40.00: backend jobs', [{ query: 'backend rvale@example.org', results: [] }]), /person's email/);
  assert.deepEqual([(await J('searches')).history, (await J('status')).found.unread], [[], 0]);
  change((s) => { s.person = { facts: { full_name: 'Robin Quill' } }; });
  assert.equal((await J('paid', file({ q: 'jobs for Robin Quill' }))).why, 'own_data', 'a saved fact counts too');
  for (const input of [{ q: 'backend', min: 120000, max: 140000 }, { query: 'backend engineer Toronto', limit: 100, date_from: '2026-12-28T10:30:00Z' }, { q: 'jobs at Vercel' }, { words: ['robin nests', 'vale of tears'] }, { q: 'backend engineer 100% remote' }]) {
    assert.equal((await J('paid', file(input))).clear, true, JSON.stringify(input));
    assert.equal(await stored(`paid, 0.02: ${JSON.stringify(input)}`), 'stored');
  }
});

test('J searches gives the facts, with the words on paid work as the document has them', async () => {
  home({ document: ['CHECKED BEFORE EACH SEND AND PAYMENT', 'Send: show you first', 'Most: no number', 'Paid: at most 2 USD a day on searches', 'Never:', 'Ask first:', 'END', '', '## What fits me', 'Small teams.', ''].join('\n') });
  network([]);
  change((s) => { s.person = { role: 'engineer', roleWords: [], remote: true, freelance: 'off', places: [], fits: 'x' }; });
  const slice = `paid, 0.02: ${'the whole input '.repeat(25)}`;
  assert.ok((await J('searches')).tell);
  await J('find', 'web', file({ raw: [{ query: 'q', results: [{ url: 'https://careers.example/1', title: 'Engineer', company: 'Acme' }] }] }), '--slice', slice);
  const r = await J('searches');
  assert.equal(r.tell, undefined); // said once, before the first search
  assert.deepEqual([r.note, r.person.role, r.person.fits, r.paid], ['Small teams.', 'engineer', undefined, 'at most 2 USD a day on searches'], JSON.stringify(r));
  assert.ok(r.readFree.includes('greenhouse'));
  assert.ok(r.history[0].input.includes(slice.trim()), 'what a search cost and asked is on record');
  assert.deepEqual([r.history[0].id, r.history[0].kind, r.history[0].new, r.history[0].waiting, r.waiting.jobs], ['s1', 'web', 1, 1, 1]);
});

const webRow = (url, more = {}) => ({ title: 'Backend Engineer', employer: 'Acme', city: 'Austin', region: '', country: 'US', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: [{ url, publisher: '' }], description: 'An invented posting.', sourceUrl: url, ...more });

test('a job that closed and opened again at a new link is stored', async () => {
  home();
  network([]);
  const [a, b] = ['https://careers.example.com/jobs/1', 'https://careers.example.com/jobs/2'];
  await J('find', 'web', file({ postings: [webRow(a)] }), '--slice', 'x');
  assert.equal((await J('form', a, '--stop', 'closed', '--words', 'This job is no longer open', '--url', a)).ok, true);
  assert.equal((await J('find', 'web', file({ postings: [webRow(b)] }), '--slice', 'x')).new, 1);
  assert.equal((await J('find', 'web', file({ postings: [webRow(a)] }), '--slice', 'x')).new, 0); // the closed link itself stays one job
  change((s) => { s.jobs[b].left = { why: 'the posting closed', at: NOW }; });
  assert.equal((await J('find', 'web', file({ postings: [webRow('https://careers.example.com/jobs/3')] }), '--slice', 'x')).new, 1);
});

const lead = (n, more = {}) => board({ url: `https://www.linkedin.com/jobs/view/${n}`, company: 'Zeta', ats: null, board: null, sourceId: undefined, ...more });
const wanted = () => change((s) => { for (const j of Object.values(s.jobs)) Object.assign(j, { fit: 80, mark: 'fit', action: 'send' }); });
const ashby = (...list) => ['https://api.ashbyhq.com/posting-api/job-board/zeta', { jobs: list.map(([id, title, location]) => ({ id, title, location })) }];

test('the only opening of a title is not taken when it is in another city', async () => {
  home();
  merge([lead(1), lead(2, { title: 'Data Engineer' }), lead(3, { title: 'Designer', remote: true })]);
  wanted();
  network([ashby(['aa', 'Backend Engineer', 'São Paulo'], ['bb', 'Data Engineer', 'Berlin'], ['cc', 'Designer', 'Paris'])]);
  const r = await J('find', 'pages');
  assert.deepEqual(jobs().map((j) => [j.title, j.url.includes('ashbyhq')]), [['Backend Engineer', false], ['Data Engineer', true], ['Designer', true]], JSON.stringify(r));
});

test('one bad answer of a board does not end the lookup of a company', async () => {
  for (const status of [503, 429]) {
    home();
    merge([lead(1)]);
    wanted();
    network([['https://api.ashbyhq.com/posting-api/job-board/zeta', status]]);
    assert.equal((await J('find', 'pages')).found, 0);
    network([ashby(['aa', 'Backend Engineer', 'Berlin'])]);
    assert.equal((await J('find', 'pages')).found, 1, String(status));
  }
});

test('the first link that may be opened is the page, not a job site that stands before it', async () => {
  home();
  network([]);
  const [site, own] = ['https://www.linkedin.com/jobs/view/1', 'https://careers.example.com/jobs/77'];
  await J('find', 'web', file({ postings: [webRow(site, { applyLinks: [{ url: site, publisher: 'LinkedIn' }, { url: own, publisher: 'Acme careers' }] })] }), '--slice', 'x');
  assert.deepEqual(jobs().map((j) => [j.url, j.siteLinks.map((l) => l.url)]), [[own, [site]]]);
});

test('a C++ job does not get the form of a C# job', async () => {
  home();
  merge([lead(1, { title: 'C++ Developer' })]);
  wanted();
  network([ashby(['aa', 'C# Developer', 'Berlin'])]);
  assert.equal((await J('find', 'pages')).found, 0);
});
