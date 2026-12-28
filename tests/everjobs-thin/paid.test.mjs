// The paid command against a stand-in seller. No test can pay: HOME and PATH hold only the stand-in, and each test counts its paid calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { doc, home } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROUTER = path.resolve(HERE, '../../skills/everjobs-thin/scripts/lib/paid/router.mjs');
const ISO = fs.mkdtempSync(path.join(os.tmpdir(), 'paid-iso-'));
const BIN = path.join(ISO, 'bin');
const EMPTY = path.join(ISO, 'empty');
for (const d of [BIN, EMPTY, path.join(ISO, 'home')]) fs.mkdirSync(d);
fs.writeFileSync(path.join(BIN, 'eververb'), `#!${process.execPath}\nimport(${JSON.stringify(pathToFileURL(path.join(HERE, 'fixtures/paid-seller.mjs')).href)});\n`, { mode: 0o755 });
process.on('exit', () => fs.rmSync(ISO, { recursive: true, force: true }));
Object.assign(process.env, { HOME: path.join(ISO, 'home'), PATH: BIN, NODE_OPTIONS: `--import=${pathToFileURL(path.join(HERE, 'fixtures/paid-fault.mjs')).href}` });

const job = (n) => ({ job_title: `Backend Engineer ${n}`, employer_name: `Example Widgets ${n}`, job_apply_link: `https://jobs.example.invalid/${n}`, job_city: 'Toronto', job_description: 'Builds billing services.' });
const paidOk = (more = {}) => ({ status: 'fulfilled', cost: ['provider price 0.002 USD'], settlementTxHash: '0xabc', result: { data: { jobs: [job(1), job(2)] } }, ...more });
const SEARCH = (query = 'backend engineer') => [{ tool: 'openwebninja-jsearch', input: { query, country: 'ca' } }];

function setup({ paid = 'at most 1 USD a day', resume = '', ...scene } = {}) {
  const log = path.join(ISO, `log-${Math.random().toString(36).slice(2)}`);
  const file = `${log}.json`;
  const set = (more) => fs.writeFileSync(file, JSON.stringify({ log, router: ROUTER, run: paidOk(), ...scene, ...more }));
  set({});
  process.env.FAKE_SELLER = file;
  const h = home({ document: doc({ paid }) });
  if (resume) { fs.mkdirSync(h.dir, { recursive: true }); fs.writeFileSync(path.join(h.dir, 'resume.txt'), resume); }
  const state = () => JSON.parse(fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8'));
  return {
    ...h, set, state,
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0),
    spend: () => state().spend,
    search: (list = SEARCH()) => h.j('paid', 'searches', h.file(list)),
    pending: () => { try { return fs.readdirSync(path.join(h.dir, 'paid/pending')); } catch { return []; } },
  };
}

test('a paid search stores the jobs and settles the real cost', () => {
  const t = setup();
  const r = t.search();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([r.results[0].status, r.results[0].new, r.results[0].usd, r.left], ['ok', 2, 0.002, 0.998]);
  assert.equal(t.calls(), 1);
  const [s] = t.spend();
  assert.deepEqual([s.usd, s.outcome, s.settled, s.search], [0.002, 'ok', true, 's1']);
  const { jobs, search } = t.state();
  assert.equal(Object.values(jobs).filter((j) => j.foundBy === 's1').length, 2);
  assert.deepEqual([search.history[0].found, search.history[0].new], [2, 2]);
  assert.deepEqual(t.pending(), []);
});

test('free only, a purpose the line does not name, and a used-up amount pay nothing', () => {
  for (const [paid, why] of [['free only', 'free_only'], ['at most 1 USD a day on contacts', 'not_for_this'], ['at most 0 USD a day', 'amount']]) {
    const t = setup({ paid });
    assert.equal(t.search().why, why);
    assert.equal(t.calls(), 0);
  }
});

