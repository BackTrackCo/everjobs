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
const work = await import(`${S}work.mjs`);
const ss = await import(`${S}searchstate.mjs`);
const paid = await import(`${S}paid.mjs`);
const router = await import(`${S}router.mjs`);
const ing = await import(`${S}ingest.mjs`);
const bs = await import(`${S}boardsearch.mjs`);
const dedupe = await import(`${S}dedupe.mjs`);
const report = await import(`${S}report.mjs`);

const NOW = Date.parse('2026-12-01T10:00:00Z');
const DAY = 86400000;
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
const spec = (id, host) => ({ status: 'spec', id, nextStep: `Call request({id: "${id}"})`, cost: ['provider price 0 USD'], __text: `Tool\nRequest: POST https://${host}/x\nInputs:\n- query (string, required); the query\n` });
const jsearchRun = () => ({ ...JS.step2.envelope, result: JSON.stringify(JS.step2.envelope.result) });
const jsearchSpec = (id) => ({ ...JS.step1.json, id, __text: JS.step1.text });
const entry = (tool, query, extra = {}) => ({ tool, input: { query, ...extra } });
const E = (list) => paid.validatePaidFile(list).entries;
const job = (over = {}) => mkJob({ status: 'new', hash: 'h', ...over });
const rule = (value) => ({ rules: [{ id: 'r1', effect: 'period_max', value }], lessons: [] });
const posting = (n, over = {}) => ({ title: `Backend Engineer ${n}`, employer: `Co ${n}`, city: 'Toronto', region: '', country: 'CA', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: [{ url: `https://example-jobs.test/${n}`, publisher: 'x' }], description: 'Go services.', sourceUrl: `https://example-jobs.test/${n}`, ...over });
const doc = (postings, over = {}) => ({ need: 'job_postings', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, postings, ...over });

// ---- A1: the end of a round is a record the parent writes ---------------------------------------------------------------
test('J yc and J hn --words do not close the plan item; J search round --done does, and the first period reads that record', () => {
  const h = tmpHome();
  store.updateState((s) => { s.money = { answer: 'pick', features: ['sources'] }; });
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' }, yc: false })]);
  const item = () => runJobs(h, ['work'], { offline: true }).json.items.find((i) => i.reason === 'search_due');
  assert.equal(item().title, 'Plan the search round');
  runJobs(h, ['yc', '--budget', '1'], { offline: true });
  runJobs(h, ['hn', '--words', 'go'], { offline: true });
  assert.equal(item().need, 20, 'single searches leave the item due and the need as it was');
  assert.equal(runJobs(h, ['search', 'round']).code, 2, 'the end of a round needs --done');
  const r = runJobs(h, ['search', 'round', '--done', '--waves', '3']);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.round.waves, 3);
  assert.equal(item(), undefined, 'the round ended in this period');
  assert.equal(runJobs(h, ['search', 'round', '--done', '--waves', 'x']).code, 2);
});

test('the lines of J start status and J tenjin no longer send the parent to J route as a search', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'scripts', 'jobs.mjs'), 'utf8');
  assert.doesNotMatch(src, /routed search \(J route|Run routed searches \(J route/);
  assert.match(src, /plan the search round \(J search facts\)/);
});

// ---- A3 and B2: the facts, the backlog -------------------------------------------------------------------------
test('the facts count the jobs that wait as one number, show one short line for the same search in a period, and the commands of the finder\'s number are gone', () => {
  reset();
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const mk = (n, over) => job({ key: `https://example-jobs.test/${n}`, title: `Job ${n}`, foundBy: 's1', ...over });
  const jobs = [mk(1), mk(2), mk(3), mk(4, { status: 'reviewed', reviewedHash: 'h' }), mk(5, { reviewedHash: 'h' }), mk(6, { foundBy: undefined })];
  const file = path.join(h, '.tenjin-skills', 'job-search', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const j of jobs) st.jobs[j.key] = j;
  st.search.history = [{ id: 's1', kind: 'sweep', input: { words: { title: ['engineer'], place: ['toronto'] } }, at: new Date().toISOString(), found: 5, new: 5 }, { id: 's2', kind: 'sweep', input: { words: { title: ['engineer'], place: ['toronto'] } }, at: new Date().toISOString(), found: 0, new: 0 }];
  fs.writeFileSync(file, JSON.stringify(st));
  const f = runJobs(h, ['search', 'facts']).json;
  assert.equal(f.counts.awaitingCheck, 4, 'the new jobs that no judgment covers at their text');
  assert.equal(f.history.length, 1, 'the same search in one period is one line');
  assert.deepEqual([f.history[0].runs, f.history[0].found, f.history[0].marked], [2, 5, undefined]);
  assert.equal(typeof f.history[0].input, 'string');
  assert.match(f.paid.price['exa-search'], /¢$/);
});

test('the report names the jobs that wait for a read and the paid searches of the period with their cost', () => {
  reset([job({ key: 'https://example-jobs.test/1', foundBy: 's1' })]);
  store.updateState((s) => { s.search.history.push({ id: 's1', kind: 'paid', input: { tool: 'exa-search', query: 'a' }, tool: 'exa-search', at: new Date(NOW).toISOString(), found: 1, new: 1, paid: true, status: 'ok' }); });
  const short = () => report.renderReport(store.loadState(), empty, { now: NOW, profile, short: true });
  const text = short();
  assert.match(text, /^0 new jobs;/m, 'a job that no reader judged is no new job yet');
  assert.match(text, /1 job waits for a read\./);
  assert.match(text, /1 paid search in this period, about 0\.4¢/);
  store.updateState((s) => { ss.endRound(s, { now: NOW }); });
  assert.match(short(), /^1 more job found and not read yet\./m, 'after the round it waits for a later one');
});

// ---- B4: a sweep of named companies reads those boards only --------------------------------------------------------------------
test('a sweep with only: the boards of the named companies, no index read, no other board', async () => {
  reset();
  const gh = fixture('greenhouse-figma.json');
  const f = fakeFetch({ 'https://boards-api.greenhouse.io/v1/boards/figma/jobs': gh });
  const words = { title: ['account executive'], place: [], remote: false };
  const part = [];
  const p = await bs.runBoxSweep({ state: store.loadState(), profile, overlay: empty, words, fetch: f, only: [{ ats: 'greenhouse', token: 'figma', region: 'us', name: 'Figma', from: 'model' }], onBatch: (x) => { part.push(x); } });
  assert.equal(p.boardsAsked, 1);
  assert.equal(p.boardsRead, 1);
  assert.ok(p.jobs.length > 0);
  assert.ok(f.calls.every((u) => u.includes('/boards/figma/')), `only the named board was read: ${f.calls.join(' ')}`);
});

