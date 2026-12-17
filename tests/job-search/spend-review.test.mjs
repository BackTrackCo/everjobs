import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { fakeFetch, fixture, mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const router = await import(`${S}router.mjs`);
const routed = await import(`${S}routed.mjs`);
const work = await import(`${S}work.mjs`);
const prices = await import(`${S}prices.mjs`);
const paid = await import(`${S}paid.mjs`);
const dedupe = await import(`${S}dedupe.mjs`);

const NOW = Date.parse('2026-11-24T20:00:00Z');
const empty = { rules: [], lessons: [] };
const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');
const FX = Object.fromEntries(['job-postings', 'x-posts', 'exa-search'].map((n) => [n, fixture(`router/${n}.json`)]));
const reset = (jobs = []) => store.updateState((s) => { Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] } }); for (const j of jobs) s.jobs[j.key] = j; });
function fake(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
  const sf = path.join(dir, 'script.json');
  const lf = path.join(dir, 'log.jsonl');
  fs.writeFileSync(sf, JSON.stringify({ continueAcross: true, ...script }));
  const bin = path.join(dir, 'tenjin');
  fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${sf}" FAKE_LOG="${lf}" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  return { bin, log: () => (fs.existsSync(lf) ? fs.readFileSync(lf, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
}
const client = (f, timeouts = {}) => new router.RouterClient({ bin: f.bin, timeouts: { ...router.TIMEOUTS, shutdown: 300, ...timeouts } });
const sp = (n) => ({ ...FX[n].step1.json, __text: FX[n].step1.text });
const env = (n) => ({ ...FX[n].step2.envelope, result: JSON.stringify(FX[n].step2.envelope.result) });
const prof = { places: ['New York'], includeOld: true, search: { role: 'software engineer', place: 'New York City' } };
const need = { kind: 'job_postings', text: FX['job-postings'].step1.query, fields: { query: 'software engineer jobs in new york city', remote: false, days: 3 }, query: { role: 'software engineer', place: 'New York City', remote: false, since: null } };

// A process the client can talk to: stdin lines are answered by `reply`, stdout is a real stream.
function mockProc({ reply, exitOnEnd = null, neverExits = false }) {
  const proc = new EventEmitter();
  proc.stdout = new PassThrough();
  proc.killed = false;
  proc.kill = () => { proc.killed = true; setImmediate(() => proc.emit('exit', 137)); };
  proc.stdin = {
    write: (line) => { const msg = JSON.parse(line); if (msg.id !== undefined) setImmediate(() => reply(msg, proc)); },
    end: () => { if (!neverExits) setTimeout(() => proc.emit('exit', 0), exitOnEnd ?? 0); },
  };
  return proc;
}
const ok = (id, text) => JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(text) }] } }) + '\n';

// ---- 31 -----------------------------------------------------------------------------------------------------------
test('31: a paid result is kept the moment it arrives and ingested at once; a kept one is finished at the next start without paying again', async () => {
  reset();
  const J = FX['job-postings'];
  const f = fake({ answers: [{ ...J.step1.json, __text: J.step1.text }, env('job-postings'), sp('exa-search'), env('exa-search')] });
  const v = paid.validatePaidFile([{ tool: 'openwebninja-jsearch', input: { query: 'software engineer jobs in new york city' } }, { tool: 'exa-search', input: { host: 'boards', query: 'software engineer New York' } }]);
  const seen = [];
  const watch = setInterval(() => { const p = (store.loadState().routed.pendingIngest || []).length; if (p) seen.push(p); }, 1);
  await paid.runPaid({ entries: v.entries, profile: prof, fetch: fakeFetch({}), client: client(f), now: NOW });
  clearInterval(watch);
  assert.deepEqual(store.loadState().routed.pendingIngest, [], 'ingested results leave the kept list');
  // a run killed between paying and ingesting leaves the result kept: the next start ingests it first
  store.updateState((st) => { st.routed.lastSearchAt = new Date(NOW).toISOString(); st.routed.pendingIngest = [{ at: 'a1', kind: 'job_postings', round: 0, ingest: { need: 'job_postings', status: 'fulfilled', query: { role: 'software engineer', place: 'New York City', remote: false, since: null }, fullResultPath: '/x', postings: [{ title: 'Kept Engineer', employer: 'Keptco', employerWebsite: null, city: 'New York', region: '', country: '', remote: false, employmentType: '', postedAt: null, salary: null, applyLinks: [{ url: 'https://www.example-jobs.test/kept', publisher: 'X' }], description: 'x', sourceUrl: 'https://www.example-jobs.test/kept' }] } }]; });
  const g = fake({ answers: [] });
  const log = await routed.routedRounds({ profile: prof, fetch: fakeFetch({}), client: client(g), now: NOW + 60000 });
  assert.ok(log.some((l) => l.status === 'recovered' && l.need === 'job_postings'), JSON.stringify(log));
  assert.ok(Object.values(store.loadState().jobs).some((j) => j.company === 'Keptco'), 'the kept result became a job');
  assert.deepEqual(store.loadState().routed.pendingIngest, []);
  assert.equal(g.log().filter((l) => l.call).length, 0, 'nothing was paid for again');
});

