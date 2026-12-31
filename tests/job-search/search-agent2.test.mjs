import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeFetch, fixture, mkJob, runJobs, tmpHome } from './helpers/env.mjs';

// The agent path, fix round 1: the end of a round, the other sources, the paid searches in detail, the hand-in refusals and the facts.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ss = await import(`${S}searchstate.mjs`);
const paid = await import(`${S}paid.mjs`);
const router = await import(`${S}router.mjs`);
const dedupe = await import(`${S}dedupe.mjs`);
const NOW = Date.parse('2026-12-01T10:00:00Z');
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
const jsearchRun = () => ({ ...JS.step2.envelope, result: JSON.stringify(JS.step2.envelope.result) });
const jsearchSpec = (id) => ({ ...JS.step1.json, id, __text: JS.step1.text });
const entry = (tool, query, extra = {}) => ({ tool, input: { query, ...extra } });
const E = (list) => paid.validatePaidFile(list).entries;
const job = (over = {}) => mkJob({ status: 'new', hash: 'h', ...over });
const posting = (n, over = {}) => ({ title: `Backend Engineer ${n}`, employer: `Co ${n}`, city: 'Toronto', region: '', country: 'CA', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: [{ url: `https://example-jobs.test/${n}`, publisher: 'x' }], description: 'Go services.', sourceUrl: `https://example-jobs.test/${n}`, ...over });
const doc = (postings, over = {}) => ({ need: 'job_postings', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, postings, ...over });

// ---- A4, A5, A7, A11: the paid searches --------------------------------------------------------------------------------------

test('after a needs_approval the rest of the file is not sent; a 429 after a payment is not sent again', async () => {
  reset();
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000101'), { status: 'needs_approval', reason: 'the limit of the person is reached' }] });
  const res = await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'a jobs'), entry('openwebninja-jsearch', 'b jobs'), entry('exa-search', 'c')]), profile, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.deepEqual(res.map((r) => r.status), ['needs_approval', 'not_run', 'not_run', 'not_run', 'not_run']); // the two twins too
  assert.equal(f.calls().length, 2, 'one spec and one run, nothing more');
  reset();
  const paid429 = { status: 'failed', reason: 'the provider answered 429: too many requests; the signed payment already left the wallet', settlement: 'unknown' };
  const g = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000102'), paid429, jsearchSpec('00000000-0000-4000-8000-000000000103'), jsearchRun()] });
  const [r] = await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'a jobs')]), profile, fetch: fakeFetch({}), client: client(g), now: NOW });
  assert.equal(r.status, 'held');
  assert.equal(g.calls().filter((c) => c.id === '00000000-0000-4000-8000-000000000102').length, 1, 'no second payment');
  assert.equal(g.calls().filter((c) => c.tool === 'openwebninja-jsearch').length, 1, 'the search is not asked for again: the call that follows is its LinkedIn twin');
});

test('a state write that fails after a payment: the answer is ingested one time, the side file is cleared, and the next run ingests nothing and keeps `new`', async () => {
  reset();
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000121'), jsearchRun()] });
  const side = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'paid-kept.json');
  fs.rmSync(side, { force: true });
  const failing = () => { throw new Error('state lock timeout'); };
  const res = await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'a jobs')]), profile, fetch: fakeFetch({}), client: client(f), now: NOW, update: failing });
  assert.equal(res[0].status, 'ok', 'the run itself went on');
  assert.ok(res[0].new > 0);
  const jobs = Object.keys(store.loadState().jobs).length;
  assert.equal(fs.existsSync(side), false, 'its own ingest cleared the mark beside the state');
  const done = await paid.recoverPaid({ profile, fetch: fakeFetch({}), now: NOW });
  assert.deepEqual(done, [], 'nothing is ingested a second time');
  assert.equal(store.loadState().search.history[0].new, res[0].new, 'the history keeps its new count');
  assert.equal(Object.keys(store.loadState().jobs).length, jobs);
});

test('a mark that a crashed run left beside the state is ingested one time at the next start, and a second start finds nothing', async () => {
  reset();
  const read = (await import(`${S}reader.mjs`)).readResult('job_postings', JS.step2.envelope.result, {});
  const id = store.updateState((st) => ss.startSearch(st, { kind: 'paid', input: { tool: 'openwebninja-jsearch', query: 'a' }, now: NOW }));
  const kept = path.join(home, 'raw.json');
  fs.writeFileSync(kept, '{}');
  const side = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'paid-kept.json');
  fs.mkdirSync(path.dirname(side), { recursive: true });
  fs.writeFileSync(side, JSON.stringify([{ at: new Date(NOW).toISOString(), kind: 'job_postings', searchId: id, windowDays: 30, ingest: { need: 'job_postings', query: { role: 'b', place: '', remote: false, since: null }, status: 'fulfilled', fullResultPath: kept, cost: null, ...read.ingest } }]));
  const first = await paid.recoverPaid({ profile, fetch: fakeFetch({}), now: NOW });
  assert.deepEqual(first.map((d) => d.status), ['recovered']);
  const n = Object.keys(store.loadState().jobs).length;
  assert.ok(n > 0);
  assert.deepEqual(await paid.recoverPaid({ profile, fetch: fakeFetch({}), now: NOW }), []);
  assert.equal(Object.keys(store.loadState().jobs).length, n);
  assert.equal(fs.existsSync(side), false);
});

