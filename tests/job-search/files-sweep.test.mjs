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
const { mergeJobs } = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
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

test('the systems of the list are read, but not those with a live reader or a job board', async () => {
  reset();
  assert.deepEqual(fileSystems(['greenhouse', 'lever', 'ashby', 'builtin', 'eures', 'workday', 'a_new_system']), ['a_new_system', 'workday']);
  const fetch = world();
  const r = await sweep(fetch, { jobs: {} });
  assert.deepEqual(fetch.hosts(), ['personio', 'workday']);
  assert.equal(r.systems, 2);
});

test('the place rule of a file row, part by part', () => {
  const row = (location, country, remote = false) => ({ title: 'Product Manager', location, country, remote, posted: '2026-11-20T00:00:00Z' });
  const rule = rowRule(parseWords(BOX));
  assert.equal(rule(row('Austin, TX', 'US')), 'yes', 'a place word');
  assert.equal(rule(row('Anywhere', 'US', true)), 'yes', 'remote in a listed country');
  assert.equal(rule(row('Remote - US', 'US', null)), 'yes', 'the place text says remote');
  assert.equal(rule(row('Anywhere', 'DE', true)), 'no', 'remote in another country');
  for (const bare of ['United States', 'US', '']) assert.equal(rule(row(bare, 'US')), 'yes', `only the country: "${bare}"`);
  assert.equal(rule(row('Boston, MA', 'US')), 'no', 'another city with the code US');
  assert.equal(rule(row('Remote', '', true)), 'no_country');
  assert.equal(rule(row('Austin (remote)', '', true)), 'yes', 'a place word, with no country');
  assert.equal(rule({ ...row('Austin', 'US'), title: 'Engineer' }), 'no');
  // a country with no city and no remote: every row in the country
  const all = rowRule(parseWords({ title: ['product'], country: ['US'] }));
  assert.equal(all(row('Boston, MA', 'US')), 'yes');
  assert.equal(all(row('Berlin', 'DE')), 'no');
  // without a country the place words read the place text and the code; a remote row with no country is still only counted
  const old = rowRule(parseWords({ title: ['product'], place: ['de'], remote: true }));
  assert.equal(old(row('Berlin', 'DE')), 'yes');
  assert.equal(old(row('Remote', 'FR', true)), 'yes');
  assert.equal(old(row('Remote', '', true)), 'no_country');
});

test('place words that name a listed country take every row filed under it', () => {
  const rule = (place, country) => (location, code) => rowRule(parseWords({ title: ['product'], place, remote: true, country }))({ title: 'Product Manager', location, country: code, remote: null, posted: null });
  const ca = rule(['toronto', 'canada'], ['CA']);
  for (const text of ['Montreal, QC, CA', 'Waterloo, ON, CA', 'Halifax']) assert.equal(ca(text, 'CA'), 'yes', text);
  assert.equal(ca('San Francisco, CA', 'US'), 'no', 'CA is California here');
  assert.equal(rule(['toronto'], ['CA'])('Montreal, QC, CA', 'CA'), 'no', 'a city alone does not name the country');
  assert.equal(rule(['london', 'united kingdom'], ['GB'])('Manchester, England, GB', 'GB'), 'yes');
  assert.equal(rule(['austin', 'canada'], ['CA', 'US'])('Boston, MA', 'US'), 'no', 'only the country that is named');
});

test('which of two copies is kept does not depend on which system is read first', async () => {
  const read = async (slow) => {
    reset();
    const serve = world({ versions: { eightfold: 'e1', workday: 'w1' } });
    const fetch = async (url, o) => { if (url.includes(`/${slow}/`)) await new Promise((r) => setTimeout(r, 10)); return serve(url, o); };
    const state = { jobs: {} };
    await sweep(fetch, state);
    return Object.values(state.jobs).filter((j) => /^Alpha/.test(j.company)).map((j) => j.company);
  };
  assert.deepEqual(await read('eightfold'), ['Alpha Corporation']);
  assert.deepEqual(await read('workday'), ['Alpha Corporation']);
});

