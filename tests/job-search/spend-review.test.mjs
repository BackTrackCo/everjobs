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
const paid = await import(`${S}paid.mjs`);
const dedupe = await import(`${S}dedupe.mjs`);
const NOW = Date.parse('2026-11-24T20:00:00Z');
const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');
const FX = Object.fromEntries(['job-postings', 'x-posts', 'exa-search'].map((n) => [n, fixture(`router/${n}.json`)]));
const reset = (jobs = []) => { fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'run'), { recursive: true, force: true }); store.updateState((s) => { Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] } }); for (const j of jobs) s.jobs[j.key] = j; }); };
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
test('31: a paid result is kept the moment it arrives and ingested at once', async () => {
  reset();
  const J = FX['job-postings'];
  const f = fake({ answers: [{ ...J.step1.json, __text: J.step1.text }, env('job-postings'), sp('exa-search'), env('exa-search')] });
  const v = paid.validatePaidFile([{ tool: 'openwebninja-jsearch', input: { query: 'software engineer jobs in new york city' } }, { tool: 'exa-search', input: { host: 'boards', query: 'software engineer New York' } }]);
  const seen = [];
  const watch = setInterval(() => { const p = (store.loadState().routed.pendingIngest || []).length; if (p) seen.push(p); }, 1);
  await paid.runPaid({ entries: v.entries, profile: prof, fetch: fakeFetch({}), client: client(f), now: NOW });
  clearInterval(watch);
  assert.deepEqual(store.loadState().routed.pendingIngest, [], 'ingested results leave the kept list');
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

// ---- 37 ---------------------------------------------------------------------------------------------------------
test('37: a paid answer that is still running is collected with the free job check', async () => {
  const J = FX['job-postings'];
  const f = fake({ answers: [{ ...J.step1.json, __text: J.step1.text }, { ...env('job-postings'), status: 'running', job: 'job-9' }, env('job-postings')] });
  const [r] = await router.runRound([need], { client: client(f, { collect: 2000, poll: 10 }) });
  assert.equal(r.ok, true, JSON.stringify(r));
  const calls = f.log().filter((l) => l.call).map((l) => l.call);
  assert.deepEqual(calls.at(-1), { job: 'job-9' });
});

// ---- the paid read of a posting ------------------------------------------------------------------------------------------------
const HELD = 'posting not read'; // the reader's own
const FEE = 'Application fee requested'; // from the live page
const calls = (f) => f.log().filter((l) => l.call).map((l) => l.call);
const heldJob = (n) => { const j = mkJob({ key: `https://jobs.example-board.test/view/${n}`, ats: null, status: 'reviewed', mark: 'fit', fit: 90, action: 'send', desc: 'a snippet', warnings: [FEE], holdWarnings: [FEE], readHolds: [HELD] }); j.hash = dedupe.contentHash(j); j.reviewedHash = j.hash; j.reviewRead = { wants: null, at: new Date(NOW).toISOString() }; return j; };
const contents = (id, results) => [{ status: 'spec', id, cost: ['provider price 0.001 USD'], __text: 'Exa contents\nRequest: POST https://api.exa.ai/contents\nInputs:\n- urls (array, required); one link\n- text (boolean)\n' }, { status: 'fulfilled', supplier: 'api.exa.ai', cost: ['provider price 0.001 USD'], result: JSON.stringify({ results }) }];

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
  assert.deepEqual(store.holdsOf(got), [FEE], 'the new text ends the hold of the reader that lacked it, and no other');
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

// ---- the reader's score after J route --read ---------------------------------------------------------------------
// A new job as the reader meets it: no hold warning yet (the reader adds it only after `J route --read` printed no posting), handed out by `J review show`.
const J = (...a) => runJobs(home, a);
const show = (jobs) => Object.fromEntries(J('review', 'show', ...jobs.map((j) => j.key)).json.jobs.map((x) => [x.key, x.rev]));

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
