import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { FIX, JOBS, tmpHome } from './helpers/env.mjs';
import { world } from './helpers/daily-files.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const jobsCli = await import('../../skills/everjobs-start/scripts/jobs.mjs');
const { runFileSweep, rowRule, fileSystems } = await import('../../skills/everjobs-start/scripts/lib/filejobs.mjs');
const { jobMatches, parseWords, wordsKey } = await import('../../skills/everjobs-start/scripts/lib/boardsearch.mjs');
const { NO_ZSTD, compressors, hasZstd, openJobFile } = await import('../../skills/everjobs-start/scripts/lib/jobindex.mjs');
const { mergeJobs, maybeSame } = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
const { jobLine } = await import('../../skills/everjobs-start/scripts/lib/joblines.mjs');
const { heardPhrase } = await import('../../skills/everjobs-start/scripts/lib/sheet.mjs');
const { searchFacts } = await import('../../skills/everjobs-start/scripts/lib/searchstate.mjs');
const { parquetMetadataAsync, parquetReadObjects } = await import('../../skills/everjobs-start/scripts/lib/vendor/hyparquet/index.js');

const IDX = path.join(FIX, 'boards-index');
const NOW = Date.parse('2026-12-01T10:00:00Z');
const HOUR = 3600000;
const empty = { rules: [], lessons: [] };
const reset = () => { fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true }); };
const BOX = { title: ['product manager'], place: ['austin'], remote: true, country: ['US'] };

// One sweep into a state object, as the CLI does it.
// `zstd: true`: the fixtures have no compression, so the sweep's own logic is tested on every Node.
const sweep = (fetch, state, { words = BOX, now = NOW, ...o } = {}) => runFileSweep({ words, state, profile: {}, overlay: empty, fetch, now, zstd: true, ...o });
// The command as a session runs it reads ZSTD files, which Node 20 cannot.
const needsZstd = { skip: !hasZstd() };
const byCompany = (state) => Object.fromEntries(Object.values(state.jobs).map((j) => [j.company, j]));

test('the systems of the list are read, but not the job boards', async () => {
  reset();
  assert.deepEqual(fileSystems(['greenhouse', 'builtin', 'eures', 'workday', 'a_new_system']), ['a_new_system', 'greenhouse', 'workday']);
  const fetch = world();
  const r = await sweep(fetch, { jobs: {} });
  assert.deepEqual(fetch.hosts(), ['greenhouse', 'personio', 'workday']);
  assert.equal(r.systems, 3);
});

test('of a system with a live reader the file gives only the rows that name no board', async () => {
  const dir = fs.mkdtempSync(path.join(home, 'live-'));
  fs.copyFileSync(path.join(IDX, 'cities.uncompressed.parquet'), path.join(dir, 'recruitee.uncompressed.parquet'));
  const run = async (list, state = { jobs: {} }) => {
    reset();
    const files = world({ dir, versions: { recruitee: 'r1' } });
    const fetch = async (url, opts) => (list && String(url).endsWith('/recruitee.csv') ? { ok: true, status: 200, headers: { get: () => null }, text: async () => list } : files(url, opts));
    return (await sweep(fetch, state, { words: { title: ['product manager'], place: ['austin', 'boston', 'denver'], country: ['US'] } })).added;
  };
  assert.ok((await run(null)) > 0, 'no list names the employer: no board read gives these rows');
  assert.equal(await run('name,slug,url\nAcme Health,acme,https://acme.recruitee.com\n'), 0, 'the lists name its board');
  assert.equal(await run(null, { jobs: {}, search: { boards: [{ name: 'Acme Health', ats: 'recruitee', token: 'acme' }] } }), 0, 'the state has its board');
});