test('a remote row with another country code is taken when its place text names the listed country', async () => {
  reset();
  const state = { jobs: {} };
  const r = await sweep(world({ versions: { abroad: 'a1' } }), state, { words: { title: ['product manager'], place: ['toronto'], remote: true, country: ['CA'] } });
  assert.deepEqual([r.rows, r.added, r.remoteNoCountry, Object.values(state.jobs).map((j) => j.company)], [1, 1, 0, ['Lambda']]);
  const rule = (box, location, country = 'US') => rowRule(parseWords({ title: ['product'], ...box }))({ title: 'Product Manager', location, country, remote: true, posted: null });
  const ca = { place: ['toronto'], remote: true, country: ['CA'] };
  assert.equal(rule({ ...ca, remote: false }, 'Remote - US or Canada'), 'no', 'remote is not allowed');
  assert.equal(rule(ca, 'Remote, CA'), 'no', 'the code is not looked for: it is also a US state');
  const us = { place: ['austin'], remote: true, country: ['US'] };
  assert.equal(rule(us, 'Remote - Canada or US', 'CA'), 'yes', 'the short name');
  assert.equal(rule(us, 'Remote, join us', 'CA'), 'no');
  assert.equal(rule(ca, 'Remote - Canada', ''), 'no_country', 'no code stays counted only');
  const marked = (remote) => rowRule(parseWords({ title: ['product'], ...ca }))({ title: 'Product Manager', location: 'Remote - Canada', country: 'US', remote, posted: null });
  assert.deepEqual([marked(null), marked(false)], ['yes', 'no'], 'the file says it is not remote');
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
  assert.deepEqual(Object.keys(jobs).sort(), ['Alpha', 'Beta', 'Delta', 'Eta', 'Zeta']);
  assert.equal(jobs.Zeta.via, undefined, 'the board job stays: its company and title in the same place are not stored twice');
  assert.deepEqual({ rows: r.rows, added: r.added, alreadyStored: r.alreadyStored, doubles: r.doubles, remoteNoCountry: r.remoteNoCountry }, { rows: 7, added: 5, alreadyStored: 1, doubles: 0, remoteNoCountry: 1 });
  // Alpha's two rows are in two places, so they are two jobs
  const a = state.jobs['https://alpha.wd1.myworkdayjobs.com/careers/job/1'];
  assert.deepEqual([a.rawLocation, a.alsoAt, state.jobs['https://alpha.jobs.personio.com/job/7'].rawLocation], ['Austin, TX', [], 'Remote - US']);
  assert.deepEqual([a.via, a.openConfirmed, a.sourceId, a.employerPosting, a.warnings, a.salary], ['files', false, undefined, null, ['not confirmed open'], '$150,000 - $180,000']);
  assert.match(a.desc, /Alpha in Austin\./);
  assert.ok(jobs.Delta.warnings.includes('short posting text') && jobs.Delta.warnings.includes('listed over 60 days'));
  assert.equal(heardPhrase(a), 'Company careers page', 'not a job board');
});

test('one posting under two employer spellings is stored once; two titles on one page are both kept', async () => {
  reset();
  const state = { jobs: {} };
  const r = await sweep(world({ versions: { sharedlink: 's1' } }), state);
  assert.deepEqual([r.rows, r.added, r.doubles], [4, 3, 1]);
  assert.deepEqual(Object.values(state.jobs).map((j) => `${j.company}: ${j.title}`).sort(), ['Iota UK: Product Manager', 'Kappa: Product Manager', 'Kappa: Product Manager, Ads']);
});

test('a posting stored under another spelling of the employer is not stored again, and another employer or place is', async () => {
  const sample = { jobs: {} };
  reset();
  await sweep(world(), sample);
  const alpha = sample.jobs['https://alpha.wd1.myworkdayjobs.com/careers/job/1'];
  const after = async (more) => {
    reset();
    const state = { jobs: {} };
    mergeJobs(state, [{ ...alpha, url: 'https://alpha.eightfold.example/job/9', applyLinks: [], company: 'Alpha Corporation', ...more }], new Date(NOW - HOUR).toISOString());
    await sweep(world(), state);
    return Object.values(state.jobs).filter((j) => /^Alpha/.test(j.company) && !j.url.includes('personio')).map((j) => j.company).sort();
  };
  assert.deepEqual(await after({}), ['Alpha Corporation']);
  assert.deepEqual(await after({ rawLocation: 'TX, Austin' }), ['Alpha Corporation'], 'the same words for the place');
  assert.deepEqual(await after({ company: 'Omega Alpha' }), ['Alpha'], 'another first word');
  assert.deepEqual(await after({ rawLocation: 'Boston, MA', place: 'Boston|MA' }), ['Alpha', 'Alpha Corporation'], 'another place');
  assert.deepEqual(await after({ desc: `Another team. ${alpha.desc}` }), ['Alpha', 'Alpha Corporation'], 'another start of the text');
});