// ---- A4, A5, A7, A11: the paid searches --------------------------------------------------------------------------------------
test('a paid 404 holds the rest of that kind as not run, with nothing paid, and spentThisPeriod counts only what was sent', async () => {
  reset();
  const no404 = { status: 'failed', reason: 'the seller answered 404 on a search', cost: ['provider price 0.004 USD'] };
  const f = fake({ answers: [spec('00000000-0000-4000-8000-0000000000d1', 'api.exa.ai'), no404] });
  const res = await paid.runPaid({ entries: E([entry('exa-search', 'a'), entry('exa-search', 'b'), entry('exa-search', 'c')]), profile, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.deepEqual(res.map((r) => r.status), ['held', 'not_run', 'not_run']);
  assert.equal(f.calls().filter((c) => c.id).length, 1, 'one run was sent');
  const h = store.loadState().search.history;
  assert.deepEqual(h.map((e) => e.paid), [true, false, false]);
  assert.equal(ss.searchFacts(store.loadState(), profile, empty, NOW).paid.spentThisPeriod.searches, 1);
});

test('a held paid search stays in the report after a good run of another search of the same kind, and a good run of the same search clears it', async () => {
  reset();
  const bad = { status: 'failed', reason: 'upstream answered http 502', cost: ['provider price 0.003 USD'] };
  const q1 = [entry('openwebninja-jsearch', 'backend engineer jobs in toronto')];
  const f1 = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000e1'), bad] });
  await paid.runPaid({ entries: E(q1), profile, fetch: fakeFetch({}), client: client(f1), now: NOW });
  const f2 = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000e2'), jsearchRun()] });
  await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'backend engineer jobs in ottawa')]), profile, fetch: fakeFetch({}), client: client(f2), now: NOW });
  assert.equal(store.loadState().held.filter((h) => h.search === 's1').length, 1, 'another search does not clear it');
  const f3 = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000e3'), jsearchRun()] });
  await paid.runPaid({ entries: E(q1), profile, fetch: fakeFetch({}), client: client(f3), now: NOW + 1000 });
  assert.equal(store.loadState().held.filter((h) => h.search === 's1').length, 0, 'the same search, run well, clears it');
});

test('a repeated paid search reads only what is new: its look-back starts at its last good run, one day at least; a given days is kept', async () => {
  reset();
  const f1 = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000f1'), jsearchRun()] });
  await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'backend engineer jobs in toronto')]), profile, fetch: fakeFetch({}), client: client(f1), now: NOW - 3 * DAY });
  assert.equal(store.loadState().search.history[0].input.days, 30, 'the first run looks back a month');
  const f2 = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000f2'), jsearchRun()] });
  await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'Backend Engineer jobs in Toronto')]), profile, fetch: fakeFetch({}), client: client(f2), now: NOW });
  assert.equal(store.loadState().search.history[1].input.days, 4, 'from one day before the last good run');
  assert.equal(f2.calls().filter((c) => c.id)[0].input.date_posted, 'week');
  const f3 = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-0000000000f3'), jsearchRun()] });
  await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'backend engineer jobs in toronto', { days: 20 })]), profile, fetch: fakeFetch({}), client: client(f3), now: NOW + 1000 });
  assert.equal(store.loadState().search.history[2].input.days, 20);
});

test('after a needs_approval the rest of the file is not sent; a 429 after a payment is not sent again', async () => {
  reset();
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000101'), { status: 'needs_approval', reason: 'the limit of the person is reached' }] });
  const res = await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'a jobs'), entry('openwebninja-jsearch', 'b jobs'), entry('exa-search', 'c')]), profile, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.deepEqual(res.map((r) => r.status), ['needs_approval', 'not_run', 'not_run']);
  assert.equal(f.calls().length, 2, 'one spec and one run, nothing more');
  reset();
  const paid429 = { status: 'failed', reason: 'the provider answered 429: too many requests; the signed payment already left the wallet', settlement: 'unknown' };
  const g = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000102'), paid429, jsearchSpec('00000000-0000-4000-8000-000000000103'), jsearchRun()] });
  const [r] = await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'a jobs')]), profile, fetch: fakeFetch({}), client: client(g), now: NOW });
  assert.equal(r.status, 'held');
  assert.equal(g.calls().filter((c) => c.id).length, 1, 'no second payment');
});

test('the router lock is released before the ingest: the payments are done when the ingest starts', async () => {
  reset();
  const lockFile = path.join(home, 'order.lock');
  fs.rmSync(lockFile, { force: true });
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000111'), jsearchRun()] });
  let lockedDuringFetch = null;
  const spyFetch = async (u) => { if (lockedDuringFetch === null) lockedDuringFetch = fs.existsSync(lockFile); return { ok: false, status: 404, url: u, text: async () => '', json: async () => ({}) }; };
  await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'a jobs')]), profile, fetch: spyFetch, client: client(f), now: NOW, lock: { lockFile, timeoutMs: 500, pollMs: 10, staleMs: 600000 } });
  assert.equal(lockedDuringFetch === true, false, 'no lock file while the ingest reads boards');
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
test('the expanded links of an X post are kept on the post', async () => {
  reset();
  const out = await ing.ingest({ obj: { need: 'web_search', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, results: [{ url: 'https://x.com/acme/status/1', title: '', snippet: 'We are hiring, apply: https://t.co/abc', author: 'acme', links: ['https://jobs.lever.co/acme/abc-1'] }] }, state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({}), now: NOW });
  assert.equal(out.posts, 1);
  assert.deepEqual(store.loadState().posts[0].links, ['https://jobs.lever.co/acme/abc-1']);
});

test('a refused hand-in names each fault; post_review and a missing query are accepted; remote null is false; a refused slice leaves no history entry', async () => {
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
  const other = path.join(h, 'other.json');
  fs.writeFileSync(other, JSON.stringify({ need: 'careers_page', jobKey: 'k', careersUrl: 'https://x.test', status: 'fulfilled', boardLinks: [], otherLinks: [], listings: [], signIn: false }));
  const r3 = runJobs(h, ['ingest', other, '--slice', 'x'], { offline: true });
  assert.equal(r3.code, 2);
  assert.match(r3.json.error, /--slice goes with a hand-in of postings/);
});