test('a posting that a board read stored under another link is not taken from the file again', async () => {
  const run = async (stored) => {
    reset();
    const state = { jobs: {} };
    mergeJobs(state, stored, new Date(NOW - HOUR).toISOString());
    return (await sweep(world(), state, { words: { title: ['senior product designer'], place: ['berlin'] } })).added;
  };
  assert.equal(await run([]), 1, "a row on the employer's own domain names no board");
  assert.equal(await run([{ url: 'https://job-boards.greenhouse.io/zeta/jobs/202', title: 'Senior Product Designer', company: 'Zeta', desc: 'x', ats: 'greenhouse', board: 'greenhouse:zeta', sourceId: '202' }]), 0);
});

test('the place rule of a file row, part by part', () => {
  const row = (location, country, remote = false) => ({ title: 'Product Manager', location, country, remote, posted: '2026-11-20T00:00:00Z' });
  const rule = rowRule(parseWords(BOX));
  assert.equal(rule(row('Austin, TX', 'US')), true, 'a place word');
  assert.equal(rule(row('Anywhere', 'US', true)), true, 'remote in a listed country');
  assert.equal(rule(row('Remote - US', 'US', null)), true, 'the place text says remote');
  assert.equal(rule(row('Anywhere', 'DE', true)), false, 'remote in another country');
  for (const bare of ['United States', 'US', '']) assert.equal(rule(row(bare, 'US')), true, `only the country: "${bare}"`);
  assert.equal(rule(row('Boston, MA', 'US')), false, 'another city with the code US');
  assert.equal(rule(row('Remote', '', true)), true, 'remote with no country');
  assert.equal(rowRule(parseWords({ ...BOX, remote: false }))(row('Remote', '', true)), false, 'remote is not asked for');
  assert.equal(rule(row('Austin (remote)', '', true)), true, 'a place word, with no country');
  assert.equal(rule({ ...row('Austin', 'US'), title: 'Engineer' }), false);
  // a country with no city and no remote: every row in the country
  const all = rowRule(parseWords({ title: ['product'], country: ['US'] }));
  assert.equal(all(row('Boston, MA', 'US')), true);
  assert.equal(all(row('Berlin', 'DE')), false);
  // without a country the place words read the place text and the code
  const old = rowRule(parseWords({ title: ['product'], place: ['de'], remote: true }));
  assert.equal(old(row('Berlin', 'DE')), true);
  assert.equal(old(row('Remote', 'FR', true)), true);
  assert.equal(old(row('Remote', '', true)), true);
});

test('place words that name a listed country take every row filed under it', () => {
  const rule = (place, country) => (location, code) => rowRule(parseWords({ title: ['product'], place, remote: true, country }))({ title: 'Product Manager', location, country: code, remote: null, posted: null });
  const ca = rule(['toronto', 'canada'], ['CA']);
  for (const text of ['Montreal, QC, CA', 'Waterloo, ON, CA', 'Halifax']) assert.equal(ca(text, 'CA'), true, text);
  assert.equal(ca('San Francisco, CA', 'US'), false, 'CA is California here');
  assert.equal(rule(['toronto'], ['CA'])('Montreal, QC, CA', 'CA'), false, 'a city alone does not name the country');
  assert.equal(rule(['london', 'united kingdom'], ['GB'])('Manchester, England, GB', 'GB'), true);
  assert.equal(rule(['austin', 'canada'], ['CA', 'US'])('Boston, MA', 'US'), false, 'only the country that is named');
});

test('a remote row with another country code is taken when its place text names the listed country', async () => {
  reset();
  const state = { jobs: {} };
  const r = await sweep(world({ versions: { abroad: 'a1' } }), state, { words: { title: ['product manager'], place: ['toronto'], remote: true, country: ['CA'] } });
  assert.deepEqual([r.rows, r.added, Object.values(state.jobs).map((j) => j.company)], [1, 1, ['Lambda']]);
  const rule = (box, location, country = 'US') => rowRule(parseWords({ title: ['product'], ...box }))({ title: 'Product Manager', location, country, remote: true, posted: null });
  const ca = { place: ['toronto'], remote: true, country: ['CA'] };
  assert.equal(rule({ ...ca, remote: false }, 'Remote - US or Canada'), false, 'remote is not allowed');
  assert.equal(rule(ca, 'Remote, CA'), false, 'the code is not looked for: it is also a US state');
  const us = { place: ['austin'], remote: true, country: ['US'] };
  assert.equal(rule(us, 'Remote - Canada or US', 'CA'), true, 'the short name');
  assert.equal(rule(us, 'Remote, join us', 'CA'), false);
  assert.equal(rule(ca, 'Remote - Canada', ''), true, 'no code');
  const marked = (remote) => rowRule(parseWords({ title: ['product'], ...ca }))({ title: 'Product Manager', location: 'Remote - Canada', country: 'US', remote, posted: null });
  assert.deepEqual([marked(null), marked(false)], [true, false], 'the file says it is not remote');
});