// ---- 32 -----------------------------------------------------------------------------------------------------------
test('32: two processes never run the same round', async () => {
  reset();
  store.updateState((s) => { s.routed.roundLock = { pid: process.ppid, at: new Date(NOW).toISOString() }; });
  const f = fake({ answers: [] });
  const log = await routed.routedRounds({ profile: prof, fetch: fakeFetch({}), client: client(f), now: NOW + 1000 });
  assert.deepEqual(log, [{ need: 'round', ok: false, status: 'already_running' }]);
  assert.equal(f.log().length, 0, 'nothing started');
  // a lock left by a process that is gone, or an old one, is taken over
  store.updateState((s) => { s.routed.roundLock = { pid: 999999, at: new Date(NOW).toISOString() }; });
  const g = fake({ answers: [] });
  const log2 = await routed.routedRounds({ profile: prof, fetch: fakeFetch({}), client: client(g), now: NOW + 1000 });
  assert.notDeepEqual(log2[0] && log2[0].status, 'already_running');
  assert.equal(store.loadState().routed.roundLock, null, 'the lock is released');
});

// ---- 34 -----------------------------------------------------------------------------------------------------------
test('34: close waits for tenjin mcp to exit after stdin closes, and kills only after the shutdown time', async () => {
  const quick = mockProc({ reply: (m) => quick.stdout.write(ok(m.id, {})), exitOnEnd: 250 });
  const c = new router.RouterClient({ bin: 'x', spawn: () => quick, timeouts: { ...router.TIMEOUTS, shutdown: 1500 } });
  await c.start();
  await c.close();
  assert.equal(quick.killed, false, 'a process still finishing a deposit is not killed');
  const stuck = mockProc({ reply: (m) => stuck.stdout.write(ok(m.id, {})), neverExits: true });
  const d = new router.RouterClient({ bin: 'x', spawn: () => stuck, timeouts: { ...router.TIMEOUTS, shutdown: 200 } });
  await d.start();
  const t0 = Date.now();
  await d.close();
  assert.equal(stuck.killed, true);
  assert.ok(Date.now() - t0 >= 190, 'not before the shutdown time');
  assert.ok(router.TIMEOUTS.shutdown >= 31_000, 'the default is past the 30 s a deposit may take');
});

