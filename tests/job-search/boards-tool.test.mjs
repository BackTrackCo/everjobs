import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX, mkJob, tmpHome } from './helpers/env.mjs';
tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const bs = await import('../../skills/everjobs-start/scripts/lib/boardsearch.mjs');
const { readJobIndex, hasZstd } = await import('../../skills/everjobs-start/scripts/lib/jobindex.mjs');
const { SYSTEM_NAMES } = await import('../../skills/everjobs-start/scripts/lib/systems/index.mjs');

const IDX = path.join(FIX, 'boards-index');
const NOW = Date.parse('2026-12-01T10:00:00Z');
const DAYMS = 86400000;
const empty = { rules: [], lessons: [] };
const reset = () => { fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true }); };

// A fetch that serves the fixtures: the daily job files with range reads (HEAD for the size), the three CSV lists and board APIs.
function world({ codec = 'uncompressed', boards = {}, files = true, lists = true, delay = 0 } = {}) {
  const calls = [];
  const ranges = [];
  let inflight = 0;
  let maxInflight = 0;
  const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : ''), json: async () => (typeof body === 'string' ? JSON.parse(body) : body), arrayBuffer: async () => body });
  const f = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET' });
    const u = new URL(url);
    if (u.hostname === 'storage.stapply.ai') {
      // The systems of lib/systems/ have no fixture of their own: they get the Lever file, whose rows name no board of theirs.
      const name = u.pathname.split('/')[3];
      const host = SYSTEM_NAMES.includes(name) ? 'lever' : name;
      const file = path.join(IDX, `${host}.${codec}.parquet`);
      if (!files || !fs.existsSync(file)) return res(404, '');
      const buf = fs.readFileSync(file);
      if (opts.method === 'HEAD') return res(200, '', { 'content-length': String(buf.length) });
      const m = /^bytes=(\d+)-(\d*)$/.exec((opts.headers || {}).range || '');
      if (!m) return res(200, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
      const start = Number(m[1]);
      const end = m[2] === '' ? buf.length : Math.min(Number(m[2]) + 1, buf.length);
      ranges.push([host, start, end]);
      const part = buf.subarray(start, end);
      return res(206, part.buffer.slice(part.byteOffset, part.byteOffset + part.length));
    }
    if (u.hostname === 'raw.githubusercontent.com') {
      const host = path.basename(u.pathname, '.csv');
      if (lists && SYSTEM_NAMES.includes(host)) return res(200, 'name,slug,url\nNobody,nobody,https://nobody.example\n');
      const file = path.join(IDX, 'lists', `${host}.csv`);
      return lists && fs.existsSync(file) ? res(200, fs.readFileSync(file, 'utf8')) : res(404, '');
    }
    inflight++;
    maxInflight = Math.max(maxInflight, inflight);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    inflight--;
    const key = Object.keys(boards).sort((a, b) => b.length - a.length).find((k) => url.startsWith(k));
    if (!key) return res(404, '');
    return typeof boards[key] === 'number' ? res(boards[key], '') : res(200, boards[key]);
  };
  f.calls = calls;
  f.ranges = ranges;
  f.max = () => maxInflight;
  f.hosts = () => [...new Set(calls.map((c) => new URL(c.url).hostname))];
  return f;
}
const gh = (...args) => { const all = Object.assign({}, ...args.filter((a) => !Array.isArray(a))); const jobs = args.filter(Array.isArray); return { jobs: jobs.map(([id, title, loc, own = {}]) => { const extra = { ...all, ...own }; return { id, title, location: { name: loc }, content: `${title} text about figma`, first_published: '2026-11-20T00:00:00Z', company_name: extra.company || 'Acme' }; }) }; };
const ashby = (...jobs) => ({ jobs: jobs.map(([id, title, loc, extra = {}]) => ({ id, title, location: loc, isRemote: false, descriptionPlain: `${title} text`, publishedAt: '2026-11-20T00:00:00Z', ...extra })) });
const GH = 'https://boards-api.greenhouse.io/v1/boards/';
const AS = 'https://api.ashbyhq.com/posting-api/job-board/';
const LV = 'https://api.lever.co/v0/postings/';
const BOARDS = {
  [`${GH}acme`]: gh([101, 'Product Designer', 'Berlin, Germany'], [104, 'Backend Engineer', 'Berlin, Germany'], [105, 'Product Designer', 'Munich']),
  [`${GH}zeta`]: gh([202, 'Senior Product Designer', 'Berlin'], { company: 'Zeta Corp' }),
  [`${GH}remoteco`]: gh([405, 'Product Designer', 'Remote - US', { company: 'Remote Co' }], [406, 'Product Designer', 'Remote - Germany', { company: 'Remote Co' }]),
  [`${AS}linear`]: ashby(['aaaa-1', 'Product Designer', 'Berlin'], ['aaaa-9', 'Account Executive', 'Berlin']),
  [`${AS}paris`]: ashby(['bbbb-2', 'Product Designer', 'Paris, France']),
  [`${LV}1inch`]: [{ id: 'cccc-3', text: 'Product Designer', categories: { location: 'London' }, descriptionPlain: 'text', createdAt: Date.parse('2026-11-20') }],
};
const BOX = { title: ['designer'], place: ['berlin'], remote: false };
const keep = (part) => store.updateState((s) => bs.persistBox(s, part));
const sweep = (over = {}) => bs.runBoxSweep({ state: store.loadState(), profile: { watch: [] }, overlay: empty, words: BOX, fetch: over.fetch, now: NOW, zstd: true, ...over });