test('a price above what is left is refused, and stops the rest of the file', () => {
  const t = setup({ paid: 'at most 0.002 USD a day' });
  const r = t.search([...SEARCH(), ...SEARCH('platform engineer')]);
  assert.deepEqual([r.ok, r.why, r.results[1].status], [false, 'amount', 'not_run']);
  assert.equal(t.calls(), 0);
});

// The text of a tool that is paid by the posting, as the wallet gives it.
const BY_ROW = 'Price: $0.075 per call at the listed input; the price varies with the input (up to $8.25)';
const EXAMPLE = '\nExample input: {"time_frame":"7d","title":"software engineer","limit":10}';
test('the price is reserved for the input that is asked, by the text of the tool', () => {
  for (const [price, input, usd] of [
    ['Price: $0.02 per call', { query: 'x' }, 0.02],
    [BY_ROW + EXAMPLE, { title: 'engineer', limit: 100 }, 0.75],
    [BY_ROW + EXAMPLE, { title: 'engineer', limit: '4' }, 0.03],
    [BY_ROW + EXAMPLE, { title: 'engineer' }, 8.25],
    [BY_ROW, { title: 'engineer', limit: 1 }, 8.25],
    [BY_ROW + EXAMPLE, { title: 'engineer', limit: 0.1 }, 8.25],
    [BY_ROW + EXAMPLE.replace('limit', 'maxAgeDays'), { title: 'engineer', maxAgeDays: 1 }, 8.25],
    [`Others ask Price: $0.0001 per call.\n${BY_ROW}${EXAMPLE}`, { title: 'engineer', limit: 100 }, 0.75],
    ['Price: $0.02 per call plus $0.002 per result', { query: 'x' }, null],
    ['Price: $0.001 per posting', { query: 'x' }, null],
    ['Price: $abc per call', { query: 'x' }, null],
  ]) {
    const t = setup({ paid: 'at most 10 USD a day', price, run: 'exit' });
    const r = t.search([{ tool: 'some-tool', input }]);
    assert.deepEqual([t.calls(), t.spend().map((s) => s.usd)], usd === null ? [0, []] : [1, [usd]], `${price} ${JSON.stringify(input)}`);
    if (usd === null) assert.equal(r.results[0].status, 'not_run');
    const small = setup({ paid: 'at most 0.01 USD a day', price });
    small.search([{ tool: 'some-tool', input }]);
    assert.equal(small.calls(), 0, 'above what is left');
  }
});