// ---- 35 -----------------------------------------------------------------------------------------------------------
test('35: a recorded Stay free is honoured, a new lease is not a new session, and route commands run only with a ready Tenjin', () => {
  reset();
  store.updateState((s) => { delete s.money; s.tenjin.status = 'missing'; s.start = { moneyEligible: true }; s.lease = { holder: 'a', heartbeat: new Date().toISOString() }; });
  assert.ok(work.askFirst(store.loadState(), 'daily_search'));
  assert.equal(runJobs(home, ['money', 'pick', 'none']).code, 0);
  store.updateState((s) => { s.lease = { holder: 'b', heartbeat: new Date().toISOString() }; });
  assert.equal(work.askFirst(store.loadState(), 'daily_search'), null);
  // J route and J contacts route do nothing without a ready Tenjin
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'e', place: 'x' } })]);
  for (const c of [['route'], ['contacts', 'route', 'k']]) {
    const r = runJobs(home, c);
    assert.equal(r.code, 4, c.join(' '));
    assert.equal(r.json.ran, false);
    assert.match(r.json.next, /nothing was sent to the router/);
  }
  // outdated: nothing paid; the outdated line only for a person whose picked feature it stops
  const dir = path.join(home, '.local', 'bin');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tenjin'), '#!/bin/sh\ncase "$1" in --version) echo "0.0.1";; *) exit 1;; esac\n', { mode: 0o755 });
  try {
    const free = runJobs(home, ['route']);
    assert.equal(free.json.tenjin, 'outdated');
    assert.equal(free.json.hint, null, 'Stay free: nothing it stops');
    store.updateState((s) => { s.money = { ...s.money, answer: 'pick', features: ['sources'] }; });
    assert.match(runJobs(home, ['route']).json.hint, /out of date/);
  } finally { fs.rmSync(path.join(dir, 'tenjin'), { force: true }); }
});

// ---- 36 -----------------------------------------------------------------------------------------------------------
test('36: output split in the middle of a character stays whole', async () => {
  const spec = { status: 'spec', name: 'Zürich Labs' };
  const proc = mockProc({ reply: (m, p) => {
    if (m.method === 'initialize') { p.stdout.write(ok(m.id, {})); return; }
    const bytes = Buffer.from(ok(m.id, spec));
    const cut = bytes.indexOf(0xc3) + 1; // between the two bytes of the u with a diaeresis
    p.stdout.write(bytes.subarray(0, cut));
    setTimeout(() => p.stdout.write(bytes.subarray(cut)), 20);
  } });
  const c = new router.RouterClient({ bin: 'x', spawn: () => proc, timeouts: { ...router.TIMEOUTS, shutdown: 300 } });
  await c.start();
  const r = await c.request({ query: 'q' }, 2000);
  assert.equal(r.name, 'Zürich Labs');
  await c.close();
});

// ---- 37 ---------------------------------------------------------------------------------------------------------
test('37: a paid answer that is still running is collected with the free job check', async () => {
  const J = FX['job-postings'];
  const f = fake({ answers: [{ ...J.step1.json, __text: J.step1.text }, { ...env('job-postings'), status: 'running', job: 'job-9' }, env('job-postings')] });
  const [r] = await router.runRound([need], { client: client(f, { collect: 2000, poll: 10 }) });
  assert.equal(r.ok, true, JSON.stringify(r));
  const calls = f.log().filter((l) => l.call).map((l) => l.call);
  assert.deepEqual(calls.at(-1), { job: 'job-9' });
});

// ---- 56 ---------------------------------------------------------------------------------------------------------
test('56: after tenjin mcp exits, the next calls fail at once instead of waiting out a timeout', async () => {
  const proc = mockProc({ reply: (m, p) => { if (m.method === 'initialize') p.stdout.write(ok(m.id, {})); } });
  const c = new router.RouterClient({ bin: 'x', spawn: () => proc, timeouts: { ...router.TIMEOUTS, shutdown: 300 } });
  await c.start();
  proc.emit('exit', 1);
  const t0 = Date.now();
  await assert.rejects(c.request({ query: 'q' }, 30_000), /exited/);
  assert.ok(Date.now() - t0 < 500);
});

