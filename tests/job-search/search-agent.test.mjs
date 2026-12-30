import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { OFFLINE, fakeFetch, fixture, mkJob, runJobs, tmpHome, JOBS } from './helpers/env.mjs';

// The agent path of the search step: the need of a round, the history, the paid searches, the jobs that wait for a judgment.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ss = await import(`${S}searchstate.mjs`);
const paid = await import(`${S}paid.mjs`);
const router = await import(`${S}router.mjs`);
const personal = await import(`${S}personal.mjs`);
const NOW = Date.parse('2026-12-01T10:00:00Z');
const empty = { rules: [], lessons: [] };
const profile = { places: ['Toronto'], includeOld: true, hn: false, yc: false, sweepHour: 0, search: { role: 'backend engineer', place: 'Toronto' } };
const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');
const JS = fixture('router/job-postings.json');
const reset = (jobs = []) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] } }); for (const j of jobs) s.jobs[j.key] = j; });
};
function fake(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
  const sf = path.join(dir, 'script.json');
  const lf = path.join(dir, 'log.jsonl');
  fs.writeFileSync(sf, JSON.stringify({ continueAcross: true, ...script }));
  const bin = path.join(dir, 'tenjin');
  fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${sf}" FAKE_LOG="${lf}" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  const log = () => (fs.existsSync(lf) ? fs.readFileSync(lf, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { bin, calls: () => log().filter((l) => l.call).map((l) => l.call) };
}
const client = (f) => new router.RouterClient({ bin: f.bin, timeouts: { ...router.TIMEOUTS, shutdown: 300, contentionRetry: 5 } });
const run = (supplier, result) => ({ status: 'fulfilled', supplier, cost: ['provider price 0.003 USD'], result: JSON.stringify(result) });
const jsearchRun = () => ({ ...JS.step2.envelope, result: JSON.stringify(JS.step2.envelope.result) });
const jsearchSpec = (id) => ({ ...JS.step1.json, id, __text: JS.step1.text });

