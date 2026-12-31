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
const searchstate = await import(`${S}searchstate.mjs`);
const { maybeSame } = await import(`${S}dedupe.mjs`);
const { graph } = await import(`${S}graph.mjs`);
const NOW = Date.parse('2026-12-01T10:00:00Z');
const profile = { places: ['Toronto'], includeOld: true, hn: false, yc: false, sweepHour: 0, search: { role: 'data engineer', place: 'Toronto' } };
const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');
const LI = { search: 'linkedin-job-search', posting: graph().rows.listingRead.tool };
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
const listing = (over = {}) => mkJob({ key: 'https://www.linkedin.com/jobs/view/900000009', url: 'https://www.linkedin.com/jobs/view/900000009', company: 'Northwind Labs', title: 'Data Engineer', desc: '', status: 'new', reviewRead: { rev: 'r', hash: 'h', at: '2026-12-01' }, hash: 'h', ...over });

const JS = 'openwebninja-jsearch';
const jsearchRun = (n) => { const f = fixture('router/job-postings.json'); return [{ ...f.step1.json, id: spec(n).id, __text: f.step1.text }, { ...f.step2.envelope, result: JSON.stringify(f.step2.envelope.result) }]; };
const planned = (query = 'data engineer jobs in Toronto', over = {}) => ({ tool: JS, input: { query, country: 'ca', days: 7, ...over } });
const search = (over = {}) => ({ tool: LI.search, input: { query: 'data engineer', location: 'Toronto, Canada', days: 7, ...over } });
const history = () => store.loadState().search.history;
const round = (list, f, over = {}) => paid.runPaid({ entries: entries(list), profile, fetch: fakeFetch({}), client: f.client, now: NOW, ...over });
const toolCalls = (f) => f.calls().filter((c) => c.tool).map((c) => c.tool);

test('the LinkedIn job search is planned like any paid search, and its rows are stored on their listings', async () => {
  reset();
  const f = fake([...jsearchRun('01'), spec('03'), run('linkedin-jobs.json')]);
  const res = await round([planned(), search()], f);
  assert.deepEqual(res.map((r) => [r.tool, r.status]), [[JS, 'ok'], [LI.search, 'ok']]);
  assert.deepEqual(f.calls().at(-1).input, { query: 'data engineer', location: 'Toronto, Canada', date_posted: 'week' });
  assert.deepEqual(history().map((h) => [h.input.tool, h.input.location || null]), [[JS, null], [LI.search, 'Toronto, Canada']]);
  const rows = Object.values(store.loadState().jobs).filter((j) => j.listingId);
  assert.deepEqual(rows.map((j) => [j.listingId, j.url, j.applyLinks.length]), [['900000001', 'https://www.linkedin.com/jobs/view/900000001', 1], ['900000002', 'https://www.linkedin.com/jobs/view/900000002', 1]], 'kept on the listing; the row of August is left out');
  assert.deepEqual(rows.map((j) => /data pipelines/.test(j.desc || '')), [true, false], 'the text of the search answer is stored, so no text call is needed for that row');
});

const busy = { status: 'failed', reason: 'the provider answered 503', providerError: '{"charged":false}' };
const paid404 = { status: 'failed', reason: 'The endpoint answered 404 on the paid request; whether it settled is unknown.', cost: ['provider price 0.003 USD'] };

test('a LinkedIn job search that fails is named in the search facts, and the other searches run', async () => {
  for (const [answer, status, reason, later] of [[busy, 'not_run', /503/, 'ok'], [paid404, 'held', /404/, 'not_run']]) {
    reset();
    const f = fake([spec('10'), answer, ...jsearchRun('11'), ...(later === 'ok' ? [spec('13'), run('linkedin-jobs.json')] : [])]);
    const res = await round([search(), planned(), search({ query: 'analytics engineer' })], f);
    assert.deepEqual(res.map((r) => [r.tool, r.status]), [[LI.search, status], [JS, 'ok'], [LI.search, later]]);
    const facts = searchstate.searchFacts(store.loadState(), profile, { rules: [], lessons: [] }, NOW);
    assert.match(JSON.stringify(facts.history.filter((h) => h.status === status)), reason);
  }
});

test('an empty LinkedIn answer is an empty search, and the other searches run', async () => {
  reset();
  const f = fake([spec('14'), { status: 'fulfilled', result: JSON.stringify({ status: 'OK', data: [] }) }, ...jsearchRun('15')]);
  const res = await round([search(), planned()], f);
  assert.deepEqual(res.map((r) => [r.tool, r.status]), [[LI.search, 'empty'], [JS, 'ok']]);
});

test('a router without the LinkedIn job search pays nothing for it, and the other searches run', async () => {
  reset();
  const f = fake([gone, ...jsearchRun('16')]);
  const res = await round([search(), planned()], f);
  assert.deepEqual(res.map((r) => [r.tool, r.status, r.paid === true]), [[LI.search, 'not_run', false], [JS, 'ok', true]]);
  assert.deepEqual(store.loadState().held, [], 'no held line for a search that paid nothing');
});

test('a place goes only with the LinkedIn job search', () => {
  assert.match(paid.validatePaidFile([planned('x', { location: 'Toronto' })]).faults[0], /location only goes with linkedin-job-search/);
});