test('words: country codes are checked, and a box without them keeps its key', () => {
  assert.deepEqual(parseWords({ title: ['a'], country: ['us'] }).country, ['US']);
  assert.throws(() => parseWords({ title: ['a'], country: ['usa'] }), /two-letter/);
  assert.equal(wordsKey(parseWords({ title: ['a'] })), wordsKey({ title: ['a'], place: [], text: [], remote: false }));
});

test('a live board: country adds a place text that is only a listed country', () => {
  const w = parseWords({ title: ['product'], place: ['united states'], country: ['US'] });
  const job = (rawLocation, remote = false) => ({ title: 'Product Manager', rawLocation, remote });
  for (const text of ['US', 'Remote, US', 'Remote - United States', 'US | Remote (US)']) assert.equal(jobMatches(job(text, /remote/i.test(text)), w), true, text);
  for (const text of ['New York, US', 'Remote, DE', 'US | Boston', 'Remote']) assert.equal(jobMatches(job(text, /remote/i.test(text)), w), false, text);
  assert.equal(jobMatches(job('Remote, US', true), parseWords({ title: ['product'], place: ['united states'] })), false, 'as before without country');
});

test('the sweep stores the selected postings, marked as not confirmed open', async () => {
  reset();
  const state = { jobs: {} };
  mergeJobs(state, [{ url: 'https://boards.greenhouse.io/zeta/jobs/1', title: 'Product Manager', company: 'Zeta', city: 'Austin', region: '', place: 'Austin|', desc: 'x', ats: 'greenhouse', board: 'greenhouse:zeta', sourceId: '1' }], new Date(NOW).toISOString());
  const r = await sweep(world(), state);
  const jobs = byCompany(state);
  assert.deepEqual(Object.keys(jobs).sort(), ['Alpha', 'Beta', 'Delta', 'Eps', 'Eta', 'Zeta']);
  // the file's Zeta has its own link: it is a second job beside the board's, and the review list names the board's
  assert.equal(maybeSame(state, jobs.Zeta).maybeSame[0].company, 'Zeta');
  assert.deepEqual({ rows: r.rows, added: r.added, alreadyStored: r.alreadyStored, doubles: r.doubles }, { rows: 8, added: 7, alreadyStored: 0, doubles: 0 });
  // Alpha's two rows are in two places, so they are two jobs
  const a = state.jobs['https://alpha.wd1.myworkdayjobs.com/careers/job/1'];
  assert.deepEqual([a.rawLocation, a.alsoAt, state.jobs['https://alpha.jobs.personio.com/job/7'].rawLocation], ['Austin, TX', [], 'Remote - US']);
  assert.deepEqual([a.via, a.openConfirmed, a.sourceId, a.employerPosting, a.warnings, a.salary], ['files', false, undefined, null, ['not confirmed open'], '$150,000 - $180,000']);
  assert.match(a.desc, /Alpha in Austin\./);
  assert.ok(jobs.Delta.warnings.includes('short posting text') && jobs.Delta.warnings.includes('listed over 60 days'));
  assert.equal(heardPhrase(a), 'Company careers page', 'not a job board');
});