test('a posting that is not added gets its reason in the output', async () => {
  reset();
  const out = await ing.ingest({ obj: doc([posting(4, { applyLinks: [{ url: 'https://boards.greenhouse.io/acme/jobs/999', publisher: 'greenhouse' }], sourceUrl: 'https://boards.greenhouse.io/acme/jobs/999' })]), state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({ 'https://boards-api.greenhouse.io/v1/boards/acme/jobs': fixture('greenhouse-figma.json') }), now: NOW });
  assert.equal(out.added, 0);
  assert.equal(out.refused.length, 1);
  assert.match(out.refused[0].why, /not on its board greenhouse:acme any more/);
});

test('a job from a post keeps the search id of its post', async () => {
  reset();
  const url = 'hn:900';
  store.updateState((s) => { s.posts = [{ url, source: 'hn', status: 'new', text: 'Acme is hiring a backend engineer in Toronto', author: 'a', postedAt: null, foundBy: 's7' }]; });
  await ing.ingest({ obj: { need: 'hn_hiring_posts', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, batch: [url], outcomes: [{ url, outcome: 'job', fit: 60, why: 'a fit' }], postings: [posting(5, { sourceUrl: url, applyLinks: [{ url: 'https://example-jobs.test/5', publisher: '' }] })] }, state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({}), now: NOW });
  const j = Object.values(store.loadState().jobs).find((x) => x.company === 'Co 5');
  assert.equal(j.foundBy, 's7');
});

test('J review show takes the keys as arguments, a JSON list or a file', () => {
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const file = path.join(h, '.tenjin-skills', 'job-search', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const a = job({ key: 'https://example-jobs.test/a' });
  st.jobs[a.key] = a;
  fs.writeFileSync(file, JSON.stringify(st));
  const kf = path.join(h, 'keys.json');
  fs.writeFileSync(kf, JSON.stringify([a.key]));
  for (const args of [[a.key], [JSON.stringify([a.key])], ['--file', kf]]) {
    const r = runJobs(h, ['review', 'show', ...args]);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.json.jobs[0].key, a.key);
  }
});

// ---- fix round 2 ------------------------------------------------------------------------------------------------------------------
test('a round that ends in a later period clears the held line of a paid search, one of the same period leaves it', async () => {
  reset();
  store.updateState((s) => { s.held.push({ reason: 'source_empty', detail: 'paid search s1: failed: 502', search: 's1', sig: 'x', at: new Date(NOW).toISOString() }); });
  store.updateState((s) => ss.endRound(s, { now: NOW, frequency: 'daily' }));
  assert.ok(store.loadState().held.some((h) => h.search === 's1'), 'a round of the same period leaves it');
  store.updateState((s) => ss.endRound(s, { now: NOW + 2 * DAY, frequency: 'daily' }));
  assert.equal(store.loadState().held.some((h) => h.search === 's1'), false, 'a round of a later period clears it');
});

test('a paid search with another country or remote flag is not a repeat of an earlier one', async () => {
  reset();
  const f1 = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000201'), jsearchRun()] });
  await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'backend engineer', { country: 'ca' })]), profile, fetch: fakeFetch({}), client: client(f1), now: NOW - 2 * DAY });
  const f2 = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000202'), jsearchRun()] });
  await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'backend engineer', { country: 'us', remote: true })]), profile, fetch: fakeFetch({}), client: client(f2), now: NOW });
  assert.equal(store.loadState().search.history[1].input.days, 30, 'a first search of its own kind looks back a month');
});

test('two sweeps with the same titles for different places are two lines, and each line keeps its ids; an --only sweep has its names in the key', () => {
  reset();
  const w = (place, only) => ({ words: { title: ['engineer'], place: [place] }, ...(only ? { only } : {}) });
  store.updateState((s) => {
    for (const [id, input] of [['s1', w('toronto')], ['s2', w('ottawa')], ['s3', w('toronto', ['Figma'])], ['s4', w('toronto', ['Ramp'])], ['s5', w('toronto')]]) s.search.history.push({ id, kind: 'sweep', input, at: new Date(NOW).toISOString(), found: 1, new: 1, posts: id === 's2' ? 3 : 0 });
  });
  const h = ss.searchFacts(store.loadState(), profile, empty, NOW).history;
  assert.equal(h.length, 4);
  const toronto = h.find((x) => x.runs === 2);
  assert.deepEqual(toronto.ids, ['s1', 's5']);
  assert.equal(h.find((x) => x.ids[0] === 's2').posts, 3);
});

test('a sweep with only does not skip a board that an earlier sweep with the same words read in this period', async () => {
  reset();
  const gh = fixture('greenhouse-figma.json');
  const f = fakeFetch({ 'https://boards-api.greenhouse.io/v1/boards/figma/jobs': gh });
  const words = { title: ['account executive'], place: [], remote: false };
  const only = [{ ats: 'greenhouse', token: 'figma', region: 'us', name: 'Figma', from: 'model' }];
  const parts = [];
  await bs.runBoxSweep({ state: store.loadState(), profile, overlay: empty, words, fetch: f, only, now: NOW, onBatch: (x) => { parts.push(x); store.updateState((st) => bs.persistBox(st, { ...x, foundBy: 's1' })); } });
  const again = await bs.runBoxSweep({ state: store.loadState(), profile, overlay: empty, words, fetch: f, only, now: NOW, skipReadSince: null });
  assert.equal(again.boardsRead, 1);
  assert.ok(again.jobs.length > 0, 'the jobs that are stored already are in the answer, so a slice can judge them');
  const jobs = Object.values(store.loadState().jobs);
  assert.ok(jobs.length > 0 && jobs.every((j) => j.foundBy === 's1'), 'a box sweep stores its jobs with the id of its search');
});

test('the first period of the recommended size is the period of the start; a round that ends after midnight keeps the period of its first search', () => {
  reset();
  const st = store.loadState();
  st.start = { positionsAt: new Date(NOW - 5 * DAY).toISOString() };
  assert.equal(ss.needOf(st, profile, empty, NOW).number, 5, 'five days after the start, with no round record at all');
  st.start = { positionsAt: new Date(NOW - 3600000).toISOString() };
  assert.equal(ss.needOf(st, profile, empty, NOW).number, 20);
  const day = Date.parse('2026-12-01T22:00:00');
  st.search.history.push({ id: 's1', kind: 'sweep', input: {}, at: new Date(day).toISOString(), found: 0, new: 0 });
  st.search.planClaimAt = new Date(day - 3600000).toISOString(); // the plan item was claimed on the evening of 1 December
  const r = ss.endRound(st, { now: day + 3 * 3600000, frequency: 'daily' });
  assert.equal(Date.parse(r.period), new Date('2026-12-01T00:00:00').getTime(), 'the period of its claim, not of its end');
  const items = (now) => work.buildWorkList(st, empty, now, profile).items.filter((i) => i.reason === 'search_due');
  assert.ok(ss.roundOfPeriod(st, new Date('2026-12-01T00:00:00').getTime()), 'the record belongs to 1 December');
  assert.equal(ss.roundOfPeriod(st, new Date('2026-12-02T00:00:00').getTime()), null, 'and not to 2 December');
  assert.equal(items(Date.parse('2026-12-02T08:00:00')).length, 1, 'the next period has its own plan item at once, not 20 hours after the end');
});