test('the lookup of the employer page asks the posting for its apply link first, one time, and searches only when there is none off LinkedIn', async () => {
  const job = () => listing({ status: 'reviewed', desc: 'text', listingId: '900000009', reviewRead: undefined });
  reset([job()]);
  const f = fake([spec('31'), run('linkedin-posting.json')]);
  const res = await routed.routePage({ key: job().key, profile, client: f.client });
  assert.deepEqual(res, { spent: true, links: [{ title: 'Data Engineer', url: 'https://careers.northwind.example/jobs/data-engineer' }] });
  assert.deepEqual(f.calls().map((c) => c.tool || c.input), [LI.posting, { url: 'https://www.linkedin.com/jobs/view/900000009/' }]);
  assert.equal(store.loadState().paidCalls[0].need, 'listing_read');
  reset([job()]);
  const onLinkedIn = { output: { found: true, data: { descriptionText: 'text', applyUrl: 'https://www.linkedin.com/jobs/view/900000009/apply' } } };
  const exa = fixture('router/exa-search.json').step2.envelope;
  const g = fake([spec('32'), { status: 'fulfilled', result: JSON.stringify(onLinkedIn) }, { ...fixture('router/exa-search.json').step1.json, id: spec('33').id, __text: fixture('router/exa-search.json').step1.text }, { ...exa, result: typeof exa.result === 'string' ? exa.result : JSON.stringify(exa.result) }]);
  const next = await routed.routePage({ key: job().key, profile, client: g.client });
  assert.ok(next.links.length > 0 && next.links.every((l) => !/linkedin/.test(l.url)), JSON.stringify(next));
  assert.equal(g.calls().filter((c) => c.tool).map((c) => c.tool).join(), `${LI.posting},exa-search`);
});

test('a listing is read one time by the posting tool, by its id, and never by the page reader', async () => {
  for (const over of [{ listingId: '900000009' }, {}]) {
    reset([listing(over)]);
    const f = fake([spec('03'), run('linkedin-posting.json')]);
    const res = await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client });
    assert.equal(res.spent, true);
    assert.match(res.text, /data pipelines/);
    assert.deepEqual(f.calls().map((c) => c.tool || c.input), [LI.posting, { url: 'https://www.linkedin.com/jobs/view/900000009/' }]);
    assert.equal((await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client })).spent, false);
  }
});

test('the paid read gives the list again, so the same ad under another name shows once its text is there', async () => {
  const text = fixture('linkedin-posting.json').output.data.descriptionText.repeat(2);
  reset([mkJob({ key: 'https://jobs.example/9', url: 'https://jobs.example/9', company: 'Meridian Bank', title: 'Pipeline Developer', status: 'reviewed', desc: text.slice(0, -1) }), listing({ listingId: '900000009' })]);
  const answer = { output: { found: true, data: { descriptionText: text } } };
  const f = fake([spec('04'), { status: 'fulfilled', result: JSON.stringify(answer) }]);
  const res = await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client });
  assert.deepEqual(res.maybeSame.map((m) => m.company), ['Meridian Bank']);
});

test('while the router does not offer the posting tool, a listing is read by the page reader', async () => {
  const text = 'You build data pipelines for freight teams and own them on call. Five years of experience.';
  for (const job of [listing(), listing({ listingId: '900000009' })]) {
    reset([job]);
    const f = fake([gone, spec('61'), { status: 'fulfilled', result: JSON.stringify({ results: [{ url: job.url, text }] }) }]);
    const res = await routed.routeRead({ key: job.key, profile, fetch: fakeFetch({}), client: f.client });
    assert.deepEqual(f.calls().filter((c) => c.tool).map((c) => c.tool), [LI.posting, graph().rows.postingRead.tool]);
    assert.equal(res.spent, true, JSON.stringify(res));
  }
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

// A run of a listing read with its receipt: no routing fee for a call by tool id, and the service's payment.
const charged = (over = {}, amount = '$0.01') => ({ ...run('linkedin-posting.json'), cost: ['service price 0.01 USD'], receipt: { routingFee: { amount: '$0', paid: false }, service: { state: 'paid', amount } }, ...over });
const paidCalls = () => (store.loadState().paidCalls || []).map((c) => [c.need, c.cents, c.n]);

test('a paid listing read is recorded as a listing read, at what its receipt says was paid', async () => {
  reset([listing({ listingId: '900000009' })]);
  const f = fake([spec('70'), charged()]);
  await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client });
  assert.deepEqual(paidCalls(), [['listing_read', 1, 1]]);
});

const failed = { status: 'failed', reason: 'the provider answered 503', result: undefined };

test('a listing read that is held after its receipt confirms a charge is counted one time, and an unpaid one is not', async () => {
  for (const [answer, recorded] of [[charged(failed), [['listing_read', 1, 1]]], [{ ...failed, providerError: '{"charged":false}' }, []]]) {
    reset([listing({ listingId: '900000009' })]);
    const f = fake([spec('71'), answer]);
    await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client });
    assert.deepEqual(paidCalls(), recorded);
  }
});

test('the apply-link read is counted at what its receipt says was paid, also when it is held', async () => {
  const job = () => listing({ status: 'reviewed', desc: 'text', listingId: '900000009', reviewRead: undefined });
  const exa = fixture('router/exa-search.json');
  const search = [{ ...exa.step1.json, id: spec('72').id, __text: exa.step1.text }, { ...exa.step2.envelope, result: JSON.stringify(exa.step2.envelope.result) }];
  for (const [answers, recorded] of [[[charged()], [['listing_read', 1, 1]]], [[charged(failed), ...search], [['listing_read', 1, 1]]], [[{ ...failed, providerError: '{"charged":false}' }, ...search], []]]) {
    reset([job()]);
    const f = fake([spec('73'), ...answers]);
    await routed.routePage({ key: job().key, profile, client: f.client });
    assert.deepEqual(paidCalls().filter((c) => c[0] === 'listing_read'), recorded);
  }
});