test('two calls at once never pass the amount together', async () => {
  const t = setup({ paid: 'at most 0.003 USD a day', delay: 500 });
  const [a, b] = await t.together(['paid', 'searches', t.file(SEARCH())], ['paid', 'searches', t.file(SEARCH('platform engineer'))]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  assert.equal(t.calls(), 1);
});

test('the same search at once, and again on the same day, is sent once', async () => {
  const t = setup({ delay: 500 });
  const both = await t.together(['paid', 'searches', t.file(SEARCH())], ['paid', 'searches', t.file(SEARCH())]);
  assert.deepEqual(both.map((r) => r.results[0].status).sort(), ['not_run', 'ok']);
  assert.equal(t.search().results[0].why, 'again');
  assert.equal(t.calls(), 1);
});

test('needs approval stops the file, costs nothing and is said', () => {
  const t = setup({ run: { status: 'needs_approval', reason: 'over your daily limit', nextStep: 'ask' } });
  const r = t.search([...SEARCH(), ...SEARCH('platform engineer')]);
  assert.deepEqual([r.ok, r.why, r.results[1].status], [false, 'needs_approval', 'not_run']);
  assert.match(r.say, /approval.*over your daily limit/);
  assert.equal(t.spend()[0].usd, 0);
  assert.equal(t.calls(), 1);
});

test('an answer that proves no payment settles at 0, one that does not tell keeps the price', () => {
  for (const [run, usd, status] of [
    [{ status: 'failed', reason: 'rejected before any payment', cost: ['provider price 0 USD'] }, 0, 'not_run'],
    [{ status: 'failed', reason: 'upstream answered http 502', cost: ['provider price 0.003 USD'] }, 0.003, 'held'],
    [{ status: 'failed', reason: 'http 429 too many requests' }, 0, 'not_run'],
    [{ status: 'failed', reason: 'http 429', settlement: 'unknown' }, 0.003, 'held'],
  ]) {
    const t = setup({ run });
    assert.equal(t.search().results[0].status, status, JSON.stringify(run));
    assert.equal(t.spend()[0].usd, usd, JSON.stringify(run));
    assert.equal(t.calls(), 1);
    t.search();
    assert.equal(t.calls(), usd ? 1 : 2, 'only a call that was proven unpaid is sent again');
  }
});

test('no answer: the wallet command ends or stays silent', () => {
  for (const more of [{ run: 'exit' }, { run: 'silent', fault: 'short_waits' }]) {
    const t = setup(more);
    assert.equal(t.search().results[0].status, 'held');
    assert.deepEqual([t.spend()[0].usd, t.spend()[0].outcome], [0.003, 'unknown']);
    assert.equal(t.search().results[0].why, 'again');
    assert.equal(t.calls(), 1);
  }
});

test('a crash before the answer keeps the record, and the call is not sent again', () => {
  const t = setup({ run: 'kill-caller' });
  const r = spawnSync(process.execPath, [path.resolve(HERE, '../../skills/everjobs-thin/scripts/j.mjs'), 'paid', 'searches', t.file(SEARCH())], { env: { ...process.env, TENJIN_SKILLS_DIR: path.dirname(t.dir), CLAUDE_PROJECT_DIR: t.root }, encoding: 'utf8' });
  assert.equal(r.signal, 'SIGKILL');
  assert.deepEqual([t.spend()[0].usd, t.spend()[0].outcome], [0.003, 'pending']);
  t.set({});
  assert.equal(t.search().results[0].why, 'again');
  assert.equal(t.calls(), 1);
});

test('a crash after the answer was kept: the next run stores it and pays nothing', () => {
  const t = setup({ fault: 'crash_after_keep' });
  const r = spawnSync(process.execPath, [path.resolve(HERE, '../../skills/everjobs-thin/scripts/j.mjs'), 'paid', 'searches', t.file(SEARCH())], { env: { ...process.env, TENJIN_SKILLS_DIR: path.dirname(t.dir), CLAUDE_PROJECT_DIR: t.root }, encoding: 'utf8' });
  assert.equal(r.status, 9, r.stdout + r.stderr);
  assert.equal(t.pending().length, 1);
  t.set({ fault: null });
  const next = t.search();
  assert.deepEqual([next.recovered[0].status, next.recovered[0].new, next.results[0].why], ['ok', 2, 'again']);
  assert.deepEqual([t.spend()[0].usd, t.spend()[0].outcome, t.pending().length], [0.002, 'ok', 0]);
  assert.equal(Object.keys(t.state().jobs).length, 2);
  assert.equal(t.calls(), 1);
});

test('a call that still runs is asked for free until it settles', () => {
  const t = setup({ run: { status: 'running', job: 'job-1' }, job: { ...paidOk(), result: JSON.stringify(paidOk().result) } });
  assert.equal(t.search().results[0].new, 2);
  assert.equal(t.calls(), 1);
});

test('the person is named in no query', () => {
  const t = setup({ resume: 'Robin Vale\nrobin.vale@example.org\n+1 416 555 0134\nWake set on 2026-12-28 10:00.\n' });
  for (const input of [{ first_name: 'Robin', last_name: 'Vale' }, { q: 'Vale, Robin' }, { q: 'robin-vale' }, { q: 'Robin%20Vale' }, { q: 'jobs for robin  vale' }]) assert.equal(t.search([{ tool: 'any-tool', input }]).why, 'bad_file', JSON.stringify(input));
  for (const query of ['jobs for Robin Vale', 'robin.vale@example.org', 'call 416-555-0134']) assert.equal(t.search(SEARCH(query)).why, 'bad_file', query);
  assert.equal(t.calls(), 0);
  assert.equal(t.search([{ tool: 'any-tool', input: { title: 'engineer', date_created_lt: '2026-12-28T10:30:00Z', limit: 100, words: ['robin nests', 'vale of tears'] } }]).ok, true, 'a time is no phone number, and two words of a name far apart are no name');
});

test('a search of sites that we read for nothing pays nothing', () => {
  const t = setup();
  assert.equal(t.search([{ tool: 'exa-search', input: { query: 'backend engineer', includeDomains: ['jobs.lever.co', 'jobs.ashbyhq.com'] } }]).results[0].why, 'free_read');
  assert.equal(t.search([{ tool: 'exa-search', input: { query: 'site:weworkremotely.com backend' } }]).results[0].why, 'free_read');
  assert.equal(t.calls(), 0);
});

test('a posting is read once, and never one whose text came from the employer', () => {
  const t = setup({ run: { status: 'fulfilled', cost: ['provider price 0.001 USD'], result: { results: [{ url: 'https://jobs.example.invalid/9', text: 'The whole posting of a billing engineer.' }, { url: 'https://jobs.example.invalid/9/other', text: 'The text of another posting, and it is a longer one than the first.' }] } }, });
  const read = (key, url = key) => t.j('paid', 'searches', t.file([{ tool: 'exa-contents', input: { urls: [url].flat() } }]), '--read', key);
  t.must('add', t.file([{ company: 'Example Widgets', title: 'Backend Engineer', url: 'https://jobs.example.invalid/9', desc: 'A snippet', snippet: true }, { company: 'Example Gears', title: 'Engineer', url: 'https://jobs.lever.co/examplegears/1', desc: 'The text of the board', board: 'lever:examplegears', sourceId: '1' }]));
  const no = read('https://jobs.lever.co/examplegears/1');
  assert.deepEqual([no.ok, no.why, t.calls()], [false, 'employer_text', 0]);
  assert.equal(read('https://jobs.example.invalid/9', 'https://other.example.invalid/1').why, 'bad_file', 'the text of another page is not stored for this job');
  assert.equal(read('https://jobs.example.invalid/9', 'https://jobs.example.invalid/92').why, 'bad_file');
  assert.equal(read('https://jobs.example.invalid/9', ['https://jobs.example.invalid/9', 'jobs.example.invalid/8']).why, 'bad_file');
  const r = read('https://jobs.example.invalid/9');
  assert.deepEqual([r.ok, r.spent, r.text], [true, true, 'The whole posting of a billing engineer.'], JSON.stringify(r));
  assert.equal(t.show('https://jobs.example.invalid/9').desc, 'The whole posting of a billing engineer.');
  assert.equal(read('https://jobs.example.invalid/9').why, 'employer_text'); // the whole text is stored now
  assert.equal(t.calls(), 1);
  assert.ok(!fs.existsSync(path.join(t.dir, 'paid')) || !fs.readdirSync(path.join(t.dir, 'paid'), { recursive: true }).some((f) => f.endsWith('.json')), 'an answer that may not be saved is not on disk');
});

test('a search for a page prints links and stores none', () => {
  const t = setup({ run: { status: 'fulfilled', cost: ['provider price 0.004 USD'], result: { results: [{ url: 'https://example.invalid/careers/9', title: 'Backend Engineer' }, { url: 'https://www.linkedin.com/jobs/view/1', title: 'x' }] } } });
  t.must('add', t.file([{ company: 'Example Widgets', title: 'Backend Engineer', url: 'https://www.linkedin.com/jobs/view/9', desc: 'A snippet' }]));
  const r = t.j('paid', 'searches', t.file([{ tool: 'web-tool', input: { query: 'Backend Engineer Example Widgets' } }]), '--page', 'https://www.linkedin.com/jobs/view/9');
  assert.deepEqual(r.links, [{ title: 'Backend Engineer', url: 'https://example.invalid/careers/9' }], JSON.stringify(r));
  assert.equal(t.calls(), 1);
});

test('contacts: the answer goes to a file', () => {
  const t = setup({ run: { status: 'fulfilled', cost: ['provider price 0.01 USD'], result: { people: [{ name: 'Sam Example' }] } }, price: 'Price: $0.01 per call' });
  const r = t.j('paid', 'contacts', t.file([{ tool: 'people-tool', input: { query: 'engineering manager Example Widgets' } }]));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(JSON.parse(fs.readFileSync(r.results[0].file, 'utf8')).people[0].name, 'Sam Example');
  assert.equal(t.calls(), 1);
});

test('without the wallet command nothing is reserved', () => {
  process.env.PATH = EMPTY;
  const t = setup();
  process.env.PATH = BIN;
  assert.equal(t.search().why, 'no_tool');
  assert.deepEqual(t.spend(), []);
  assert.equal(t.calls(), 0);
});

test('the gate alone still takes and settles an amount', () => {
  const t = setup({ paid: 'at most 1 USD a day' });
  const a = t.must('paid', 'contacts', '0.4');
  assert.equal(a.left, 0.6);
  assert.equal(t.must('paid', '0.1', '--settle', a.id).usd, 0.1);
  assert.equal(t.j('paid', 'contacts', '0.95').why, 'amount');
  assert.equal(t.j('paid', 'contacts', 'unknown').why, 'usage');
  assert.equal(t.calls(), 0);
});

test('P1 the same input in another order is not bought twice', () => {
  const t = setup({ run: { status: 'fulfilled', cost: ['provider price 0.01 USD'], result: { people: [] } }, price: 'Price: $0.01 per call' });
  for (const input of [{ query: 'engineering manager Example Widgets', limit: 5 }, { limit: 5, query: 'engineering manager Example Widgets' }]) t.j('paid', 'contacts', t.file([{ tool: 'people-tool', input }]));
  assert.equal(t.calls(), 1);
});

test('P3 a job that was left out is not read for money', () => {
  const t = setup();
  t.add('a', { snippet: true });
  t.must('leave', 'a', '--why', 'not now');
  assert.equal(t.j('paid', 'searches', t.file([{ tool: 'web-tool', input: {} }]), '--read', 'a').why, 'left_out');
  assert.equal(t.calls(), 0);
});

test('P4 the first line of the resume is the name only when an email shows one of its words', () => {
  const search = (first, query) => {
    const t = setup({ resume: `${first}\nBackend engineer.\nrvale@example.org\n` });
    return t.search([{ tool: 'openwebninja-jsearch', input: { query } }]);
  };
  assert.equal(search('Rosa Vale', 'Rosa Vale backend').why, 'bad_file');
  assert.equal(search('Rosá Välé', 'Rosá Välé backend').why, 'bad_file');
  assert.equal(search('Senior Backend Engineer', 'senior backend engineer').ok, true);
});

test('V3 the name is found further down, or before a title on the same line', () => {
  for (const top of ['Resume\n\nRosa Vale | Backend Engineer', 'Senior Engineer, Rosa Vale', 'Rosa Vale - Toronto']) {
    const t = setup({ resume: `${top}\nrvale@example.org\n` });
    assert.equal(t.search([{ tool: 'openwebninja-jsearch', input: { query: 'Rosa Vale backend' } }]).why, 'bad_file', top);
  }
});

test('a tool is looked up for nothing, also with "free only", and the profile of a new person is read once before the link is saved', () => {
  const t = setup({ paid: 'free only', run: { status: 'fulfilled', cost: ['provider price 0.01 USD'], result: { headline: 'Backend engineer' } }, price: 'Price: $0.01 per call' });
  assert.deepEqual(t.must('paid', 'tools', 'read a public profile').tools, [{ id: 'profile-tool', does: 'A public profile by its link', price: '1\u00a2' }]);
  const { text } = t.must('paid', 'tools', '--id', 'profile-tool');
  assert.match(text, /Price: \$0.01/);
  assert.doesNotMatch(text, /call request/, 'no way to pay around the gate is shown');
  assert.equal(t.calls(), 0);
  const link = 'https://www.linkedin.com/in/robin-vale-example';
  const read = () => t.j('paid', 'contacts', t.file([{ tool: 'profile-tool', input: { url: link } }]));
  assert.equal(read().why, 'free_only');
  t.write(doc({ paid: 'at most 0.05 USD a month on contacts' }));
  const got = read();
  assert.deepEqual(JSON.parse(fs.readFileSync(got.results[0].file, 'utf8')), { headline: 'Backend engineer' });
  assert.equal(read().results[0].why, 'again');
  t.write(doc({ paid: 'at most 0.05 USD a month on contacts', text: `My profile: ${link}` }));
  assert.equal(read().why, 'bad_file', 'once it is saved, no paid call names it');
  assert.equal(t.calls(), 1);
});

// One posting as a source of company career sites gives it.
const own = (n) => ({ title: `Data Engineer ${n}`, organization: `Example Mills ${n}`, url: `https://careers.example.invalid/${n}`, date_posted: '2026-12-20T00:00:00', locations_derived: ['Lyon, France'], ai_work_arrangement: 'Remote OK', ai_salary_min_value: 60000, ai_salary_currency: 'EUR', ai_salary_unit_text: 'YEAR', employment_type: ['FULL_TIME'], description_text: `Pipelines ${n}.` });
test('what a tool returns is stored by its fields, and what code cannot read goes back to the helper', () => {
  const answer = (result) => { const t = setup({ run: paidOk({ result }) }); const r = t.search([{ tool: 'any-tool', input: { title: 'data engineer' } }]); return { t, r: r.results[0] }; };
  const { t, r } = answer([own(1), own(2), { heading: 'x'.repeat(3000) }]);
  assert.deepEqual([r.found, r.new, r.unread, fs.existsSync(r.file)], [2, 2, 1, true], JSON.stringify(r));
  const [j] = Object.values(t.state().jobs);
  assert.deepEqual([j.company, j.city, j.remote, t.show(j.key).desc, j.salary, j.posted.slice(0, 10)], ['Example Mills 1', 'Lyon', true, 'Pipelines 1.', '60000- EUR/year', '2026-12-20']);
  // a count is kept for the next search
  const count = answer({ count: 57 });
  assert.deepEqual([count.r.status, count.r.result], ['ok', { count: 57 }]);
  assert.deepEqual(count.t.must('searches').history[0].answer, { count: 57 });
  // posts and links go to the review, projects keep their own link
  const post = answer({ output: { data: { posts: [{ url: 'https://www.linkedin.com/posts/example_1', text: 'We are hiring a data engineer.' }], nextCursor: null } } });
  assert.equal(post.r.posts, 1, JSON.stringify(post.r));
  const project = answer({ items: [{ title: 'Build a pipeline', url: 'https://www.upwork.com/jobs/1', budget: 500, description: 'A small job.' }] });
  assert.equal(Object.values(project.t.state().jobs)[0].marketplace, 'Upwork');
  // a tool of another kind stores no job
  const people = answer({ leads: [{ firstname: 'Sam', currentJobTitle: 'CTO', currentCompanyName: 'Example Widgets', profileUrl: 'https://www.linkedin.com/in/sam-example' }] });
  assert.deepEqual([people.r.new, people.r.unread, people.r.result.leads.length], [0, 1, 1]);
  for (const row of [{ name: 'Sam', title: 'CTO', company: 'Example Widgets', url: 'https://example.invalid/sam' }, { title: 'Example Widgets hires', company: 'Example Widgets', url: 'https://example.invalid/news' }]) assert.equal(answer([row]).r.new, 0, JSON.stringify(row));
  assert.equal(answer([]).r.status, 'empty');
  // nothing that was bought is lost without a word
  assert.equal(answer({ featured: [own(1)], jobs: [own(2), own(3)] }).r.new, 3);
  assert.deepEqual(answer({ count: 57, filters: [] }).r.result, { count: 57, filters: [] });
  assert.equal(answer([{ ...own(1), date_posted: 1.7e18 }]).r.new, 1);
});