test('text words read the whole text, and no text is read for a posting that the state has', async () => {
  reset();
  const state = { jobs: {} };
  const r = await sweep(world(), state, { words: { ...BOX, text: ['payments'] } });
  assert.equal(r.textNotMatched, 2); // Delta (short) and Eta (logistics)
  assert.deepEqual(Object.keys(byCompany(state)).sort(), ['Alpha', 'Beta', 'Zeta']);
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
  assert.deepEqual([second.calls.length, r.added, r.megabytes, r.rows], [0, 0, 0, 7]);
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
  assert.equal(later.rows, 7, 'the rows of the old copy are still selected');
});

test('a board read of the same link takes the file job over and keeps its status', async () => {
  reset();
  const state = { jobs: {} };
  await sweep(world(), state);
  const url = 'https://beta.wd1.myworkdayjobs.com/careers/job/2';
  state.jobs[url].status = 'shortlisted';
  const before = Object.keys(state.jobs).length;
  mergeJobs(state, [{ url, title: 'Product Manager', company: 'Beta Inc', city: 'Remote', region: '', place: 'Remote|', remote: true, desc: 'The board text.', ats: 'greenhouse', board: 'greenhouse:beta', sourceId: '2', warnings: [] }], new Date(NOW + HOUR).toISOString());
  const j = state.jobs[url];
  assert.deepEqual([Object.keys(state.jobs).length, j.company, j.status, j.via, j.openConfirmed, j.warnings, j.desc, j.employerPosting.jobId], [before, 'Beta Inc', 'shortlisted', undefined, true, [], 'The board text.', '2']);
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
  assert.equal(r.files.added, 6);
  const state = store.loadState();
  assert.ok(Object.values(state.jobs).every((j) => j.foundBy === r.files.search));
  const line = searchFacts(state, {}, empty, Date.now()).history.find((h) => h.kind === 'files');
  assert.deepEqual([line.source, line.new], ['company career sites, from a public daily list', 6]);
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
  assert.equal(first.files.added, 6);
  const second = run(box('w.json', BOX));
  assert.deepEqual([second.files.rows, second.files.added, second.files.megabytes], [7, 0, 0]);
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
  assert.deepEqual([first.rows, first.added, first.doubles], [4, 3, 1], 'two rows of one city are one job');
  run('ops', JSON.stringify([{ op: 'transition', key: JOB(1), to: 'skipped', reason: 'not Austin' }]));
  fs.writeFileSync(words, JSON.stringify({ ...CITIES, title: ['manager'] })); // other words, so the rows are judged again
  assert.equal(run('boards', 'sweep', '--words', words).files.added, 0);
  assert.deepEqual(jobs(), [[JOB(1), 'Austin', 'skipped'], [JOB(2), 'Boston', 'new'], [JOB(3), 'Denver', 'new']]);
});

test('a job turned down in one city does not hide an opening that a later sweep finds in another', async () => {
  reset();
  const state = { jobs: {} };
  await sweep(cities(), state, { words: { ...CITIES, place: ['austin'] } });
  state.jobs[JOB(1)].status = 'skipped';
  const r = await sweep(cities(), state, { words: CITIES, now: NOW + HOUR });
  assert.equal(r.added, 2);
  assert.deepEqual(stored(state), [[JOB(1), 'Austin', 'skipped'], [JOB(2), 'Boston', 'new'], [JOB(3), 'Denver', 'new']]);
});

test('a closed job that the daily file lists again at a new link is stored as new', async () => {
  reset();
  const state = { jobs: {} };
  const box = { ...CITIES, place: ['austin'] };
  await sweep(cities(), state, { words: box });
  const again = () => world({ versions: { reposted: 'r1' } });
  // a day later, when the list of systems is asked for again
  const open = await sweep(again(), state, { words: box, now: NOW + 25 * HOUR });
  assert.deepEqual([open.rows, open.added, open.alreadyStored], [1, 0, 1], 'the job is open: the new link is the same job');
  state.jobs[JOB(1)].status = 'closed';
  const r = await sweep(again(), state, { words: { ...box, title: ['manager'] }, now: NOW + 26 * HOUR });
  assert.equal(r.added, 1);
  assert.deepEqual(stored(state), [[JOB(1), 'Austin', 'closed'], [JOB(4), 'Austin', 'new']]);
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
    assert.equal(Object.keys(state.jobs).length, 1);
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