test('a posting text with no pay takes the pay of the salary columns as the file holds it', async () => {
  reset();
  const state = { jobs: {} };
  await sweep(world({ versions: { paycom: 'c1' } }), state);
  const jobs = byCompany(state);
  assert.deepEqual(Object.fromEntries(Object.entries(jobs).map(([company, j]) => [company, j.salary])), {
    Range: '20-22.5 USD/HOUR',
    NoPeriod: '60000-70000 USD (period not given)',
    OneEnd: 'max 90000/YEAR',
    Text: '$150,000 - $180,000',
    Summary: '$28-$30/hr DOE',
    SummaryPeriod: '$100,000 and up (USD/YEAR)',
    Nothing: null,
  });
  // the line the person reads keeps the missing period too
  assert.match(jobLine(jobs.NoPeriod), /\$60K–\$70K \(period not given\)/);
  assert.doesNotMatch(jobLine(jobs.Text), /period/);
});

test('one posting under two employer spellings is stored once; two titles on one page are both kept', async () => {
  reset();
  const state = { jobs: {} };
  const r = await sweep(world({ versions: { sharedlink: 's1' } }), state);
  assert.deepEqual([r.rows, r.added, r.doubles], [4, 3, 1]);
  assert.deepEqual(Object.values(state.jobs).map((j) => `${j.company}: ${j.title}`).sort(), ['Iota UK: Product Manager', 'Kappa: Product Manager', 'Kappa: Product Manager, Ads']);
});

test('a posting stored under another spelling of the employer is stored too, and the review list names the first one', async () => {
  const sample = { jobs: {} };
  reset();
  await sweep(world(), sample);
  const alpha = sample.jobs['https://alpha.wd1.myworkdayjobs.com/careers/job/1'];
  const after = async (more) => {
    reset();
    const state = { jobs: {} };
    mergeJobs(state, [{ ...alpha, url: 'https://alpha.eightfold.example/job/9', applyLinks: [], company: 'Alpha Corporation', ...more }], new Date(NOW - HOUR).toISOString());
    await sweep(world(), state);
    const second = Object.values(state.jobs).find((j) => j.company === 'Alpha' && !j.url.includes('personio'));
    return second && (maybeSame(state, second).maybeSame || []).map((m) => m.company);
  };
  // another spelling, another order of the place words, and another first word with the same opening text
  for (const more of [{}, { rawLocation: 'TX, Austin' }, { company: 'Omega Alpha' }]) assert.ok((await after(more)).includes(more.company || 'Alpha Corporation'), JSON.stringify(more));
});

test('text words read the whole text, and no text is read for a posting that the state has', async () => {
  reset();
  const state = { jobs: {} };
  const r = await sweep(world(), state, { words: { ...BOX, text: ['payments'] } });
  assert.equal(r.textNotMatched, 2); // Delta (short) and Eta (logistics)
  assert.deepEqual(Object.keys(byCompany(state)).sort(), ['Alpha', 'Beta', 'Eps', 'Zeta']);
  // the same jobs stored, another box: the link and company of its rows are read, and no text
  const buf = fs.readFileSync(path.join(IDX, 'workday.uncompressed.parquet'));
  const meta = await parquetMetadataAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const textRanges = meta.row_groups.map((g) => g.columns.find((c) => c.meta_data.path_in_schema[0] === 'description').meta_data)
    .map((m) => { const from = Number(m.dictionary_page_offset || m.data_page_offset); return [from, from + Number(m.total_compressed_size)]; });
  const touchesText = (c) => { const m = c.url.includes('/workday/') && /^bytes=(\d+)-/.exec(c.range || ''); return Boolean(m) && textRanges.some(([from, to]) => Number(m[1]) >= from && Number(m[1]) < to); };
  const first = world();
  reset();
  await sweep(first, { jobs: {} });
  assert.ok(first.calls.some(touchesText), 'a new posting has its text read');
  const again = world();
  const second = await sweep(again, state, { words: { ...BOX, title: ['manager'] }, now: NOW + HOUR });
  assert.equal(second.added, 2); // Delta and Eta, which the text words left out before
  reset();
  await sweep(world(), state, { now: NOW });
  const known = world();
  const third = await sweep(known, state, { words: { ...BOX, title: ['manager'] }, now: NOW + HOUR });
  assert.equal(third.added, 0);
  assert.ok(known.calls.length > 0, 'the links of the new box are read');
  assert.ok(!known.calls.some(touchesText), 'and no text');
});