test('--slice refuses the post review batch; a file that only has known jobs keeps its history entry; the known keys and the merged postings are named; post_review is accepted by J ingest', async () => {
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const batch = path.join(h, 'batch.json');
  fs.writeFileSync(batch, JSON.stringify({ need: 'hn_hiring_posts', status: 'fulfilled', batch: ['hn:1'], outcomes: [{ url: 'hn:1', outcome: 'not_hiring' }], postings: [] }));
  const r0 = runJobs(h, ['ingest', batch, '--slice', 'x'], { offline: true });
  assert.equal(r0.code, 2);
  const f = path.join(h, 'd.json');
  fs.writeFileSync(f, JSON.stringify(doc([posting(1), posting(2)])));
  assert.equal(runJobs(h, ['ingest', f, '--slice', 'first'], { offline: true }).json.added, 2);
  const again = runJobs(h, ['ingest', f, '--slice', 'again'], { offline: true });
  assert.deepEqual([again.json.added, again.json.knownKeys.length], [0, 2], 'the keys of the known jobs are printed apart from the new ones');
  assert.equal(runJobs(h, ['search', 'facts']).json.history.length, 2, 'the second hand-in ran: its entry stays');
  const twin = path.join(h, 'twin.json');
  fs.writeFileSync(twin, JSON.stringify(doc([posting(9, { title: 'Backend Engineer 1', employer: 'Co 1' })])));
  const t = runJobs(h, ['ingest', twin], { offline: true });
  assert.match(JSON.stringify(t.json.refused || []), /same job as one already known/);
  const pr = path.join(h, 'pr.json');
  fs.writeFileSync(pr, JSON.stringify({ need: 'post_review', status: 'fulfilled', batch: [], outcomes: [], postings: [], leads: [] }));
  assert.equal(runJobs(h, ['ingest', pr], { offline: true }).code, 0);
});

test('J search paid prints the keys of the jobs it stored, and the posts that went to the post review', async () => {
  reset();
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000301'), jsearchRun()] });
  const [r] = await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'a jobs')]), profile, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.ok(r.keys.length > 0 && r.keys.length === r.new);
  assert.ok(Array.isArray(r.knownKeys));
  const e = store.loadState().search.history[0];
  assert.equal(typeof e.posts === 'number' || e.posts === undefined, true);
});

// ---- fix round 3 ------------------------------------------------------------------------------------------------------------------
test('the mark of a saved paid answer is kept when the answer arrives, before the router process closes', async () => {
  reset();
  const f = fake({ answers: [jsearchSpec('00000000-0000-4000-8000-000000000501'), jsearchRun()] });
  const c = client(f);
  const close = c.close.bind(c);
  let markAtClose = null;
  c.close = async () => { markAtClose = (store.loadState().routed.pendingIngest || []).length; return close(); };
  await paid.runPaid({ entries: E([entry('openwebninja-jsearch', 'a jobs')]), profile, fetch: fakeFetch({}), client: c, now: NOW });
  assert.equal(markAtClose, 1, 'the mark was in the state when the close began');
  assert.equal(store.loadState().routed.pendingIngest.length, 0, 'and it is gone after the ingest');
});

test('a later J start record does not start a new first period', () => {
  reset();
  const st = store.loadState();
  st.start = { firstAt: new Date(NOW - 10 * DAY).toISOString(), positionsAt: new Date(NOW - 1000).toISOString() };
  assert.equal(ss.needOf(st, profile, empty, NOW).number, 5);
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  runJobs(h, ['start', 'record', '--mode', 'attended', '--frequency', 'daily', '--no-limit', '--where', 'employer']);
  const file = path.join(h, '.tenjin-skills', 'job-search', 'state.json');
  const a = JSON.parse(fs.readFileSync(file, 'utf8')).start.firstAt;
  assert.ok(a);
  runJobs(h, ['start', 'record', '--mode', 'attended', '--frequency', 'daily', '--no-limit', '--where', 'employer']);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).start.firstAt, a, 'the first start record time stays');
});

test('J work --commit --groups writes every waiting job to a slice file of up to 20, with a ready prompt that names the real skill path and its file', () => {
  reset();
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const file = path.join(h, '.tenjin-skills', 'job-search', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (let i = 0; i < 45; i++) { const j = job({ key: `https://example-jobs.test/g${i}`, title: `G ${i}`, foundBy: 's1' }); st.jobs[j.key] = j; }
  fs.writeFileSync(file, JSON.stringify(st));
  const dir = path.join(h, 'groups');
  const r = runJobs(h, ['work', '--commit', '--groups', dir], { offline: true });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.groups.map((g) => g.count), [15, 15, 15]);
  assert.deepEqual(r.json.groups.map((g) => path.basename(g.path)), ['slice-1.json', 'slice-2.json', 'slice-3.json']);
  const skill = path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start');
  for (const g of r.json.groups) assert.equal(g.prompt, `J is node ${path.join(skill, 'scripts', 'jobs.mjs')}. Read ${path.join(skill, 'references', 'slice.md')} and follow it. Run exactly: J review show --file ${g.path}`);
  assert.equal(r.json.items.filter((i) => i.reason === 'new_job').length, 0, 'the grouped jobs are in the files, not printed again');
  const all = r.json.groups.flatMap((g) => JSON.parse(fs.readFileSync(g.path, 'utf8')));
  assert.equal(new Set(all).size, 45, 'each job is in exactly one file');
  const show = runJobs(h, ['review', 'show', '--file', r.json.groups[0].path]);
  assert.equal(show.code, 0, show.stdout);
  assert.equal(show.json.jobs.length, 15);
});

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
  const ranks = shown.jobs.slice(0, 3).map((j) => ({ op: 'rank', key: j.key, rev: j.rev, fit: 100, line: 'ok', placeFit: 'yes', contactTitles: ['Head of Design'] }));
  const rf = path.join(h, 'ranks.json');
  fs.writeFileSync(rf, JSON.stringify(ranks));
  assert.equal(runJobs(h, ['ops', rf]).code, 0);
  assert.deepEqual(handed().sort(), keys.slice(3), 'the judged jobs at the same text are not handed out again, the fourth was read and not ranked');
  store.updateState((s) => { dedupe.mergeJobs(s, [{ ...s.jobs[keys[0]], url: keys[0], desc: 'Build thing 0. Pay: $100,000.' }], new Date().toISOString()); });
  const wl = runJobs(h, ['work', '--groups', path.join(h, 'g2')], { offline: true }).json;
  assert.ok(wl.groups.flatMap((g) => JSON.parse(fs.readFileSync(g.path, 'utf8'))).includes(keys[0]), 'the changed text is judged again');
});

