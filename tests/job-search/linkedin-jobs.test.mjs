import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeFetch, fixture, mkJob, runJobs, tmpHome } from './helpers/env.mjs';

// The LinkedIn job search and the read of a listing's text, and the list of jobs that could be the same job. All companies are invented.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const paid = await import(`${S}paid.mjs`);
const router = await import(`${S}router.mjs`);
const routed = await import(`${S}routed.mjs`);
const { maybeSame } = await import(`${S}dedupe.mjs`);
const { graph } = await import(`${S}graph.mjs`);
const NOW = Date.parse('2026-12-01T10:00:00Z');
const profile = { places: ['Toronto'], includeOld: true, hn: false, yc: false, sweepHour: 0, search: { role: 'data engineer', place: 'Toronto' } };
const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');
const LI = { search: 'linkedin-job-search', second: 'linkedin-job-index-search', posting: graph().rows.listingRead.tool };
const reset = (jobs = [], applications = []) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] }, applications }); for (const j of jobs) s.jobs[j.key] = j; });
};
function fake(answers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
  const sf = path.join(dir, 'script.json');
  const lf = path.join(dir, 'log.jsonl');
  fs.writeFileSync(sf, JSON.stringify({ continueAcross: true, answers }));
  const bin = path.join(dir, 'tenjin');
  fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${sf}" FAKE_LOG="${lf}" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  const calls = () => (fs.existsSync(lf) ? fs.readFileSync(lf, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.call).map((l) => l.call) : []);
  return { calls, client: new router.RouterClient({ bin, timeouts: { ...router.TIMEOUTS, shutdown: 300, contentionRetry: 5 } }) };
}
const spec = (n) => ({ status: 'spec', id: `00000000-0000-4000-8000-0000000002${n}` });
const run = (file) => ({ status: 'fulfilled', result: JSON.stringify(fixture(file)) });
const gone = { status: 'unknown_tool', reason: 'no tool has this id' };
const entries = (list) => paid.validatePaidFile(list).entries;
const search = { tool: LI.search, input: { query: 'data engineer', location: 'Toronto', remote: true, days: 7 } };
const listing = (over = {}) => mkJob({ key: 'https://www.linkedin.com/jobs/view/900000009', url: 'https://www.linkedin.com/jobs/view/900000009', company: 'Northwind Labs', title: 'Data Engineer', desc: '', status: 'new', reviewRead: { rev: 'r', hash: 'h', at: '2026-12-01' }, hash: 'h', ...over });

test('a search sends the place and the page, drops an old row before anything is bought, and stores each row on its listing', async () => {
  reset();
  const f = fake([spec('01'), run('linkedin-jobs.json')]);
  const [res] = await paid.runPaid({ entries: entries([{ tool: LI.search, input: { ...search.input, page: 2 } }]), profile, fetch: fakeFetch({}), client: f.client, now: NOW });
  assert.deepEqual([res.status, res.new], ['ok', 2]);
  assert.deepEqual(f.calls()[1].input, { input: { queryParams: { q: 'data engineer', location: 'Toronto', remote: 'remote', page: 2 } } });
  const jobs = Object.values(store.loadState().jobs);
  assert.deepEqual(jobs.map((j) => [j.title, j.listingId, j.url === j.applyLinks[0], j.posted && j.posted.slice(0, 10)]), [['Data Engineer', '900000001', true, '2026-11-30'], ['Platform Engineer', '900000002', true, null]], 'the row of August is left out, the undated one stays');
});

test('a failed first search is answered by the second source, one time, and both calls stay on record', async () => {
  reset();
  const busy = { status: 'failed', reason: 'the provider answered 503', providerError: '{"charged":false}' };
  const f = fake([spec('02'), busy, spec('03'), run('linkedin-jobs-index.json')]);
  const res = await paid.runPaid({ entries: entries([search]), profile, fetch: fakeFetch({}), client: f.client, now: NOW });
  assert.deepEqual(res.map((r) => [r.tool, r.index, r.status, r.new || 0]), [[LI.search, 0, 'not_run', 0], [LI.second, 0, 'ok', 1]]);
  assert.deepEqual(f.calls()[3].input, { query: 'data engineer', limit: 25, location: 'Toronto', workplaceType: 'remote', postedLimit: 'week' });
  const history = store.loadState().search.history;
  assert.deepEqual(history.map((h) => [h.input.tool, h.status]), [[LI.search, 'not_run'], [LI.second, 'ok']]);
  assert.match(history[0].reason, /503/);
});

