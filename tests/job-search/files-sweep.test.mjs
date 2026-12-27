import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { FIX, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const jobsCli = await import('../../skills/everjobs-start/scripts/jobs.mjs');
const { runFileSweep, rowRule, fileSystems } = await import('../../skills/everjobs-start/scripts/lib/filejobs.mjs');
const { jobMatches, parseWords, wordsKey } = await import('../../skills/everjobs-start/scripts/lib/boardsearch.mjs');
const { openJobFile, hasZstd, NO_ZSTD } = await import('../../skills/everjobs-start/scripts/lib/jobindex.mjs');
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

// A fetch that serves the list of systems and their fixture files with range reads.
function world({ codec = 'uncompressed', versions = { workday: 'w1', personio: 'p1', greenhouse: 'g1', builtin: 'b1' }, stale = {}, broken = [], dir = IDX } = {}) {
  const calls = [];
  const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => JSON.parse(body), arrayBuffer: async () => body });
  const f = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push({ url, method: opts.method || 'GET', range: (opts.headers || {}).range || null });
    if (u.pathname === '/jobs/v1/manifest.json') return res(200, JSON.stringify({ by_ats: Object.fromEntries(Object.entries(versions).map(([k, v]) => [k, { parquet_sha256: v }])), stale_sources: stale }));
    const host = u.pathname.split('/')[3];
    const file = path.join(dir, `${host}.${codec}.parquet`);
    if (broken.includes(host) || !fs.existsSync(file)) return res(503, '');
    const buf = fs.readFileSync(file);
    const headers = { etag: `"${host}-${versions[host]}"` };
    if (opts.method === 'HEAD') return res(200, '', { ...headers, 'content-length': String(buf.length) });
    const m = /^bytes=(\d+)-(\d*)$/.exec((opts.headers || {}).range || '');
    const part = buf.subarray(Number(m[1]), m[2] === '' ? buf.length : Math.min(Number(m[2]) + 1, buf.length));
    return res(206, part.buffer.slice(part.byteOffset, part.byteOffset + part.length), headers);
  };
  f.calls = calls;
  f.hosts = () => [...new Set(calls.map((c) => new URL(c.url).pathname.split('/')[3]).filter((h) => h !== 'manifest.json'))].sort();
  return f;
}
// One sweep into a state object, as the CLI does it. zstd is true also on a Node without it: the fixtures have no compression.
const sweep = (fetch, state, { words = BOX, now = NOW, ...o } = {}) => runFileSweep({ words, state, profile: {}, overlay: empty, fetch, now, zstd: true, ...o });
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
  const rule = rowRule(parseWords(BOX), NOW);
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
  const all = rowRule(parseWords({ title: ['product'], country: ['US'] }), NOW);
  assert.equal(all(row('Boston, MA', 'US')), 'yes');
  assert.equal(all(row('Berlin', 'DE')), 'no');
  // without a country the place words read the place text and the code; a remote row with no country is still only counted
  const old = rowRule(parseWords({ title: ['product'], place: ['de'], remote: true }), NOW);
  assert.equal(old(row('Berlin', 'DE')), 'yes');
  assert.equal(old(row('Remote', 'FR', true)), 'yes');
  assert.equal(old(row('Remote', '', true)), 'no_country');
  // days keeps newer rows and rows with no date
  const days = rowRule(parseWords({ ...BOX, days: 5 }), NOW);
  assert.equal(days(row('Austin', 'US')), 'no');
  assert.equal(days({ ...row('Austin', 'US'), posted: null }), 'yes');
});

test('words: country codes and days are checked, and a box without them keeps its key', () => {
  assert.deepEqual(parseWords({ title: ['a'], country: ['us'] }).country, ['US']);
  assert.throws(() => parseWords({ title: ['a'], country: ['usa'] }), /two-letter/);
  assert.throws(() => parseWords({ title: ['a'], days: 0 }), /words\.days/);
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
  assert.deepEqual({ rows: r.rows, added: r.added, alreadyStored: r.alreadyStored, doubles: r.doubles, remoteNoCountry: r.remoteNoCountry }, { rows: 7, added: 4, alreadyStored: 1, doubles: 1, remoteNoCountry: 1 });
  const a = jobs.Alpha;
  assert.equal(a.url, 'https://alpha.wd1.myworkdayjobs.com/careers/job/1', 'the best placed row of the company and title');
  assert.equal(a.rawLocation, 'Austin, TX | Remote - US');
  assert.deepEqual(a.alsoAt, ['https://alpha.jobs.personio.com/job/7']);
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

test('count reads no link and no text and stores nothing', async () => {
  reset();
  const state = { jobs: {} };
  const r = await sweep(world(), state, { count: true });
  assert.deepEqual([r.rows, r.remoteNoCountry, Object.keys(state.jobs).length, r.added], [7, 1, 0, undefined]);
  assert.deepEqual(r.byAge, { '0 to 7 days': 1, '8 to 30 days': 5, '31 to 90 days': 0, older: 1, 'no date': 0 });
});

test('without ZSTD the files are not read', async () => {
  reset();
  const fetch = world();
  const r = await sweep(fetch, { jobs: {} }, { zstd: false });
  assert.deepEqual([r.notes, fetch.calls.length], [[NO_ZSTD], 0]);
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
      const all = await parquetReadObjects({ file: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), compressors: { ZSTD: (i) => new Uint8Array(zlib.zstdDecompressSync(i)) } });
      const rows = [0, 3, 4, 14, 29, 30, 47, 59];
      const got = await file.readRows(rows, ['url', 'company', 'description']);
      for (const n of rows) assert.deepEqual(got.get(n), { url: all[n].url, company: all[n].company, description: all[n].description ?? null }, `${name} ${codec} row ${n}`);
    }
  }
});

test('J boards sweep: the files after the boards, their own search line, and --count', async () => {
  reset();
  const words = path.join(home, 'w.json');
  fs.writeFileSync(words, JSON.stringify(BOX));
  const served = world({ codec: hasZstd() ? 'zstd' : 'uncompressed' });
  const fetch = async (url, opts) => (String(url).includes('storage.stapply.ai') ? served(url, opts) : { ok: false, status: 404, headers: { get: () => null }, text: async () => '', json: async () => ({}) });
  // the command in this process, so that the fetch above serves it
  const sweepCli = async (flags) => {
    const real = [globalThis.fetch, process.stdout.write];
    let text = '';
    globalThis.fetch = fetch;
    process.stdout.write = (x) => { text += x; return true; };
    try { await jobsCli.commands.boards(['sweep'], { words, ...flags }); } finally { [globalThis.fetch, process.stdout.write] = real; }
    return JSON.parse(text);
  };
  const count = await sweepCli({ count: true });
  assert.equal(Object.keys(store.loadState().jobs).length, 0);
  const r = await sweepCli({});
  if (!hasZstd()) { assert.deepEqual([count.files.notes, r.files.notes], [[NO_ZSTD], [NO_ZSTD]]); return; }
  assert.equal(count.files.rows, 7);
  assert.equal(r.files.added, 5);
  const state = store.loadState();
  assert.ok(Object.values(state.jobs).every((j) => j.foundBy === r.files.search));
  const line = searchFacts(state, {}, empty, Date.now()).history.find((h) => h.kind === 'files');
  assert.deepEqual([line.source, line.new], ['company career sites, from a public daily list', 5]);
});