test('J leads mark on a post with no lead is no error', async () => {
  const h = tmpHome();
  const r = runJobs(h, ['leads', 'mark', 'hn:123', 'done']);
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.json.note, /no lead/);
});

test('the jobs of one hand-in keep the order of the file', async () => {
  reset();
  let inFlight = 0;
  let most = 0;
  const f = async (u) => { inFlight++; most = Math.max(most, inFlight); await new Promise((r) => setTimeout(r, 15)); inFlight--; return { ok: false, status: 404, url: u, text: async () => '', json: async () => ({}) }; };
  const list = Array.from({ length: 12 }, (_, i) => posting(100 + i, { applyLinks: [], employer: `Probe ${i}` }));
  const out = await ing.ingest({ obj: doc(list), state: store.loadState(), profile, overlay: empty, fetch: f, now: NOW });
  assert.equal(out.added, 12);
  assert.deepEqual(out.keys.map((k) => k.slice(-3)), list.map((p) => p.sourceUrl.slice(-3)), 'the order of the file');
});

// ---- the last look ----------------------------------------------------------------------------------------------------------------
test('a hand-in under any label stores jobs that wait for a slice, with no flag of how it was stored; J yc prints its keys', async () => {
  reset();
  const run = (n, foundBy) => ing.ingest({ obj: doc([posting(n)]), state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({}), now: NOW, foundBy, noClock: true });
  await run(201, 'yc');
  await run(202, 'hn');
  await run(203, 's8');
  assert.ok(Object.values(store.loadState().jobs).every((j) => j.slice === undefined && j.status === 'new'));
  const titles = work.buildWorkList(store.loadState(), rule(0), NOW, profile, { groups: true }).items.filter((i) => i.reason === 'new_job').map((i) => i.title);
  assert.deepEqual(titles.sort(), ['Backend Engineer 201', 'Backend Engineer 202', 'Backend Engineer 203'], 'at need 0 every waiting job is still handed out to a slice');
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto', ycRole: 'none' } })]);
  const y = runJobs(h, ['yc'], { offline: true });
  assert.equal(y.code, 0, y.stdout);
  assert.ok(Array.isArray(y.json.keys) && y.json.search === 's1');
});

test('a state with positionsAt and no firstAt keeps positionsAt as the first start at the next J start record', () => {
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const file = path.join(h, '.tenjin-skills', 'job-search', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const old = new Date(NOW - 12 * DAY).toISOString();
  st.start = { positionsAt: old };
  fs.writeFileSync(file, JSON.stringify(st));
  runJobs(h, ['start', 'record', '--mode', 'attended', '--frequency', 'daily', '--no-limit', '--where', 'employer']);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).start.firstAt, old);
});

test('the claim of the plan item that starts a round stays until the round ends: a second claim after midnight does not move the period', () => {
  reset();
  const item = [{ key: 'search', reason: 'search_due', title: 'Plan the search round' }];
  const before = Date.parse('2026-12-01T22:00:00');
  const after = Date.parse('2026-12-02T01:00:00');
  store.updateState((s) => { work.claimItems(s, item, before); work.claimItems(s, item, after); });
  assert.equal(store.loadState().search.planClaimAt, new Date(before).toISOString(), 'the first claim stays');
  const r = store.updateState((s) => ss.endRound(s, { now: after + 3600000, frequency: 'daily' }));
  assert.equal(Date.parse(r.period), new Date('2026-12-01T00:00:00').getTime());
  store.updateState((s) => work.claimItems(s, item, after + 7200000));
  assert.equal(store.loadState().search.planClaimAt, new Date(after + 7200000).toISOString(), 'a claim after the round ended starts the next one');
});