test('there is no third call: a 429 is not sent again, and a second source that fails ends the search', async () => {
  reset();
  const tooMany = { status: 'failed', reason: '429 too many requests', providerError: '{"charged":false}' };
  const f = fake([spec('04'), tooMany, spec('05'), tooMany]);
  const res = await paid.runPaid({ entries: entries([search]), profile, fetch: fakeFetch({}), client: f.client, now: NOW });
  assert.deepEqual(res.map((r) => r.status), ['not_run', 'not_run']);
  assert.equal(f.calls().filter((c) => c.tool).length, 2);
});

test('after needs_approval the second source is not called', async () => {
  reset();
  const f = fake([spec('06'), { status: 'needs_approval', reason: 'the limit of the person is reached' }]);
  const res = await paid.runPaid({ entries: entries([search]), profile, fetch: fakeFetch({}), client: f.client, now: NOW });
  assert.deepEqual([res.map((r) => r.status), f.calls().length], [['needs_approval'], 2]);
});

test('a router with neither search tool skips the source with nothing paid, and the next search runs', async () => {
  reset();
  const jsearch = fixture('router/job-postings.json');
  const f = fake([gone, { ...jsearch.step1.json, id: spec('07').id, __text: jsearch.step1.text }, { ...jsearch.step2.envelope, result: JSON.stringify(jsearch.step2.envelope.result) }, gone]);
  const res = await paid.runPaid({ entries: entries([search, { tool: 'openwebninja-jsearch', input: { query: 'a jobs' } }]), profile, fetch: fakeFetch({}), client: f.client, now: NOW });
  assert.deepEqual(res.map((r) => [r.tool, r.status, r.paid === true]), [[LI.search, 'not_run', false], ['openwebninja-jsearch', 'ok', true], [LI.second, 'not_run', false]]);
  assert.match(res[0].reason, /no tool has this id/);
  assert.deepEqual(store.loadState().held, [], 'no held line for a search that paid nothing');
});

test('the second source is no tool to plan with', () => {
  assert.match(paid.validatePaidFile([{ tool: LI.second, input: { query: 'x' } }]).faults[0], /tool must be one of/);
  assert.equal(paid.TOOL_IDS().includes(LI.second), false);
});

test('a listing is read one time by the posting tool, by its id, and never by the page reader', async () => {
  for (const over of [{ listingId: '900000009' }, {}]) {
    reset([listing(over)]);
    const f = fake([spec('03'), run('linkedin-posting.json')]);
    const res = await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client });
    assert.equal(res.spent, true);
    assert.match(res.text, /data pipelines/);
    assert.deepEqual(f.calls().map((c) => c.tool || c.input), [LI.posting, { input: { queryParams: { job_id: '900000009' } } }]);
    assert.equal((await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client })).spent, false);
  }
});

test('the paid read gives the list again, so the same ad under another name shows once its text is there', async () => {
  const text = fixture('linkedin-posting.json').output.job.description.repeat(2);
  reset([mkJob({ key: 'https://jobs.example/9', url: 'https://jobs.example/9', company: 'Meridian Bank', title: 'Pipeline Developer', status: 'reviewed', desc: text.slice(0, -1) }), listing({ listingId: '900000009' })]);
  const answer = { output: { job: { description: text } } };
  const f = fake([spec('04'), { status: 'fulfilled', result: JSON.stringify(answer) }]);
  const res = await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client });
  assert.deepEqual(res.maybeSame.map((m) => m.company), ['Meridian Bank']);
});