test('the reader never throws: a missing file, a server with no range reads and a changed shape are reasons', async () => {
  assert.match((await readJobIndex('ashby', { fetch: world({ files: false }) })).reason, /ashby file could not be read/);
  assert.match((await readJobIndex('nosuchsystem', { fetch: world() })).reason, /no index/);
  const noRange = async (url, o = {}) => { const w = world(); const r = await w(url, { ...o, headers: {} }); return r; };
  assert.match((await readJobIndex('ashby', { fetch: noRange })).reason, /range read|could not be read/);
});

test('rows of the file pick the boards: title word, place word, remote, a stale row out, a custom domain mapped by the list name', async () => {
  reset();
  const f = world();
  const { lists } = await bs.loadLists({ fetch: f, now: NOW });
  const idx = await bs.loadIndexes({ fetch: f, now: NOW, zstd: true });
  const sel = bs.selectBoards(idx.rows, lists, bs.parseWords(BOX));
  assert.deepEqual([...sel.boards.keys()].sort(), ['ashby:us:linear', 'greenhouse:us:acme', 'greenhouse:us:zeta']);
  assert.equal(sel.boards.get('greenhouse:us:zeta').name, 'Zeta Corp');
  assert.ok([...sel.boards.values()].every((b) => b.from === 'data'));
  const remote = bs.selectBoards(idx.rows, lists, bs.parseWords({ ...BOX, remote: true }));
  assert.ok(remote.boards.has('greenhouse:us:remoteco'), 'a remote row counts when remote is allowed');
  assert.ok(!sel.boards.has('greenhouse:us:remoteco'));
  assert.ok(![...remote.boards.keys()].includes('greenhouse:us:oldco'), 'a stale row never selects a board');
  // a row whose place is only a listed country selects its board, as `jobMatches` keeps its job
  const box = bs.parseWords({ title: ['designer'], place: ['austin'], country: ['US'] });
  const row = (location) => ({ title: 'Product Designer', location, country: 'US', remote: null });
  assert.deepEqual(['United States', 'US', 'Boston, US'].map((l) => bs.rowMatches(row(l), box)), [true, true, false]);
});

test('a sweep keeps only jobs that match, counts each board, and stores each job from its own board', async () => {
  reset();
  const f = world({ boards: BOARDS });
  const p = await sweep({ fetch: f, onBatch: keep });
  assert.deepEqual(p.jobs.map((j) => j.title).sort(), ['Product Designer', 'Product Designer', 'Senior Product Designer']);
  assert.ok(p.jobs.every((j) => j.board && j.sourceId && j.desc), 'each job carries the board text');
  const by = Object.fromEntries(p.counts.map((c) => [c.board, c]));
  assert.deepEqual([by['greenhouse:acme'].open, by['greenhouse:acme'].matched, by['greenhouse:acme'].kept], [3, 1, 1]);
  assert.equal(by['ashby:linear'].open, 2);
  assert.equal(by['ashby:linear'].kept, 1);
  assert.equal(p.boardsRead, 3);
  assert.equal(p.line, null);
  const st = store.loadState();
  assert.equal(Object.keys(st.jobs).length, 3);
  assert.deepEqual(st.search.boards.map((b) => `${b.from}:${b.ats}:${b.token}`).sort(), ['data:ashby:linear', 'data:greenhouse:acme', 'data:greenhouse:zeta']);
  assert.ok(st.search.boards.every((b) => b.lastRead === p.at));
  assert.equal(st.search.lastBox.kept, 3);
});