test('J work writes each post review batch to a file with its gate and prints only the file and the count (in the --groups folder when given)', () => {
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const file = path.join(h, '.tenjin-skills', 'job-search', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const long = `Beta is hiring ${'backend engineers in Toronto '.repeat(150)}end`.trim(); // one post of about 4,000 characters
  st.posts = [{ url: 'hn:1', source: 'hn', status: 'new', text: 'Acme is hiring', author: 'a', postedAt: null }, { url: 'hn:2', source: 'hn', status: 'new', text: long, author: 'b', postedAt: null }];
  fs.writeFileSync(file, JSON.stringify(st));
  const first = runJobs(h, ['work', '--commit'], { offline: true });
  assert.equal(first.code, 0, first.stdout);
  const item = first.json.items.find((i) => i.reason === 'post_review');
  assert.equal(item.posts, undefined, 'the posts are not printed');
  assert.ok(!first.stdout.includes('Acme is hiring'), 'no post text in the output');
  assert.equal(item.count, 2);
  const body = fs.readFileSync(item.file, 'utf8');
  const batch = JSON.parse(body);
  assert.deepEqual(batch.posts.map((p) => p.text.join(' ')), ['Acme is hiring', long], 'each post whole, in lines');
  assert.ok(body.split('\n').every((l) => l.length <= 200 || /^\s*"(read|gate|freelanceCheck)":/.test(l)), 'post text in short lines: a large batch can be read in parts by lines');
  assert.equal(item.lines, body.split('\n').length, 'J work gives the line count');
  assert.match(batch.gate, /outcomes\[\]/);
  const r = runJobs(h, ['work', '--commit', '--groups', path.join(h, 'g')], { offline: true });
  assert.equal(r.code, 0, r.stdout);
  const again = r.json.items.find((i) => i.reason === 'post_review');
  assert.equal(path.dirname(again.file), path.join(h, 'g'));
  assert.equal(JSON.parse(fs.readFileSync(again.file, 'utf8')).posts.length, 2);
});

// ---- freelance runs ---------------------------------------------------------------------------------------------------------------
test('J work hands out no job that waits for a judgment without --groups, before and after J search round --done; the next period plan item is due', () => {
  reset();
  const mk = (n, extra) => job({ key: `https://example-jobs.test/r${n}`, title: `R ${n}`, ...extra });
  const jobs = [mk(1, { foundBy: 's1' }), mk(2, { foundBy: 's1' }), mk(3, { foundBy: 'hn' })];
  store.updateState((s) => { for (const j of jobs) s.jobs[j.key] = j; });
  const wl = (now, opts = {}) => work.buildWorkList(store.loadState(), empty, now, profile, opts);
  const titles = (now, opts) => wl(now, opts).items.filter((i) => i.reason === 'new_job').map((i) => i.title);
  assert.deepEqual(titles(NOW), []);
  assert.equal(wl(NOW).judgeWaits, 3);
  assert.deepEqual(titles(NOW, { groups: true }), ['R 1', 'R 2', 'R 3'], 'in the order of the state');
  store.updateState((s) => ss.endRound(s, { now: NOW, frequency: 'daily' }));
  assert.deepEqual(titles(NOW), [], 'after the end: the same');
  assert.equal(wl(NOW).judgeWaits, 3);
  assert.deepEqual(titles(NOW + 2 * DAY), [], 'the next period has none either');
  const plan = wl(NOW + 2 * DAY).items.filter((i) => i.reason === 'search_due');
  assert.equal(plan.length, 1, 'and its plan item is due');
});

test('the counters are right: jobs made from posts count also for a job that the check skipped, a Hacker News search counts its posts, and a paid search whose pages go through the post review counts them', async () => {
  reset();
  const eres = { results: [{ title: 'Contract Go Engineer - Upwork', url: 'https://www.upwork.com/jobs/1', highlights: ['Contract Go work for a client.'] }, { title: 'Contract Designer - Upwork', url: 'https://www.upwork.com/jobs/2', highlights: ['Contract design work.'] }] };
  const f = fake({ answers: [spec('00000000-0000-4000-8000-000000000601', 'api.exa.ai'), { status: 'fulfilled', supplier: 'api.exa.ai', cost: ['provider price 0.004 USD'], result: JSON.stringify(eres) }] });
  const [r] = await paid.runPaid({ entries: E([entry('exa-search', 'contract go upwork')]), profile, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.equal(r.posts, 2);
  const posts = store.loadState().posts;
  assert.equal(posts.length, 2);
  assert.ok(posts.every((p) => p.foundBy === r.search));
  const urls = posts.map((p) => p.url);
  const post = (u, n) => ({ title: `Contract ${n}`, employer: 'Upwork, client not named', city: '', region: '', country: '', employmentType: 'contract', remote: true, postedAt: null, salary: null, applyLinks: [{ url: u, publisher: '' }], description: 'd', sourceUrl: u });
  await ing.ingest({ obj: { need: 'post_review', status: 'fulfilled', batch: urls, outcomes: urls.map((u) => ({ url: u, outcome: 'job' })), postings: urls.map((u, i) => post(u, i)) }, state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({}), now: NOW });
  const jobs = Object.values(store.loadState().jobs);
  assert.equal(jobs.length, 2);
  assert.ok(jobs.every((j) => j.postReview === true && j.postSource && j.foundBy === r.search));
  // the check skips one: both stay counted
  store.updateState((s) => { const [, b] = Object.values(s.jobs); b.status = 'skipped'; });
  const c = ss.countsBy(store.loadState(), r.search);
  assert.equal(c.fromPosts, 2);
  const line = ss.searchFacts(store.loadState(), profile, empty, NOW).history.find((h) => h.ids.includes(r.search));
  assert.deepEqual([line.posts, line.fromPosts], [2, 2]);
  // a Hacker News search with words counts the posts that it kept
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'scripts', 'jobs.mjs'), 'utf8');
  assert.match(src, /finishSearch\(st, sid, \{ found: r\.kept, new: 0, posts: r\.kept \}\)/);
});

test('the post review gate defines the employer, the lead rule and the query', () => {
  const gate = work.buildWorkList((() => { reset(); store.updateState((s) => { s.posts = [{ url: 'hn:1', source: 'hn', status: 'new', text: 'x', author: 'a', postedAt: null }]; }); return store.loadState(); })(), empty, NOW, profile).items.find((i) => i.reason === 'post_review').gate;
  assert.match(gate, /`Upwork, client not named`/);
  assert.match(gate, /Copy `person\.role` into `query\.role`: `\{"role": "<person\.role>"/);
  assert.match(gate, /no_fit` with reason `other_role`/);
});

// ---- the last fix list --------------------------------------------------------------------------------------------------------------
test('J search input prints the full stored entry; a held search shows its status in the facts; an HN search counts posts and no new job', () => {
  reset();
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const file = path.join(h, '.tenjin-skills', 'job-search', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const longWords = { title: Array.from({ length: 40 }, (_, i) => `title word ${i}`), place: ['toronto'] };
  st.search.history = [{ id: 's1', kind: 'sweep', input: { words: longWords, only: ['Acme', 'Beta'] }, at: new Date().toISOString(), found: 1, new: 1 }, { id: 's2', kind: 'paid', input: { tool: 'openwebninja-jsearch', query: 'a jobs' }, at: new Date().toISOString(), found: 0, new: 0, paid: true, status: 'held', reason: 'failed: 503' }];
  st.search.seq = 2;
  fs.writeFileSync(file, JSON.stringify(st));
  const r = runJobs(h, ['search', 'input', 's1']);
  assert.deepEqual(r.json.input.words.title.length, 40, 'the full box, not the cut line');
  assert.deepEqual(r.json.input.only, ['Acme', 'Beta']);
  assert.equal(runJobs(h, ['search', 'input', 's9']).code, 2);
  const facts = runJobs(h, ['search', 'facts']).json;
  assert.equal(facts.history.find((x) => x.ids.includes('s2')).status, 'held');
});

test('--groups spreads the jobs evenly, none above 20', () => {
  reset();
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const file = path.join(h, '.tenjin-skills', 'job-search', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (let i = 0; i < 41; i++) { const j = job({ key: `https://example-jobs.test/q${i}`, title: `Q ${i}`, foundBy: 's1' }); st.jobs[j.key] = j; }
  fs.writeFileSync(file, JSON.stringify(st));
  const r = runJobs(h, ['work', '--groups', path.join(h, 'g')], { offline: true });
  assert.deepEqual(r.json.groups.map((g) => g.count), [14, 14, 13]);
  const none = runJobs(h, ['work', '--commit'], { offline: true });
  assert.equal(none.json.groups, undefined, 'no --groups: no slice file');
  assert.equal(none.json.judgeWaits, 41);
});

test('a link in a post that is cut (an ellipsis, a cut id) is no board link', async () => {
  const info = await import(`${S}postinfo.mjs`);
  const boards = await import(`${S}boards.mjs`);
  const post = (text) => ({ url: 'hn:1', text, source: 'hn' });
  assert.deepEqual(info.boardLinksOf(post('Acme hiring https://boards.greenhouse.io/acme/jobs/8935004002 apply')), ['https://boards.greenhouse.io/acme/jobs/8935004002']);
  assert.deepEqual(info.boardLinksOf(post('Acme hiring https://boards.greenhouse.io/acme/jobs/8935...')), []);
  assert.deepEqual(info.boardLinksOf(post('Acme hiring https://boards.greenhouse.io/acme/jobs/8935…')), []);
  assert.deepEqual(info.boardLinksOf(post('Acme https://jobs.lever.co/acme/1a2b3c4d-5e6f')), [], 'a cut UUID');
  assert.deepEqual(info.boardLinksOf(post('Acme https://jobs.lever.co/acme/1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d')), ['https://jobs.lever.co/acme/1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d']);
  assert.equal(boards.parseBoardUrl('https://boards.greenhouse.io/acme/jobs/12x'), null);
});

test('SKILL.md names both Y Combinator hosts and sends paid searches only through J search paid; the post review gate form asks for the status fulfilled', () => {
  const dir = path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start');
  const md = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  assert.match(md, /news\.ycombinator\.com and workatastartup\.com/);
  assert.match(md, /paid searches go only through `J search paid`/);
  const gate = work.buildWorkList((() => { reset(); store.updateState((s) => { s.posts = [{ url: 'hn:1', source: 'hn', status: 'new', text: 'x', author: 'a', postedAt: null }]; }); return store.loadState(); })(), empty, NOW, profile).items.find((i) => i.reason === 'post_review').gate;
  assert.match(gate, /"status": "fulfilled"/);
});

test('J hn and J yc refuse when their source is off, and J hn asks for words', () => {
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto', ycRole: 'software-engineer' }, hn: false, yc: false })]);
  const hnOff = runJobs(h, ['hn', '--words', 'go'], { offline: true });
  assert.equal(hnOff.code, 0, hnOff.stdout);
  assert.equal(hnOff.json.asked, false);
  assert.ok(hnOff.json.off);
  const ycOff = runJobs(h, ['yc'], { offline: true });
  assert.equal(ycOff.json.asked, false);
  assert.ok(ycOff.json.off);
  runJobs(h, ['profile', 'set', JSON.stringify({ hn: true, yc: true })]);
  const noWords = runJobs(h, ['hn'], { offline: true });
  assert.equal(noWords.code, 2, noWords.stdout);
});

test('a post review job outcome needs no fit and no why: its job is stored new and waits for a slice like any job', async () => {
  reset();
  const url = 'hn:401';
  store.updateState((s) => { s.posts = [{ url, source: 'hn', status: 'new', text: 'PostCo hiring', author: 'a', postedAt: null }]; });
  const p = { title: 'Reviewed Role', employer: 'PostCo', city: 'Toronto', region: '', country: 'CA', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: [{ url: 'https://www.example-jobs.test/apply/401', publisher: '' }], description: 'd', sourceUrl: url };
  const okRes = await ing.ingest({ obj: { need: 'hn_hiring_posts', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, batch: [url], postings: [p], outcomes: [{ url, outcome: 'job' }] }, state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({}), now: NOW });
  assert.deepEqual(okRes.held, []);
  const mine = Object.values(store.loadState().jobs).find((j) => j.title === 'Reviewed Role');
  assert.equal(mine.status, 'new');
  const items = work.buildWorkList(store.loadState(), rule(5), NOW, profile, { groups: true }).items.filter((i) => i.reason === 'new_job');
  assert.deepEqual(items.map((i) => i.title), ['Reviewed Role']);
});

test('J search paid ingests a paid answer that an earlier call kept beside the state, before anything else, and a second call finds nothing', async () => {
  reset();
  const h = tmpHome();
  runJobs(h, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  const read = (await import(`${S}reader.mjs`)).readResult('job_postings', JS.step2.envelope.result, {});
  const id = store.updateState((st) => ss.startSearch(st, { kind: 'paid', input: { tool: 'openwebninja-jsearch', query: 'a' }, now: NOW }));
  const kept = path.join(h, 'raw.json');
  fs.writeFileSync(kept, '{}');
  const side = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'paid-kept.json');
  fs.mkdirSync(path.dirname(side), { recursive: true });
  fs.writeFileSync(side, JSON.stringify([{ at: new Date(NOW).toISOString(), kind: 'job_postings', searchId: id, windowDays: 30, ingest: { need: 'job_postings', query: { role: 'b', place: '', remote: false, since: null }, status: 'fulfilled', fullResultPath: kept, cost: null, ...read.ingest } }]));
  const file = path.join(h, 'paid.json');
  fs.writeFileSync(file, JSON.stringify([{ tool: 'exa-search', input: { host: 'boards', query: 'backend engineer Toronto' } }]));
  const first = runJobs(h, ['search', 'paid', '--file', file], { offline: true });
  assert.deepEqual((first.json.recovered || []).map((d) => d.status), ['recovered'], JSON.stringify(first.json));
  assert.ok(Object.keys(store.loadState().jobs).length > 0);
  assert.equal(store.loadState().search.history.find((e) => e.id === id).status, 'ok');
  assert.equal(fs.existsSync(side), false);
  assert.equal(runJobs(h, ['search', 'paid', '--file', file], { offline: true }).json.recovered, undefined);
});

// ---- reading in batches ----------------------------------------------------------------------------------------------------------
const lc = await import(`${S}lease.mjs`);
const watcher = await import(`${S}watcher.mjs`);
const HOUR = 3600000;
const batchProfile = { places: ['Toronto'], sweepHour: 0, search: { role: 'backend engineer', place: 'Toronto' } };
const many = (n, tag, over = {}) => Array.from({ length: n }, (_, i) => job({ key: `https://example-jobs.test/${tag}${i}`, title: `${tag} ${i}`, foundBy: 's1', ...over }));
// A new home with a search in Toronto and paid sources picked, so that the session plans the round.
function batchHome(jobs) {
  const h = tmpHome();
  reset(jobs);
  const J = (...a) => runJobs(h, a, { offline: true });
  assert.equal(J('profile', 'set', JSON.stringify(batchProfile)).code, 0);
  const dir = path.join(h, 'groups');
  const keysOf = (r) => r.groups.flatMap((g) => JSON.parse(fs.readFileSync(g.path, 'utf8')));
  const hand = (...flags) => J('work', '--commit', '--groups', dir, ...flags).json;
  return { J, hand, keysOf };
}
// A reader: it reads its jobs in full and hands in a score for each.
function judge(J, keys, fit) {
  for (let i = 0; i < keys.length; i += 20) assert.equal(J('review', 'show', ...keys.slice(i, i + 20)).code, 0); // a reader has 20
  store.applyOps(keys.map((key) => ({ op: 'rank', key, fit, line: 'ok', placeFit: 'yes' })));
  assert.ok(keys.every((k) => store.loadState().jobs[k].fit === fit));
}

test('each --groups hands out the next 160 jobs and counts the rest, and a second call into the same folder keeps the first files', () => {
  const jobs = many(400, 'b');
  const { hand, keysOf } = batchHome(jobs);
  const first = hand();
  const second = hand();
  const third = hand();
  assert.deepEqual([first, second, third].map((r) => [r.groups.length, r.unread]), [[8, 240], [8, 80], [4, undefined]]);
  assert.deepEqual([first, second, third].flatMap(keysOf), jobs.map((j) => j.key), 'no key twice, and each file still holds its own jobs');
});

test('--retry takes only the jobs that a reader had and did not judge, and they keep their batch', () => {
  const { J, hand, keysOf } = batchHome(many(400, 'r'));
  const had = keysOf(hand());
  judge(J, had.slice(0, 15), 80);
  const retry = hand('--retry');
  assert.deepEqual(keysOf(retry), had.slice(15));
  assert.equal(retry.unread, 240, 'the jobs no reader had stay out of it');
  assert.equal(store.loadState().jobs[had[20]].batch, 1);
  assert.equal(store.loadState().search.batch, 1, 'a retry is no new batch');
});

test('a batch has the jobs that are due again first, then those found since the last round, then older ones', () => {
  const before = new Date(Date.now() - 72 * HOUR).toISOString();
  const old = many(200, 'old', { firstSeen: before });
  const fresh = many(10, 'new');
  const [changed] = many(1, 'changed', { status: 'reviewed', fit: 80, reviewedHash: 'before', firstSeen: before });
  const { hand, keysOf } = batchHome([...old, ...fresh, changed]);
  store.updateState((s) => { ss.endRound(s, { now: Date.now() - 24 * HOUR }); });
  const keys = keysOf(hand());
  assert.equal(keys.length, 160);
  assert.deepEqual(keys.slice(0, 11), [changed, ...fresh].map((j) => j.key));
});

test('the facts count the unread jobs and the best strong jobs by batch, one per company and title', () => {
  const { J, hand, keysOf } = batchHome(many(200, 'f'));
  const one = keysOf(hand());
  const two = keysOf(hand());
  judge(J, one.slice(0, 15), 80);
  judge(J, one.slice(15), 20);
  judge(J, two.slice(0, 10), 90);
  judge(J, two.slice(10), 20);
  const reading = () => J('search', 'facts').json.reading;
  assert.deepEqual(reading(), { unread: 0, lastBatch: 2, list: { size: 20, have: 20, lowest: 80, byBatch: { 1: 10, 2: 10 } } });
  store.updateState((s) => { s.jobs[two[1]].title = s.jobs[two[0]].title; });
  assert.deepEqual(reading().list.byBatch, { 1: 11, 2: 9 }, 'the same job under two links counts once');
  store.updateState((s) => { for (const j of many(3, 'late')) s.jobs[j.key] = j; });
  assert.equal(reading().unread, 3);
  store.updateState((s) => { s.applications.push({ source: 'import', key: 'https://elsewhere.test/1', companyKey: store.companyTitleKey(s.jobs['https://example-jobs.test/late0']) }); });
  assert.equal(reading().unread, 2, 'a job the person applied to before is never handed out, so it is not left to read');
  judge(J, keysOf(hand()), 20);
  assert.deepEqual([reading().lastBatch, reading().list.byBatch], [3, { 1: 11, 2: 9 }], 'a batch that put nothing on the list still shows');
  assert.equal(J('rules', 'add', '--effect', 'period_max', '--value', 'none', '--words', 'no limit').code, 0);
  assert.equal(reading().list, undefined, '"As many as possible" has no list to fill');
});

test('unread jobs are work only while a round is open', async () => {
  const { J, hand } = batchHome(many(200, 'h'));
  hand(); // every waiting job is claimed, 160 of them are in slices
  assert.equal(J('search', 'round', '--done').code, 0);
  const closed = work.workList();
  assert.deepEqual([closed.judgeHint, closed.judgeWaits, closed.empty], [undefined, 200, true]);
  const now = Date.now();
  await lc.claimLease({ holder: 'w', now });
  for (const at of [now + 1000, now + work.CLAIM_MS + 60000]) assert.deepEqual((await watcher.tick({ holder: 'w', now: at, seen: { sig: null } })).lines, [], 'no wake');
  const later = now + 27 * HOUR;
  const list = () => work.buildWorkList(store.loadState(), empty, later, batchProfile);
  const searchDue = (wl) => wl.items.some((i) => i.reason === 'search_due');
  assert.ok(searchDue(list()) && list().judgeHint, 'the next period brings the search and the unread jobs');
  store.updateState((s) => { for (const j of many(20, 'strong', { status: 'reviewed', fit: 85 })) s.jobs[j.key] = j; });
  assert.deepEqual([searchDue(list()), list().judgeHint], [false, undefined], 'enough strong jobs wait and no search ran');
  store.updateState((s) => { s.search.history.push({ id: 's9', kind: 'sweep', input: {}, at: new Date(later - HOUR).toISOString(), found: 1, new: 1 }); });
  assert.ok(list().judgeHint, 'a session cut off while it read goes on, also with a need of 0');
});

test('a read is no news about a job, and a saved 24 and 8 gives a list of 24 in the first round', () => {
  const read = job({ status: 'reviewed' });
  assert.equal(work.itemVersion({ ...read, batch: 3 }), work.itemVersion(read));
  const { J } = batchHome(many(30, 'k', { status: 'reviewed', fit: 85 }));
  assert.equal(J('start', 'record', '--mode', 'attended', '--frequency', 'daily', '--catch-up', '24', '--per-round', '8', '--no-pick').code, 0);
  const { list } = J('search', 'facts').json.reading;
  assert.deepEqual([list.size, list.have], [24, 24]);
});