test('a second sweep of the day asks for nothing, and a file is fetched again only when it changed', async () => {
  reset();
  const state = { jobs: {} };
  await sweep(world(), state);
  const second = world();
  const r = await sweep(second, state, { now: NOW + HOUR });
  assert.deepEqual([second.calls.length, r.added, r.megabytes, r.rows], [0, 0, 0, 8]);
  const nextDay = world();
  await sweep(nextDay, state, { now: NOW + 25 * HOUR });
  assert.deepEqual(nextDay.hosts(), [], 'only the list of systems is asked for');
  assert.equal(nextDay.calls.length, 1);
  const changed = world({ versions: { workday: 'w2', personio: 'p1' } });
  await sweep(changed, state, { now: NOW + 50 * HOUR });
  assert.deepEqual(changed.hosts(), ['workday']);
});

test('a file that fails keeps the old copy and says so, and one with no copy does not stop the sweep', async () => {
  reset();
  const state = { jobs: {} };
  const first = await sweep(world({ broken: ['workday'], stale: { personio: '2026-11-01' } }), state);
  assert.deepEqual(Object.keys(byCompany(state)).sort(), ['Alpha', 'Eta', 'Zeta']);
  assert.ok(first.notes.some((n) => /workday \(http 503\), not searched/.test(n)), first.notes.join());
  assert.ok(first.notes.some((n) => /personio is from 2026-11-01/.test(n)));
  await sweep(world(), state, { now: NOW + HOUR });
  const later = await sweep(world({ versions: { workday: 'w2', personio: 'p1' }, broken: ['workday'] }), { jobs: {} }, { words: { ...BOX, title: ['product'] }, now: NOW + 26 * HOUR });
  assert.ok(later.notes.some((n) => /workday .*using the copy of 2026-12-01/.test(n)), later.notes.join());
  assert.equal(later.rows, 8, 'the rows of the old copy are still selected');
});

test('the page reader gives what hyparquet gives, from dictionary and plain pages', async () => {
  for (const codec of hasZstd() ? ['uncompressed', 'zstd'] : ['uncompressed']) {
    for (const name of ['pages_dict', 'pages_plain']) {
      const fetch = world({ codec, versions: { [name]: 'v' } });
      const file = await openJobFile(name, { fetch });
      const buf = fs.readFileSync(path.join(IDX, `${name}.${codec}.parquet`));
      const all = await parquetReadObjects({ file: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), compressors: compressors() });
      const rows = [0, 3, 4, 14, 29, 30, 47, 59];
      const got = await file.readRows(rows, ['url', 'company', 'description']);
      for (const n of rows) assert.deepEqual(got.get(n), { url: all[n].url, company: all[n].company, description: all[n].description ?? null }, `${name} ${codec} row ${n}`);
    }
  }
});

test('a Node with no ZSTD asks for no daily file and says so in one line', async () => {
  reset();
  const state = { jobs: {} };
  const fetch = world();
  const r = await sweep(fetch, state, { zstd: false });
  assert.deepEqual([r.notes, fetch.calls.length, Object.keys(state.jobs).length], [[NO_ZSTD], 0, 0]);
});