// ---- A6, A8, B5, B6: the hand-in -----------------------------------------------------------------------------------------------

test('a refused hand-in names each fault; post_review and a missing query are accepted; remote null is false, a null place is none; a refused slice leaves no history entry', async () => {
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const bad = path.join(h, 'bad.json');
  fs.writeFileSync(bad, JSON.stringify(doc([posting(1, { title: '', remote: 'x' }), posting(2, { city: 5 })])));
  const r = runJobs(h, ['ingest', bad, '--slice', 'x'], { offline: true });
  const text = JSON.stringify(r.json);
  assert.match(text, /posting 0: title and employer are required/);
  assert.match(text, /posting 0: remote must be true or false/);
  assert.match(text, /posting 1: city must be a string/, 'the second posting is named too');
  assert.equal(runJobs(h, ['search', 'facts']).json.history.length, 0, 'a refused slice adds no entry');
  const ok = path.join(h, 'ok.json');
  fs.writeFileSync(ok, JSON.stringify({ need: 'job_postings', status: 'fulfilled', postings: [posting(3, { remote: null })] }));
  const r2 = runJobs(h, ['ingest', ok, '--slice', 'null remote and no query'], { offline: true });
  assert.equal(r2.code, 0, r2.stdout);
  assert.equal(r2.json.added, 1);
  const nullPlace = path.join(h, 'null-place.json');
  fs.writeFileSync(nullPlace, JSON.stringify(doc([posting(4)], { query: { role: 'b', place: null, remote: true, since: null } })));
  const r4 = runJobs(h, ['ingest', nullPlace, '--slice', 'null place'], { offline: true });
  assert.equal(r4.json.added, 1, 'a null place in the query is a place left out');
  const other = path.join(h, 'other.json');
  fs.writeFileSync(other, JSON.stringify({ need: 'careers_page', jobKey: 'k', careersUrl: 'https://x.test', status: 'fulfilled', boardLinks: [], otherLinks: [], listings: [], signIn: false }));
  const r3 = runJobs(h, ['ingest', other, '--slice', 'x'], { offline: true });
  assert.equal(r3.code, 2);
  assert.match(r3.json.error, /--slice goes with a hand-in of postings/);
});

// ---- fix round 3 ------------------------------------------------------------------------------------------------------------------

test('after a slice hands in ranks for some of its jobs, the next --groups hands out only the jobs with no rank, and a judged job whose text changed comes back as review_due', () => {
  reset();
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const file = path.join(h, '.tenjin-skills', 'job-search', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const keys = Array.from({ length: 6 }, (_, i) => `https://example-jobs.test/r${i}`);
  keys.forEach((k, i) => { st.jobs[k] = job({ key: k, title: `R ${i}`, foundBy: 's1', desc: `Build thing ${i}.` }); });
  fs.writeFileSync(file, JSON.stringify(st));
  const handed = (...a) => runJobs(h, ['work', '--groups', path.join(h, 'g'), ...a], { offline: true }).json.groups.flatMap((g) => JSON.parse(fs.readFileSync(g.path, 'utf8')));
  assert.deepEqual(handed().sort(), keys);
  const shown = runJobs(h, ['review', 'show', ...keys.slice(0, 4)]).json;
  const ranks = shown.jobs.slice(0, 3).map((j) => ({ op: 'rank', key: j.key, rev: j.rev, fit: 100, action: 'send', line: 'ok', contactTitles: ['Head of Design'] }));
  const rf = path.join(h, 'ranks.json');
  fs.writeFileSync(rf, JSON.stringify(ranks));
  assert.equal(runJobs(h, ['ops', rf]).code, 0);
  assert.deepEqual(handed().sort(), keys.slice(3), 'the judged jobs at the same text are not handed out again, the fourth was read and not ranked');
  store.updateState((s) => { dedupe.mergeJobs(s, [{ ...s.jobs[keys[0]], url: keys[0], desc: 'Build thing 0. Pay: $100,000.' }], new Date().toISOString()); });
  const wl = runJobs(h, ['work', '--groups', path.join(h, 'g2')], { offline: true }).json;
  assert.ok(wl.groups.flatMap((g) => JSON.parse(fs.readFileSync(g.path, 'utf8'))).includes(keys[0]), 'the changed text is judged again');
});