// ---- J search paid ----------------------------------------------------------------------------------------------------------------
test('J search paid refuses, before any payment, a tool that is not allowed, a query with the person\'s data, a bad field and a long query', () => {
  const p = personal.personalOf({ facts: { full_name: 'Jane Doe', email: 'jane@example.test' } });
  const bad = (entry) => paid.validatePaidFile([entry], p).faults;
  assert.match(bad({ tool: 'some-other-tool', input: { query: 'a' } })[0], /tool must be one of/);
  assert.match(bad({ tool: 'exa-search', input: { query: 'jane@example.test backend' } })[0], /holds the person's email/);
  assert.match(bad({ tool: 'exa-search', input: { query: 'backend', host: 'jane doe' } })[0], /host is one host name|holds the person's name/);
  assert.match(bad({ tool: 'openwebninja-jsearch', input: { query: 'x'.repeat(301) } })[0], /the most for openwebninja-jsearch is 300/);
  assert.match(bad({ tool: 'openwebninja-jsearch', input: { query: 'a', host: 'x.test' } })[0], /host only goes with exa-search/);
  assert.match(bad({ tool: 'exa-search', input: { query: 'a', country: 'us' } })[0], /country only goes with openwebninja-jsearch/);
  assert.match(bad({ tool: 'exa-search', input: { query: 'a', days: 0 } })[0], /whole number of days/);
  assert.match(bad({ tool: 'exa-search', input: { query: 'a', extra: 1 } })[0], /extra is not a field/);
  assert.match(bad({ tool: 'exa-search' })[0], /input must be an object/);
  assert.match(paid.validatePaidFile({}, p).faults[0], /JSON list/);
  const ok = paid.validatePaidFile([{ tool: 'exa-search', input: { query: 'backend  engineer', host: ['boards', 'Jobs.Lever.co'], days: 7 } }], p);
  assert.deepEqual(ok.entries, [{ tool: 'exa-search', query: 'backend engineer', hosts: ['boards', 'jobs.lever.co'], remote: false, country: null, days: 7, daysGiven: true }]);
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const f = path.join(h, 'paid.json');
  fs.writeFileSync(f, JSON.stringify([{ tool: 'nope', input: { query: 'a' } }]));
  const r = runJobs(h, ['search', 'paid', '--file', f]);
  assert.equal(r.code, 2);
  assert.match(r.json.error, /no search was run: \[0\]\.tool must be one of/);
  assert.match(r.json.error, /Nothing was paid/);
});

test('J search paid runs each allowed search by tool id, one process, ingests what came back, and writes a history entry with the search id on each job', async () => {
  reset();
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000a1'), jsearchRun()] });
  const v = paid.validatePaidFile([{ tool: 'openwebninja-jsearch', input: { query: 'backend engineer jobs in toronto', days: 3 } }]);
  const res = await paid.runPaid({ entries: v.entries, profile, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.equal(res.length, 1);
  assert.deepEqual([res[0].status, res[0].search, res[0].tool], ['ok', 's1', 'openwebninja-jsearch']);
  assert.ok(res[0].found > 0 && res[0].new > 0, JSON.stringify(res[0]));
  assert.equal(res[0].cost, 'provider price 0.003 USD');
  assert.deepEqual(f.calls().filter((c) => c.tool), [{ tool: 'openwebninja-jsearch' }], 'called by tool id, with no {query}');
  const st = store.loadState();
  assert.deepEqual([st.search.history[0].id, st.search.history[0].kind, st.search.history[0].status, st.search.history[0].paid], ['s1', 'paid', 'ok', true]);
  const found = Object.values(st.jobs);
  assert.ok(found.length > 0 && found.every((j) => j.foundBy === 's1'));
  assert.equal(st.routed.lastSearchAt, null, 'a paid search does not reset the clock of the free search');
  const shown = paid.printedResults([{ ...res[0], knownKeys: ['a', 'b'], refused: [{ url: 'x' }] }])[0];
  assert.deepEqual([shown.keys, shown.knownKeys, shown.kept, shown.known, shown.refused, shown.status], [undefined, undefined, res[0].keys.length, 2, 1, 'ok'], 'counts in place of the lists');
});

test('J search paid runs under the router lock: with the lock held by a live process, nothing is paid and each search is not run', async () => {
  reset();
  const lockFile = path.join(home, 'held.lock');
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, token: 'other', at: Date.now() }));
  const f = fake({ answers: [] });
  const v = paid.validatePaidFile([{ tool: 'exa-search', input: { query: 'backend' } }]);
  const res = await paid.runPaid({ entries: v.entries, profile, fetch: fakeFetch({}), client: client(f), now: NOW, lock: { lockFile, timeoutMs: 150, pollMs: 20, staleMs: 600000 } });
  assert.equal(res[0].status, 'not_run');
  assert.match(res[0].reason, /router_busy/);
  assert.equal(f.calls().length, 0, 'no router call was made');
  fs.rmSync(lockFile);
});

test('a needs_approval answer goes back to the parent and the search is not sent again; the history keeps it', async () => {
  reset();
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000b1'), { status: 'needs_approval', reason: 'the limit of the person is reached' }] });
  const v = paid.validatePaidFile([{ tool: 'openwebninja-jsearch', input: { query: 'backend engineer jobs in toronto' } }, { tool: 'openwebninja-jsearch', input: { query: 'backend engineer jobs in ottawa' } }]);
  const res = await paid.runPaid({ entries: v.entries, profile, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.equal(res[0].status, 'needs_approval');
  assert.match(res[0].reason, /limit of the person/);
  const sent = f.calls().filter((c) => c.id);
  assert.equal(sent.length, 1, 'the run of the first search was sent once');
  const st = store.loadState();
  assert.equal(st.search.history[0].status, 'needs_approval');
  assert.equal(st.search.history[0].paid, false, 'nothing was paid');
});

test('a paid failure after the payment is held with its reason and the next search still runs; a failure before the payment is not run', async () => {
  reset();
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000c1'), jsearchRun(), jsearchSpec('00000000-0000-4000-8000-0000000000c2'), { status: 'failed', reason: 'upstream answered http 502', cost: ['provider price 0.003 USD'] }] });
  const v = paid.validatePaidFile([{ tool: 'openwebninja-jsearch', input: { query: 'backend engineer jobs in toronto' } }, { tool: 'openwebninja-jsearch', input: { query: 'backend engineer jobs in ottawa' } }]);
  const res = await paid.runPaid({ entries: v.entries, profile, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.deepEqual(res.map((r) => r.status), ['ok', 'held']);
  assert.match(res[1].reason, /502/);
  assert.ok(store.loadState().held.some((h) => /paid search s2: failed/.test(h.detail) && h.search === 's2'), 'the held line names its search id');
  assert.equal(store.loadState().search.history[1].paid, true, 'a payment was sent, so the search counts as paid');
  const g = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000c3'), { status: 'failed', reason: 'the provider answered before any payment', cost: ['provider price 0 USD'] }] });
  const [r] = await paid.runPaid({ entries: v.entries.slice(0, 1), profile, fetch: fakeFetch({}), client: client(g), now: NOW });
  assert.equal(r.status, 'not_run');
});

test('a kept paid result with a search id is ingested at the next start, and nothing is paid again', async () => {
  reset();
  const read = (await import(`${S}reader.mjs`)).readResult('job_postings', JS.step2.envelope.result, {});
  assert.equal(read.ok, true);
  const id = store.updateState((s) => ss.startSearch(s, { kind: 'paid', input: { tool: 'openwebninja-jsearch' }, now: NOW }));
  const keptFile = path.join(home, 'kept.json');
  fs.writeFileSync(keptFile, '{}');
  store.updateState((s) => { s.routed.pendingIngest = [{ at: new Date(NOW).toISOString(), kind: 'job_postings', searchId: id, windowDays: 30, ingest: { need: 'job_postings', query: { role: 'b', place: '', remote: false, since: null }, status: 'fulfilled', fullResultPath: keptFile, cost: null, ...read.ingest } }]; });
  const f = fake({ answers: [] });
  const log = await (await import(`${S}paid.mjs`)).recoverPaid({ profile, fetch: fakeFetch({}), now: NOW });
  assert.deepEqual(log, [{ search: id, status: 'recovered' }]);
  const st = store.loadState();
  assert.equal(st.routed.pendingIngest.length, 0);
  assert.equal(f.calls().length, 0, 'no router call');
  assert.ok(Object.values(st.jobs).length > 0 && Object.values(st.jobs).every((j) => j.foundBy === id));
  assert.equal(st.search.history[0].status, 'ok');
});

// ---- several processes at the same time ---------------------------------------------------------------------------------------
test('hand-ins from several processes at the same time lose no job', async () => {
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const N = 5;
  const files = Array.from({ length: N }, (_, i) => {
    const f = path.join(h, `doc-${i}.json`);
    fs.writeFileSync(f, JSON.stringify({ need: 'job_postings', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, postings: [0, 1, 2].map((k) => ({ title: `Backend Engineer ${i}-${k}`, employer: `Company ${i}-${k}`, city: 'Toronto', region: '', country: 'CA', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: [{ url: `https://example-jobs.test/${i}/${k}`, publisher: 'x' }], description: 'Go services.', sourceUrl: `https://example-jobs.test/${i}/${k}` })) }));
    return f;
  });
  const runOne = (f, i) => new Promise((resolve) => {
    const p = spawn(process.execPath, [JOBS, 'ingest', f, '--slice', `slice ${i}`], { env: { ...process.env, HOME: h, TENJIN_SKILLS_DIR: path.join(h, '.tenjin-skills'), PATH: '/usr/bin:/bin', NODE_OPTIONS: OFFLINE } });
    let o = '';
    p.stdout.on('data', (d) => { o += d; });
    p.on('close', (code) => resolve({ code, o }));
  });
  const results = await Promise.all(files.map(runOne));
  assert.ok(results.every((r) => r.code === 0), results.map((r) => r.o).join('\n'));
  const st = JSON.parse(fs.readFileSync(path.join(h, '.tenjin-skills', 'job-search', 'state.json'), 'utf8'));
  assert.equal(Object.keys(st.jobs).length, N * 3, 'every job of every process is stored');
  assert.equal(new Set(st.search.history.map((e) => e.id)).size, N, 'each hand-in has its own search id');
  assert.ok(st.search.history.every((e) => e.found === 3 && e.new === 3));
});

// ---- the text ---------------------------------------------------------------------------------------------------------------
test('jobs stored through the real paths (a box sweep, a paid listing, a --slice hand-in, the post review) each reach a slice file', async () => {
  reset();
  const bs = await import(`${S}boardsearch.mjs`);
  const ing = await import(`${S}ingest.mjs`);
  const at = new Date(NOW).toISOString();
  // a box sweep: 30 jobs
  const sweepJobs = Array.from({ length: 30 }, (_, i) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${100 + i}`, title: `Sweep ${i}`, status: undefined }));
  store.updateState((st) => { const id = ss.startSearch(st, { kind: 'sweep', input: {}, now: NOW }); bs.persistBox(st, { at, words: bs.parseWords({ title: ['engineer'] }), jobs: sweepJobs, entries: [], foundBy: id }); });
  // a paid listing
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000401'), jsearchRun()] });
  const [paidRes] = await paid.runPaid({ entries: paid.validatePaidFile([{ tool: 'openwebninja-jsearch', input: { query: 'a jobs' } }]).entries, profile, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.ok(paidRes.new > 0);
  // a --slice hand-in
  const sliceId = store.updateState((st) => ss.startSearch(st, { kind: 'web', input: { slice: 'x' }, now: NOW }));
  await ing.ingest({ obj: { need: 'job_postings', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, postings: [{ title: 'Slice Posting', employer: 'SliceCo', city: 'Toronto', region: '', country: 'CA', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: [{ url: 'https://example-jobs.test/slice', publisher: 'x' }], description: 'd', sourceUrl: 'https://example-jobs.test/slice' }] }, state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({}), now: NOW, foundBy: sliceId, noClock: true });
  // the post review
  store.updateState((st) => { st.posts = [{ url: 'hn:7', source: 'hn', status: 'new', text: 'PostCo hiring', author: 'a', postedAt: null, foundBy: 's1' }]; });
  await ing.ingest({ obj: { need: 'hn_hiring_posts', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, batch: ['hn:7'], outcomes: [{ url: 'hn:7', outcome: 'job'}], postings: [{ title: 'Post Posting', employer: 'PostCo', city: 'Toronto', region: '', country: 'CA', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: [{ url: 'https://example-jobs.test/post', publisher: '' }], description: 'd', sourceUrl: 'hn:7' }] }, state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({}), now: NOW });
  const jobs = Object.values(store.loadState().jobs);
  assert.equal(ss.countsBy(store.loadState(), 's1').fromPosts, 1, 'only the post review job counts as made from a post');
  assert.equal(ss.countsBy(store.loadState(), paidRes.search).fromPosts, 0);
  const waiting = jobs.filter((j) => j.status === 'new').map((j) => j.key).sort();
  assert.ok(waiting.length >= 35);
  const h = process.env.HOME;
  const printed = runJobs(h, ['work', '--commit', '--groups', path.join(home, 'slices')]).json;
  const filed = printed.groups.flatMap((g) => JSON.parse(fs.readFileSync(g.path, 'utf8')));
  assert.deepEqual([...filed].sort(), waiting, 'each waiting job is in exactly one slice file');
  assert.equal(printed.items.filter((i) => i.reason === 'new_job').length, 0);
});

// ---- the round's size ----------------------------------------------------------------------------------------------------------------
test('a round is planned the same whatever the person\'s number is and however many good jobs are saved', async () => {
  const work = await import(`${S}work.mjs`);
  const at = new Date(NOW).toISOString();
  const round = (saved, number) => {
    const s = store.emptyState();
    s.start = { firstAt: at };
    for (let i = 0; i < saved; i++) { const key = `https://boards.greenhouse.io/acme/jobs/${i}`; s.jobs[key] = mkJob({ key, status: 'reviewed', mark: 'fit', fit: 90, action: 'prepare', firstSeen: at }); }
    const overlay = number === undefined ? empty : { rules: [{ id: 'r', effect: 'period_max', value: number }], lessons: [] };
    const { counts, ...facts } = ss.searchFacts(s, profile, NOW);
    const item = work.buildWorkList(s, overlay, NOW, profile).items.find((i) => i.reason === 'search_due');
    return { facts, offered: item && [item.title, item.gate, item.need, item.sizeFrom, item.rv] };
  };
  const first = round(0);
  assert.ok(first.offered, 'the round is offered');
  for (const [saved, number] of [[8, 5], [30, 5], [30, 20], [30, 'none']]) assert.deepEqual(round(saved, number), first, `${saved} saved, number ${number}`);
});