// ---- the paid read of a posting ------------------------------------------------------------------------------------------------
const HELD = 'posting not read';
const calls = (f) => f.log().filter((l) => l.call).map((l) => l.call);
const heldJob = (n) => { const j = mkJob({ key: `https://jobs.example-board.test/view/${n}`, ats: null, status: 'reviewed', mark: 'fit', fit: 90, placeFit: 'yes', desc: 'a snippet', warnings: [HELD], holdWarnings: [HELD] }); j.hash = dedupe.contentHash(j); j.reviewedHash = j.hash; return j; };
const contents = (id, results) => [{ status: 'spec', id, cost: ['provider price 0.001 USD'], __text: 'Exa contents\nRequest: POST https://api.exa.ai/contents\nInputs:\n- urls (array, required); one link\n- text (boolean)\n' }, { status: 'fulfilled', supplier: 'api.exa.ai', cost: ['provider price 0.001 USD'], result: JSON.stringify({ results }) }];
test('60: a job held as not read gets one paid read of its link, once: the new text, no hold, due again, and a second round pays nothing', async () => {
  const j = heldJob(60);
  reset([j]);
  const f = fake({ answers: contents('p60', [{ url: j.url, title: 'T', text: 'The whole posting, much longer than the snippet.' }]) });
  const log = await routed.routedRounds({ profile: prof, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.ok(log.some((l) => l.need === 'posting_read' && l.ok), JSON.stringify(log));
  assert.deepEqual(calls(f).find((c) => c.input).input, { urls: [j.url], text: true });
  const got = store.loadState().jobs[j.key];
  assert.equal(got.desc, 'The whole posting, much longer than the snippet.');
  assert.equal(got.holdWarnings, undefined);
  assert.deepEqual(got.warnings, []);
  assert.equal(got.placeFit, undefined);
  assert.equal(store.reviewStale(got), true, 'due for a judgment again');
  assert.equal(store.loadState().paidCalls.filter((c) => c.need === 'posting_read').reduce((n, c) => n + c.n, 0), 1);
  store.updateState((st) => { st.jobs[j.key].holdWarnings = [HELD]; st.jobs[j.key].warnings = [HELD]; });
  const g = fake({ answers: [] });
  await routed.routedRounds({ profile: prof, fetch: fakeFetch({}), client: client(g), now: NOW + 1000 });
  assert.equal(calls(g).length, 0, 'tried once, also when the new text gets the hold again');
});

test('61: with paid sources off, a held job is not read', async () => {
  const j = heldJob(61);
  reset([j]);
  store.updateState((st) => { st.money = { answer: 'pick', features: [] }; });
  const f = fake({ answers: [] });
  const log = await routed.routedRounds({ profile: prof, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.equal(log[0].status, 'sources_off');
  assert.equal(calls(f).length, 0);
});

test('62: a read that fails or returns no text leaves the text and the hold as they were, and the job counts as tried', async () => {
  const a = heldJob(62);
  const b = heldJob(63);
  reset([a]);
  await routed.routedRounds({ profile: prof, fetch: fakeFetch({}), client: client(fake({ answers: [contents('p62', [])[0], { status: 'failed', reason: 'the provider failed' }] })), now: NOW });
  let got = store.loadState().jobs[a.key];
  assert.equal(got.desc, 'a snippet');
  assert.deepEqual(got.holdWarnings, [HELD]);
  assert.equal(got.routedTried.posting_read, true);
  reset([b]);
  await routed.routedRounds({ profile: prof, fetch: fakeFetch({}), client: client(fake({ answers: contents('p63', [{ url: b.url, text: '' }]) })), now: NOW });
  got = store.loadState().jobs[b.key];
  assert.equal(got.desc, 'a snippet');
  assert.deepEqual(got.holdWarnings, [HELD]);
  assert.equal(got.routedTried.posting_read, true);
});

// ---- J route --read: the same paid read, for one job, for the reader that could not read the page free -------------
const readOne = (j, f) => routed.routeRead({ key: j.key, profile: prof, fetch: fakeFetch({}), client: client(f) });
const readCalls = () => store.loadState().paidCalls.filter((c) => c.need === 'posting_read').reduce((n, c) => n + c.n, 0);
test('J route --read with paid sources on makes the one read, stores the text and prints it; a second call spends nothing', async () => {
  const j = heldJob(70);
  reset([j]);
  const f = fake({ answers: contents('p70', [{ url: j.url, title: 'T', text: 'The whole posting, much longer than the snippet.' }]) });
  const r = await readOne(j, f);
  assert.deepEqual(r, { spent: true, text: 'The whole posting, much longer than the snippet.' });
  assert.deepEqual(calls(f).find((c) => c.input).input, { urls: [j.url], text: true });
  const got = store.loadState().jobs[j.key];
  assert.equal(got.desc, r.text);
  assert.equal(got.holdWarnings, undefined);
  assert.equal(got.routedTried.posting_read, true);
  assert.equal(readCalls(), 1);
  const g = fake({ answers: [] });
  const again = await readOne(j, g);
  assert.equal(again.spent, false);
  assert.deepEqual([calls(g).length, readCalls()], [0, 1]);
});

test('J route --read with paid sources off spends nothing', async () => {
  const j = heldJob(71);
  reset([j]);
  store.updateState((st) => { st.money = { answer: 'pick', features: [] }; });
  const f = fake({ answers: [] });
  const r = await readOne(j, f);
  assert.deepEqual([r.spent, r.why, calls(f).length, readCalls()], [false, 'paid sources are off', 0, 0]);
  assert.equal(store.loadState().jobs[j.key].routedTried, undefined);
});

test('J route --read that fails or returns no text prints a line, keeps the text and the hold, and records the try', async () => {
  const a = heldJob(72);
  const b = heldJob(73);
  reset([a]);
  const ra = await readOne(a, fake({ answers: [contents('p72', [])[0], { status: 'failed', reason: 'the provider failed' }] }));
  assert.deepEqual([ra.spent, typeof ra.why, ra.text], [true, 'string', undefined]);
  let got = store.loadState().jobs[a.key];
  assert.deepEqual([got.desc, got.holdWarnings, got.routedTried.posting_read], ['a snippet', [HELD], true]);
  reset([b]);
  const rb = await readOne(b, fake({ answers: contents('p73', [{ url: b.url, text: '' }]) }));
  assert.equal(rb.text, undefined);
  got = store.loadState().jobs[b.key];
  assert.deepEqual([got.desc, got.holdWarnings, got.routedTried.posting_read], ['a snippet', [HELD], true]);
});

// ---- the reader's score after J route --read ---------------------------------------------------------------------
const newJob = (n) => { const j = heldJob(n); j.status = 'new'; delete j.reviewedHash; delete j.mark; delete j.fit; delete j.placeFit; return j; };
const J = (...a) => runJobs(home, a);
const rankAll = (jobs, revs) => JSON.stringify(jobs.map((j) => ({ op: 'rank', key: j.key, fit: 80, line: 'ok', rev: revs[j.key] })));
const show = (jobs) => Object.fromEntries(J('review', 'show', ...jobs.map((j) => j.key)).json.jobs.map((x) => [x.key, x.rev]));
test('the score of a job that the reader read with J route --read is saved by the J ops that follows, with the others of the pack', async () => {
  const jobs = [newJob(80), newJob(81), newJob(82)];
  reset(jobs);
  const revs = show(jobs);
  const r = await readOne(jobs[1], fake({ answers: contents('p81', [{ url: jobs[1].url, title: 'T', text: 'The whole posting, much longer than the snippet.' }]) }));
  assert.equal(r.spent, true);
  const res = J('ops', rankAll(jobs, revs)).json;
  assert.equal(res.ranked, 3, JSON.stringify(res));
  assert.equal(res.superseded, undefined);
  const st = store.loadState();
  for (const j of jobs) assert.equal(st.jobs[j.key].status, 'reviewed');
  assert.equal(st.jobs[jobs[1].key].desc, r.text);
  assert.equal(st.jobs[jobs[1].key].reviewedHash, st.jobs[jobs[1].key].hash);
  assert.equal(store.reviewStale(st.jobs[jobs[1].key]), false, 'no second judgment because of the same read');
});

test('when the read fails or paid sources are off, nothing changes and every score is saved', async () => {
  const jobs = [newJob(83), newJob(84)];
  reset(jobs);
  const revs = show(jobs);
  const r = await readOne(jobs[0], fake({ answers: [contents('p83', [])[0], { status: 'failed', reason: 'the provider failed' }] }));
  assert.equal(r.text, undefined);
  assert.equal(J('ops', rankAll(jobs, revs)).json.ranked, 2);
  const more = [newJob(85)];
  reset(more);
  store.updateState((st) => { st.money = { answer: 'pick', features: [] }; });
  const revs2 = show(more);
  assert.equal((await readOne(more[0], fake({ answers: [] }))).spent, false);
  assert.equal(J('ops', rankAll(more, revs2)).json.ranked, 1);
});

test('a text change by another path after J review show still drops that score, also after a paid read', async () => {
  const jobs = [newJob(86), newJob(87)];
  reset(jobs);
  const revs = show(jobs);
  await readOne(jobs[0], fake({ answers: contents('p86', [{ url: jobs[0].url, title: 'T', text: 'The whole posting, much longer than the snippet.' }]) }));
  store.updateState((st) => { st.jobs[jobs[0].key].desc = 'a sweep changed the text'; st.jobs[jobs[0].key].hash = dedupe.contentHash(st.jobs[jobs[0].key]); st.jobs[jobs[1].key].desc = 'a sweep changed this text'; st.jobs[jobs[1].key].hash = dedupe.contentHash(st.jobs[jobs[1].key]); });
  const res = J('ops', rankAll(jobs, revs)).json;
  assert.deepEqual([...res.superseded].sort(), jobs.map((j) => j.key).sort());
  assert.equal(res.ranked, 0);
});

// ---- the paid commands pay only when due, and only when the request went out ------------------------------------
test('J route --read pays only for a job that waits for a read, and a router that did not start spends nothing and records no try', async () => {
  const plain = mkJob({ key: 'https://jobs.example-board.test/view/90', ats: null, status: 'reviewed', desc: 'read in full' });
  const j = heldJob(91);
  reset([plain, j]);
  const f = fake({ answers: [] });
  assert.deepEqual([(await readOne(plain, f)).spent, calls(f).length], [false, 0]);
  const bad = new router.RouterClient({ bin: path.join(os.tmpdir(), 'no-such-tenjin-bin'), timeouts: { ...router.TIMEOUTS, shutdown: 300 } });
  const r = await routed.routeRead({ key: j.key, profile: prof, fetch: fakeFetch({}), client: bad });
  assert.equal(r.spent, false);
  assert.equal(store.loadState().jobs[j.key].routedTried, undefined);
});

test('J route --page pays only for a job whose lookup is due, and a router that did not start spends nothing', async () => {
  const ok = mkJob({ key: 'https://jobs.example-board.test/view/92', status: 'shortlisted', company: 'Acme', title: 'Eng' });
  const due = mkJob({ key: 'https://jobs.example-board.test/view/93', status: 'shortlisted', company: 'Acme', title: 'Eng', lookup: { kind: 'login', at: new Date(NOW).toISOString() } });
  reset([ok, due]);
  const f = fake({ answers: [] });
  assert.deepEqual([(await routed.routePage({ key: ok.key, client: client(f) })).spent, calls(f).length], [false, 0]);
  const bad = new router.RouterClient({ bin: path.join(os.tmpdir(), 'no-such-tenjin-bin'), timeouts: { ...router.TIMEOUTS, shutdown: 300 } });
  assert.equal((await routed.routePage({ key: due.key, client: bad })).spent, false);
  assert.equal(store.loadState().jobs[due.key].routedTried, undefined);
});

// ---- 59 ---------------------------------------------------------------------------------------------------------
test('59: the price of a paid search is the range of the four search tools, with no count of searches', () => {
  assert.deepEqual(prices.searchRange(), [0.2, 0.4]);
  assert.equal(prices.searchText(), '0.2¢ to 0.4¢');
  assert.match(prices.paceText('weekly'), /Each paid search costs about 0\.2¢ to 0\.4¢\. A search round happens once a week/);
  assert.equal(prices.searchCostCents([{ tool: 'exa-search', paid: true }, { tool: 'anyapi-x-search', paid: true }, { tool: 'exa-search', paid: false }]), 0.6, 'only the searches that were paid count');
  const g = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'graph.json'), 'utf8'));
  assert.equal(JSON.stringify(g).includes('variantsPerRound'), false);
  for (const t of Object.values(g.rows.tools)) assert.ok(g.prices.needs[{ web_search: 'board_search' }[t.kind] || t.kind], `${t.kind} has a price`);
});