test('while the router has no posting tool: a job of the new search is not read, and any other listing keeps the page read', async () => {
  reset([listing({ listingId: '900000009' })]);
  const f = fake([gone]);
  assert.deepEqual(await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client }), { spent: false, why: 'the paid read gave no posting text' });
  assert.equal(f.calls().length, 1);
  reset([listing()]);
  const g = fake([gone, gone]);
  await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: g.client });
  assert.deepEqual(g.calls().map((c) => c.tool), [LI.posting, graph().rows.postingRead.tool]);
});

// The shapes of the copies found by hand in a paid test: the company under another spelling, a word added to the title, the same ad under
// another employer, and a second application.
const TEXT = 'You design the billing service of an invented company, own its data model, write the public API and mentor two engineers on the team. '.repeat(3);
const saved = (key, over) => mkJob({ key, url: key, status: 'reviewed', desc: '', posted: '2026-11-20', ...over });
const state = (jobs, applications = []) => ({ jobs: Object.fromEntries(jobs.map((j) => [j.key, j])), applications });

test('each shape of copy is listed, with company, title, place, date and status, and unrelated jobs are not', () => {
  const shapes = [
    [{ company: 'Northwind, Inc.', title: 'Data Engineer' }, { company: 'Northwind', title: 'Data Engineer' }],
    [{ company: 'Northwind - Canada', title: 'Infrastructure Engineer' }, { company: 'Northwind', title: 'Platform Engineer' }],
    [{ company: 'Northwind_managed_posts', title: 'Python Engineer' }, { company: 'Northwind', title: 'Python Engineer' }],
    [{ company: 'Bluefin', title: 'Product Manager' }, { company: 'Bluefin International', title: 'Product Manager' }],
    [{ company: 'Bluefin', title: 'Staff PM Identity' }, { company: 'Bluefin', title: 'Staff PM Identity (Remote)' }],
    [{ company: 'Archway', title: 'React Lead', desc: TEXT }, { company: 'Meridian Bank', title: 'Senior Frontend Engineer', desc: TEXT }],
  ];
  for (const [known, row] of shapes) {
    const s = state([saved('a', known), saved('z', { company: 'Zeta Farm', title: 'Gardener' }), saved('b', { ...row, status: 'new' })]);
    assert.deepEqual(maybeSame(s, s.jobs.b).maybeSame.map((m) => m.company), [known.company], known.company);
    assert.deepEqual(maybeSame(s, s.jobs.a), {}, 'two copies never list each other');
  }
  const s = state([saved('a', { company: 'Northwind', title: 'Data Engineer', rawLocation: 'Toronto, ON' }), saved('b', { company: 'Northwind Inc', title: 'Data Engineer' })]);
  assert.deepEqual(maybeSame(s, s.jobs.b).maybeSame, [{ company: 'Northwind', title: 'Data Engineer', place: 'Toronto, ON', date: '2026-11-20', status: 'reviewed' }]);
});

test('the review shows a past application to "Acme" beside an offer from "Acme Inc.", and blocks nothing', () => {
  const offer = saved('https://jobs.example/2', { company: 'Acme Inc.', title: 'Data Engineer', status: 'new', hash: 'h' });
  reset([offer], [{ key: 'https://jobs.example/1', companyKey: 'acme|data engineer', at: '2026-11-25T10:00:00Z', source: 'import' }]);
  const shown = runJobs(home, ['review', 'show', offer.key]);
  const [job] = JSON.parse(fs.readFileSync(shown.json.file, 'utf8')).jobs;
  assert.deepEqual(job.maybeSame, [{ company: 'acme', title: 'data engineer', date: '2026-11-25', status: 'applied' }]);
  assert.equal(store.loadState().jobs[offer.key].status, 'new');
});

test('a long list is cut and says how many are left out, with the strongest likeness first', () => {
  const s = state([...Array.from({ length: 8 }, (_, i) => saved(`t${i}`, { company: `Co${i}`, title: 'Data Engineer' })), saved('same', { company: 'Northwind', title: 'Data Engineer' }), saved('b', { company: 'Northwind', title: 'Data Engineer' })]);
  const out = maybeSame(s, s.jobs.b);
  assert.deepEqual([out.maybeSame.length, out.maybeSameMore, out.maybeSame[0].company], [6, 3, 'Northwind']);
});