test('a sweep makes no paid call: it reads only the data, the lists and the board hosts', async () => {
  reset();
  const f = world({ boards: BOARDS });
  const profile = { watch: [{ name: 'Figma', ats: 'greenhouse', token: 'figma' }] };
  const before = JSON.stringify(profile);
  await sweep({ fetch: f, profile });
  assert.equal(JSON.stringify(profile), before);
  assert.deepEqual(f.hosts().sort(), ['api.ashbyhq.com', 'boards-api.greenhouse.io', 'raw.githubusercontent.com', 'storage.stapply.ai']);
  assert.ok(f.calls.every((c) => !/tenjin/i.test(c.url)));
});

test('a missing or changed list or file goes on with the last good copy and says so in one line', async () => {
  reset();
  const f1 = world({ boards: BOARDS });
  await sweep({ fetch: f1 });
  const same = world({ boards: BOARDS });
  await sweep({ fetch: same, now: NOW + 3600000 });
  assert.equal(same.calls.filter((c) => c.url.includes('stapply') || c.url.includes('githubusercontent')).length, 0, 'at most one time a day');
  const down = world({ boards: BOARDS, files: false, lists: false });
  const p = await sweep({ fetch: down, now: NOW + 2 * DAYMS });
  assert.equal(p.jobs.length, 3, 'the copies still select the boards');
  assert.match(p.line, /using the copy from 2026-12-01/);
  // the list with another shape
  const shaped = world({ boards: BOARDS });
  const orig = shaped;
  const wrapped = async (url, o) => (url.endsWith('ashby.csv') ? { ok: true, status: 200, text: async () => 'title,id\nx,1\n', headers: { get: () => null } } : orig(url, o));
  const q = await sweep({ fetch: wrapped, now: NOW + 4 * DAYMS });
  assert.match(q.line, /ashby board list \(the columns changed/);
});

test('a sweep never removes a job that the skill has, and a job that left its board is not closed by it', async () => {
  reset();
  store.updateState((s) => { s.jobs.keep = mkJob({ key: 'keep', status: 'applied', board: 'greenhouse:acme', sourceId: '999' }); s.jobs.stale = mkJob({ key: 'stale', board: 'greenhouse:acme', sourceId: '998' }); });
  const f = world({ boards: BOARDS });
  const p = await sweep({ fetch: f, onBatch: keep });
  const st = store.loadState();
  assert.equal(st.jobs.keep.status, 'applied');
  assert.equal(st.jobs.stale.status, 'new');
  assert.equal(Object.keys(st.jobs).length, 5);
  assert.equal(p.closedKeys, undefined);
});

test('a company with more postings than any old cap keeps every posting, whatever the order of countries', async () => {
  reset();
  const rows = [];
  for (let i = 0; i < 8; i++) rows.push([700 + i, 'Software Engineer', i < 6 ? 'Remote - UK' : 'Remote - Canada', { company: 'Big Co' }]);
  const boards = { [`${GH}bigco`]: gh(...rows) };
  const st = store.emptyState();
  st.search.boards = [{ name: 'Big Co', ats: 'greenhouse', token: 'bigco', region: 'us', from: 'model', lastRead: null }];
  const run = (words) => bs.runBoxSweep({ state: st, profile: {}, overlay: empty, words, fetch: world({ boards, files: false, lists: false }), now: NOW, zstd: true });
  const r1 = await run({ title: ['engineer'], remote: true, perCompany: 3 });
  assert.equal(r1.jobs.length, 8, 'the Canada postings after six UK postings are kept');
  const r2 = await run({ title: ['engineer'], remote: true, perCompany: 3 });
  assert.deepEqual(r2.jobs.map((j) => j.sourceId).sort(), r1.jobs.map((j) => j.sourceId).sort(), 'a second round loses nothing either');
  assert.equal(r1.jobs.filter((j) => /Canada/.test(JSON.stringify(j))).length, 2);
});

test('J boards add finds a board by the guess, then by the name, and lists a name with no board', async () => {
  const f = world({ boards: { [`${AS}linear`]: ashby(['a', 'T', 'X']), [`${GH}acme`]: gh([1, 'T', 'X'], { company: 'Acme' }), [`${LV}acme`]: [{ id: 'q', text: 'T', categories: {}, descriptionPlain: 'x' }] } });
  const st = store.emptyState();
  const r = await bs.addBoards([{ name: 'Linear', board: 'ashby:linear' }, { name: 'Linear Again', board: 'https://jobs.ashbyhq.com/linear' }, { name: 'Acme', board: 'ashby:nope' }, 'Nobody Inc', { name: 'Nobody Two', board: 'greenhouse:' }], st, { fetch: f });
  assert.deepEqual(r.added.map((a) => a.board), ['ashby:linear', 'greenhouse:acme']);
  assert.deepEqual(r.already.map((a) => a.name), ['Linear Again']);
  assert.deepEqual(r.noBoard.map((n) => n.name), ['Nobody Inc', 'Nobody Two']);
  assert.ok(r.noBoard.every((n) => n.why));
  assert.ok(st.search.boards.every((b) => b.from === 'model'));
});

test('on the ZSTD files the sweep uses the file where Node has ZSTD, and falls back with one line where it does not', async () => {
  reset();
  const st = store.emptyState();
  st.search.boards = [{ name: 'Pick Co', ats: 'greenhouse', token: 'pickco', region: 'us', from: 'model', lastRead: null }];
  const boards = { ...BOARDS, [`${GH}pickco`]: gh([1, 'Product Designer', 'Berlin']) };
  const p = await bs.runBoxSweep({ state: st, profile: {}, overlay: empty, words: BOX, fetch: world({ codec: 'zstd', boards }), now: NOW });
  if (hasZstd()) {
    assert.equal(p.line, null);
    assert.equal(p.counts.length, 4, 'three boards from the file, and the pick');
  } else {
    assert.deepEqual(p.counts.map((c) => c.board), ['greenhouse:pickco']);
  }
  assert.ok(p.jobs.length >= 1);
});

// ---- fixes after the review of the first build ----------------------------------------------------------------------------------
const LVEU = 'https://api.eu.lever.co/v0/postings/';
const leverJob = (id, text, over = {}) => ({ id, text, categories: { location: over.loc || 'Zurich' }, descriptionPlain: over.desc || 'text', createdAt: Date.parse('2026-11-20'), country: over.country, workplaceType: over.remote ? 'remote' : undefined });

test('an EU Lever row is read on the EU API, and Greenhouse is always read on the US API', async () => {
  reset();
  assert.equal(bs.apiRegion('lever', 'eu'), 'eu');
  assert.equal(bs.apiRegion('lever', 'us'), 'us');
  assert.equal(bs.apiRegion('greenhouse', 'eu'), 'us');
  assert.equal(bs.apiRegion('ashby', 'eu'), 'us');
  const f = world({ boards: { [`${LVEU}aavelabs`]: [leverJob('dddd-4', 'Product Designer')], 'https://api.lever.co/v0/postings/aavelabs': 404 } });
  const p = await sweep({ fetch: f, words: { title: ['designer'], place: ['zurich'] } });
  assert.deepEqual(p.counts.map((c) => c.board), ['lever:aavelabs']);
  assert.equal(p.unread.length, 0);
  assert.ok(f.calls.some((c) => c.url.startsWith(LVEU)) && !f.calls.some((c) => c.url.startsWith('https://api.lever.co/v0/postings/aavelabs')));
  assert.ok(!f.calls.some((c) => c.url.includes('boards-api.eu.greenhouse.io')));
});

test('a sweep stores after each batch of boards, and one that dies later keeps the first batch', async () => {
  reset();
  const picks = Array.from({ length: 25 }, (_, i) => ({ name: `Co ${i}`, ats: 'greenhouse', token: `co${i}`, region: 'us', from: 'model', lastRead: null }));
  const boards = Object.fromEntries(picks.map((b) => [`${GH}${b.token}`, gh([1, 'Product Designer', 'Berlin'], { company: b.name })]));
  const st = store.emptyState();
  st.search.boards = picks;
  const stored = [];
  await assert.rejects(bs.runBoxSweep({ state: st, profile: {}, overlay: empty, words: BOX, fetch: world({ files: false, lists: false, boards }), now: NOW, batchSize: 10, onBatch: (part) => { if (stored.length) throw new Error('died'); stored.push(part.jobs.length); keep(part); } }), /died/);
  assert.deepEqual(stored, [10]);
  assert.equal(Object.keys(store.loadState().jobs).length, 10);
});

// ---- the limit on one box sweep: a count of boards, read before any read ------------------------------------------------------------

test('a title word also matches inside a longer word of the title, so no job is lost to how the title is written', () => {
  const has = (word, title) => bs.jobMatches({ title, remote: false }, bs.parseWords({ title: [word] }));
  for (const [word, title] of [['sec', 'Cybersecurity Engineer'], ['se', 'Systems Engineer'], ['ops', 'Devops Engineer'], ['specialist', 'Especialista'], ['backend', 'Back-End Engineer']]) assert.equal(has(word, title), true, `${word} finds ${title}`);
});