test('J boards sweep: the files after the boards, their own search line', needsZstd, async () => {
  reset();
  const words = path.join(home, 'w.json');
  fs.writeFileSync(words, JSON.stringify(BOX));
  const served = world({ codec: 'zstd' });
  const fetch = async (url, opts) => (String(url).includes('storage.stapply.ai') ? served(url, opts) : { ok: false, status: 404, headers: { get: () => null }, text: async () => '', json: async () => ({}) });
  // the command in this process, so that the fetch above serves it
  const sweepCli = async (flags) => {
    const real = [globalThis.fetch, process.stdout.write];
    let text = '';
    globalThis.fetch = fetch;
    // the command prints text; the test runner writes its own binary messages to the same stream
    process.stdout.write = (x, ...rest) => { if (typeof x !== 'string') return real[1].call(process.stdout, x, ...rest); text += x; return true; };
    try { await jobsCli.commands.boards(['sweep'], { words, ...flags }); } finally { [globalThis.fetch, process.stdout.write] = real; }
    return JSON.parse(text);
  };
  const r = await sweepCli({});
  assert.equal(r.files.added, 7);
  const state = store.loadState();
  assert.ok(Object.values(state.jobs).every((j) => j.foundBy === r.files.search));
  const line = searchFacts(state, {}, empty, Date.now()).history.find((h) => h.kind === 'files');
  assert.deepEqual([line.source, line.new], ['company career sites, from a public daily list', 7]);
});

// The command as a session runs it: its own process, its exit code, and the state lock as it is.
test('J boards sweep twice: a sweep that stores no new file job ends and writes its search line', needsZstd, () => {
  const own = tmpHome();
  const env = { ...process.env, HOME: own, TENJIN_SKILLS_DIR: path.join(own, '.tenjin-skills'), NODE_OPTIONS: `--import=${new URL('./helpers/daily-files-preload.mjs', import.meta.url).href}` };
  const box = (name, v) => { const f = path.join(own, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  const run = (words, ...more) => {
    const r = spawnSync(process.execPath, [JOBS, 'boards', 'sweep', '--words', words, ...more], { encoding: 'utf8', env, timeout: 90000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(r.stdout);
  };
  const lines = () => JSON.parse(fs.readFileSync(path.join(own, '.tenjin-skills', 'job-search', 'state.json'), 'utf8')).search.history.filter((h) => h.kind === 'files').map((h) => [h.id, h.found, h.new]);
  // no row matches: the first sweep has nothing to store
  const none = run(box('none.json', { ...BOX, title: ['astronaut'] }));
  assert.deepEqual([none.files.rows, none.files.added, lines()], [0, 0, [[none.files.search, 0, 0]]]);
  const first = run(box('w.json', BOX));
  assert.equal(first.files.added, 7);
  const second = run(box('w.json', BOX));
  assert.deepEqual([second.files.rows, second.files.added, second.files.megabytes], [8, 0, 0]);
  assert.deepEqual(lines().at(-1), [second.files.search, 0, 0]);
  assert.equal(lines().length, 3);
});

// One employer and one title in three cities.
const CITIES = { title: ['product manager'], place: ['austin', 'boston', 'denver'], country: ['US'] };
const cities = () => world({ versions: { cities: 'c1' } });
const JOB = (n) => `https://acme.example.com/jobs/${n}`;
const stored = (state) => Object.values(state.jobs).map((j) => [j.url, j.city, j.status]).sort();

test('the same title in three cities is three jobs, and turning one down hides only that one', needsZstd, () => {
  const own = tmpHome();
  const env = { ...process.env, HOME: own, TENJIN_SKILLS_DIR: path.join(own, '.tenjin-skills'), DAILY_FILES: '{"cities":"c1"}', NODE_OPTIONS: `--import=${new URL('./helpers/daily-files-preload.mjs', import.meta.url).href}` };
  const words = path.join(own, 'w.json');
  const run = (...args) => {
    const r = spawnSync(process.execPath, [JOBS, ...args], { encoding: 'utf8', env, timeout: 90000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(r.stdout);
  };
  const jobs = () => stored(JSON.parse(fs.readFileSync(path.join(own, '.tenjin-skills', 'job-search', 'state.json'), 'utf8')));
  fs.writeFileSync(words, JSON.stringify(CITIES));
  const first = run('boards', 'sweep', '--words', words).files;
  assert.deepEqual([first.rows, first.added, first.doubles], [4, 4, 0], 'two rows of one city with two links are two jobs');
  run('ops', JSON.stringify([{ op: 'transition', key: JOB(1), to: 'skipped', reason: 'not Austin' }]));
  fs.writeFileSync(words, JSON.stringify({ ...CITIES, title: ['manager'] })); // other words, so the rows are judged again
  assert.equal(run('boards', 'sweep', '--words', words).files.added, 0);
  assert.deepEqual(jobs(), [[JOB(1), 'Austin', 'skipped'], [JOB(2), 'Boston', 'new'], [JOB(3), 'Denver', 'new'], [JOB(5), 'Austin', 'new']]);
});

test('a job turned down in one city does not hide an opening that a later sweep finds in another', async () => {
  reset();
  const state = { jobs: {} };
  await sweep(cities(), state, { words: { ...CITIES, place: ['austin'] } });
  state.jobs[JOB(1)].status = 'skipped';
  const r = await sweep(cities(), state, { words: CITIES, now: NOW + HOUR });
  assert.equal(r.added, 2);
  assert.deepEqual(stored(state), [[JOB(1), 'Austin', 'skipped'], [JOB(2), 'Boston', 'new'], [JOB(3), 'Denver', 'new'], [JOB(5), 'Austin', 'new']]);
});

test('a turned-down job that the daily file lists at a new link is stored as new, and the review list names the old one', async () => {
  reset();
  const state = { jobs: {} };
  const box = { ...CITIES, place: ['austin'] };
  await sweep(world({ versions: { reposted: 'r1' } }), state, { words: box });
  state.jobs[JOB(4)].status = 'skipped';
  const r = await sweep(cities(), state, { words: box, now: NOW + 25 * HOUR });
  assert.equal(r.added, 2);
  assert.deepEqual(maybeSame(state, state.jobs[JOB(1)]).maybeSame.map((m) => m.status), ['skipped']);
});

test("the daily file's whole text and the employer's link win over a short web result", async () => {
  const web = (url, desc, more = {}) => ({ url, title: 'Product Manager', company: 'Acme Health', city: 'Austin', region: 'TX', place: 'Austin|TX', remote: false, desc, applyLinks: [], ats: null, board: null, employerPosting: null, openConfirmed: false, warnings: [], ...more });
  const after = async (job, status = 'new') => {
    reset();
    const state = { jobs: {} };
    mergeJobs(state, [job], new Date(NOW - HOUR).toISOString());
    const [was] = Object.values(state.jobs);
    was.status = status;
    was.reviewedHash = was.hash;
    await sweep(cities(), state, { words: { ...CITIES, place: ['austin'] } });
    // the second Austin row is its own job: a listing that is still open takes one row's link and text, and a job that is turned
    // down takes none
    assert.equal(Object.keys(state.jobs).length, status === 'new' ? 2 : 3);
    return Object.values(state.jobs)[0];
  };
  const linkedin = 'https://www.linkedin.com/jobs/view/1';
  const short = 'Join us. A short snippet.';
  const long = 'A whole posting. '.repeat(100);
  const a = await after(web(linkedin, short));
  assert.ok(a.desc.startsWith('You own the roadmap') && a.desc.endsWith('Austin, TX'), a.desc);
  assert.deepEqual([a.url, a.applyLinks, a.key, a.alsoAt, a.warnings, a.hash !== a.reviewedHash], [JOB(1), [JOB(1)], linkedin, [JOB(1)], ['not confirmed open'], true]);
  const b = await after(web(linkedin, long));
  assert.deepEqual([b.desc, b.url], [long, JOB(1)], 'a longer stored text stays; the link is still the employer\'s');
  const c = await after(web(JOB(1), short)); // the same link, stored from a web search of the employer's page
  assert.ok(c.desc.endsWith('Austin, TX'), c.desc);
  const d = await after(web(JOB(1), long));
  assert.equal(d.desc, long);
  const e = await after(web(linkedin, short), 'skipped');
  assert.deepEqual([e.desc, e.url, e.status], [short, linkedin, 'skipped'], 'a job that is turned down is left alone');
});
