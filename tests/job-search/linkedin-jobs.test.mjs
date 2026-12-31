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
const listing = (over = {}) => mkJob({ key: 'https://www.linkedin.com/jobs/view/900000009', url: 'https://www.linkedin.com/jobs/view/900000009', company: 'Northwind Labs', title: 'Data Engineer', desc: '', status: 'new', reviewRead: { rev: 'r', hash: 'h', at: '2026-12-01' }, hash: 'h', ...over });

const { toolCents } = await import(`${S}prices.mjs`);
const JS = 'openwebninja-jsearch';
const J = toolCents(JS);
const LICENTS = toolCents(LI.search);
const jsearchRun = (n) => { const f = fixture('router/job-postings.json'); return [{ ...f.step1.json, id: spec(n).id, __text: f.step1.text }, { ...f.step2.envelope, result: JSON.stringify(f.step2.envelope.result) }]; };
const planned = (query = 'data engineer jobs in Toronto', over = {}) => ({ tool: JS, input: { query, country: 'ca', days: 7, ...over } });
const history = () => store.loadState().search.history;
const round = (list, f, over = {}) => paid.runPaid({ entries: entries(list), profile, fetch: fakeFetch({}), client: f.client, now: NOW, ...over });
const toolCalls = (f) => f.calls().filter((c) => c.tool).map((c) => c.tool);

test('the twin takes the role and the place of the planned search, and nothing else', () => {
  const of = (input) => { const t = paid.twinOf(entries([{ tool: JS, input }])[0]); return [t.query, t.location || null, t.remote]; };
  assert.deepEqual(of({ query: 'data engineer jobs in Toronto', country: 'ca' }), ['data engineer', 'Toronto, Canada', false]);
  assert.deepEqual(of({ query: 'data engineer', country: 'ca', remote: true }), ['data engineer', 'Canada', true]);
  assert.deepEqual(of({ query: 'data engineer' }), ['data engineer', null, false]);
  assert.equal(paid.twinOf(entries([{ tool: 'exa-search', input: { query: 'x' } }])[0]), null);
});

test('each planned job search runs on LinkedIn too, after the planned ones, one time for the same role and place, and drops an old row', async () => {
  reset();
  const f = fake([...jsearchRun('01'), ...jsearchRun('02'), spec('03'), run('linkedin-jobs.json')]);
  const res = await round([planned(), planned('data engineer jobs in Toronto', { days: 14 })], f);
  assert.deepEqual(res.map((r) => [r.tool, r.index, r.status, r.twinOf || null]), [[JS, 0, 'ok', null], [JS, 1, 'ok', null], [LI.search, 0, 'ok', res[0].search]]);
  assert.deepEqual(toolCalls(f), [JS, JS, LI.search]);
  assert.deepEqual(f.calls().at(-1).input, { query: 'data engineer', location: 'Toronto, Canada', date_posted: 'week' });
  assert.deepEqual(history().map((h) => [h.input.tool, h.status, h.twinOf || null]), [[JS, 'ok', null], [JS, 'ok', null], [LI.search, 'ok', res[0].search]]);
  const rows = Object.values(store.loadState().jobs).filter((j) => j.listingId);
  assert.deepEqual(rows.map((j) => [j.listingId, j.url, j.applyLinks.length]), [['900000001', 'https://www.linkedin.com/jobs/view/900000001', 1], ['900000002', 'https://www.linkedin.com/jobs/view/900000002', 1]], 'kept on the listing; the row of August is left out, the undated one stays');
  assert.deepEqual(rows.map((j) => /data pipelines/.test(j.desc || '')), [true, false], 'the text of the search answer is stored, so no text call is needed for that row');
  const again = fake([...jsearchRun('04')]);
  assert.equal((await round([planned()], again)).length, 1, 'the same twin ran in this period');
});

const flush = (f, at = NOW + 60000) => paid.runPaid({ entries: [], waited: paid.waitingSearches(), profile, fetch: fakeFetch({}), client: f.client, now: at });
const spentCents = () => Math.round(history().filter((h) => h.paid).reduce((n, h) => n + toolCents(h.input.tool), 0) * 10) / 10;

test('under a limit a twin waits until every paid file of the round has run, so planned and added searches never pass it', async () => {
  reset();
  const limitCents = 2 * J + LICENTS;
  const one = fake([...jsearchRun('05')]);
  const first = await round([planned()], one, { limitCents });
  assert.deepEqual(first.map((r) => [r.tool, r.status]), [[JS, 'ok'], [LI.search, 'waits']]);
  const two = fake([...jsearchRun('06')]);
  assert.deepEqual((await round([planned('platform engineer jobs in Toronto')], two)).map((r) => r.status), ['ok', 'waits'], 'a later file names no limit and keeps the round\'s');
  const end = fake([spec('07'), run('linkedin-jobs.json')]);
  const res = await flush(end);
  assert.deepEqual(res.map((r) => [r.tool, r.status, r.twinOf]), [[LI.search, 'ok', first[0].search], [LI.search, 'not_run', 's2']]);
  assert.match(res[1].reason, /no room left under the spend limit/);
  assert.equal(spentCents(), Math.round(limitCents * 10) / 10);
  assert.deepEqual(paid.waitingSearches(), [], 'they run one time');
});

test('J search round --done runs the twins that waited, keeps the round open until their jobs are judged, and then closes it', async () => {
  reset();
  await round([planned()], fake([...jsearchRun('08')]), { limitCents: 100, now: Date.now() });
  // a tenjin on the path of this test's own HOME: ready, and its router answers from the script
  const f = fake([spec('09'), run('linkedin-jobs.json')]);
  const bin = path.join(home, '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'tenjin'), `#!/bin/sh\ncase "$1" in\n --version) echo 0.1.0-alpha.39;;\n install) echo "--fund";;\n balance) echo '{"ok":true,"data":{"balance":{"usd":"5"}}}';;\n mcp) exec "${f.client.bin}" "$@";;\n *) exit 1;;\nesac\n`, { mode: 0o755 });
  const done = runJobs(home, ['search', 'round', '--done'], { offline: true });
  assert.equal(done.code, 0, done.stdout + done.stderr);
  assert.match(done.json.next, /judge the new jobs .*then run J search round --done again/);
  assert.equal(done.json.linkedin[0].status, 'ok');
  assert.equal(store.loadState().search.rounds.length, 0, 'the round is still open');
  const stored = Object.values(store.loadState().jobs).filter((j) => j.foundBy === done.json.linkedin[0].search);
  assert.ok(stored.length > 0 && stored.every((j) => j.status === 'new'), 'they wait for the same check as every new job');
  const work = runJobs(home, ['work', '--commit', '--groups', path.join(home, 'slices')], { offline: true }).json;
  assert.match(JSON.stringify(work.calls), /slice/, 'and the check hands them out');
  const again = runJobs(home, ['search', 'round', '--done'], { offline: true });
  assert.equal(store.loadState().search.rounds.length, 1);
  assert.match(again.json.next, /closed/);
  fs.rmSync(bin, { recursive: true });
});

const two = () => [planned(), planned('platform engineer jobs in Toronto')];
const statuses = (res) => res.map((r) => `${r.tool === JS ? 'planned' : 'twin'} ${r.status}`);

test('a planned search that does not fit in the limit is not paid and says so', async () => {
  reset();
  const f = fake([...jsearchRun('10')]);
  const res = await round(two(), f, { limitCents: J });
  assert.deepEqual(statuses(res), ['planned ok', 'planned not_run', 'twin waits', 'twin waits']);
  assert.match(res[1].reason, /no room left under the spend limit of .* cents: not sent/);
  assert.equal(toolCalls(f).length, 1);
  assert.equal(spentCents(), J);
  assert.deepEqual((await flush(fake([]))).map((r) => r.status), ['not_run', 'not_run']);
  reset();
  assert.deepEqual(statuses(await round(two(), fake([]), { limitCents: 0 })), ['planned not_run', 'planned not_run', 'twin waits', 'twin waits']);
});

test('a later file of the round, and one after the first --done, keep the limit; the next round has none', async () => {
  reset();
  await round([planned()], fake([...jsearchRun('11')]), { limitCents: J + LICENTS });
  const second = await round([planned('platform engineer jobs in Toronto')], fake([...jsearchRun('12')]));
  assert.deepEqual(statuses(second), ['planned ok', 'twin waits']);
  await flush(fake([]));
  const after = await round([planned('analytics engineer jobs in Toronto')], fake([]), { now: NOW + 120000 });
  assert.deepEqual(statuses(after), ['planned not_run', 'twin waits']);
  assert.equal(spentCents(), Math.round((J + LICENTS) * 10) / 10);
  store.updateState((s) => searchstate.endRound(s, { now: NOW + 180000 }));
  const next = await round([planned('ml engineer jobs in Toronto')], fake([...jsearchRun('13'), spec('14'), run('linkedin-jobs.json')]), { now: NOW + 240000 });
  assert.deepEqual(statuses(next), ['planned ok', 'twin ok']);
});

test('a posting read counts against the same limit and is refused when no room is left', async () => {
  reset([listing()]);
  const at = { now: Date.now() };
  await round([planned()], fake([...jsearchRun('15')]), { limitCents: J, ...at });
  const f = fake([]);
  assert.deepEqual(await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client }), { spent: false, why: 'no room left under the spend limit of this round: not sent' });
  assert.equal(f.calls().length, 0);
  reset([listing()]);
  await paid.runPaid({ entries: [], limitCents: 0.3, profile, fetch: fakeFetch({}), client: fake([]).client, ...at });
  const g = fake([spec('16'), { status: 'fulfilled', result: JSON.stringify({ output: { found: true, data: { descriptionText: 'You build data pipelines for freight teams and own them on call. Five years of experience.' } } }) }]);
  assert.equal((await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: g.client })).spent, true);
  assert.deepEqual(statuses(await round([planned('platform engineer jobs in Toronto')], fake([]), at)), ['planned not_run', 'twin waits']);
});

test('a failed twin is answered by the second source, one time, and both calls stay on record', async () => {
  reset();
  const busy = { status: 'failed', reason: 'the provider answered 503', providerError: '{"charged":false}' };
  const f = fake([...jsearchRun('09'), spec('10'), busy, spec('11'), run('linkedin-jobs-index.json')]);
  const res = await round([planned('data engineer', { remote: true })], f);
  assert.deepEqual(res.map((r) => [r.tool, r.status]), [[JS, 'ok'], [LI.search, 'not_run'], [LI.second, 'ok']]);
  assert.deepEqual(f.calls().at(-1).input, { query: 'data engineer', limit: 25, location: 'Canada', workplaceType: 'remote', postedLimit: 'week' });
  assert.deepEqual(history().map((h) => [h.input.tool, h.twinOf || null]), [[JS, null], [LI.search, res[0].search], [LI.second, res[0].search]]);
  assert.match(history()[1].reason, /503/);
});

test('there is no third call: a 429 is not sent again, and after a second source that fails no other twin is sent', async () => {
  reset();
  const tooMany = { status: 'failed', reason: '429 too many requests', providerError: '{"charged":false}' };
  const f = fake([...jsearchRun('12'), ...jsearchRun('13'), spec('14'), tooMany, spec('15'), tooMany]);
  const res = await round([planned(), planned('platform engineer jobs in Toronto')], f);
  assert.deepEqual(res.map((r) => r.status), ['ok', 'ok', 'not_run', 'not_run', 'not_run']);
  assert.deepEqual(toolCalls(f), [JS, JS, LI.search, LI.second]);
});

test('a router with neither LinkedIn tool pays nothing for a twin and the planned searches are as before', async () => {
  reset();
  const f = fake([...jsearchRun('16'), gone, gone]);
  const res = await round([planned()], f);
  assert.deepEqual(res.map((r) => [r.tool, r.status, r.paid === true]), [[JS, 'ok', true], [LI.search, 'not_run', false], [LI.second, 'not_run', false]]);
  assert.match(res[1].reason, /no tool has this id/);
  assert.deepEqual(store.loadState().held, [], 'no held line for a search that paid nothing');
});

test('after needs_approval no twin is sent', async () => {
  reset();
  const f = fake([jsearchRun('17')[0], { status: 'needs_approval', reason: 'the limit of the person is reached' }]);
  const res = await round([planned()], f);
  assert.deepEqual([res.map((r) => r.status), f.calls().length], [['needs_approval', 'not_run'], 2]);
});

test('neither LinkedIn tool is a tool to plan with', () => {
  for (const tool of [LI.search, LI.second]) {
    assert.match(paid.validatePaidFile([{ tool, input: { query: 'x' } }]).faults[0], /tool must be one of/);
    assert.equal(paid.TOOL_IDS().includes(tool), false);
  }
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

// ---- the round's limit across processes and days ----------------------------------------------------------------------------------
const late = new Date(2026, 11, 1, 23, 50).getTime();
const early = new Date(2026, 11, 2, 0, 10).getTime();

test('a limit holds past midnight while the round is open, with the flag and without it', async () => {
  reset();
  await round([planned()], fake([...jsearchRun('41')]), { limitCents: J, now: late });
  const without = await round([planned('platform engineer jobs in Toronto')], fake([]), { now: early });
  assert.deepEqual(statuses(without), ['planned not_run', 'twin waits']);
  const repeated = await round([planned('ml engineer jobs in Toronto')], fake([]), { now: early, limitCents: J });
  assert.deepEqual(statuses(repeated), ['planned not_run', 'twin waits']);
  const same = await round([planned()], fake([]), { now: early });
  assert.match(same[1].reason, /already waits/);
  assert.equal(spentCents(), J);
});

test('an apply link call counts against the limit and is not sent with no room', async () => {
  reset([listing({ status: 'reviewed', desc: 'text', reviewRead: undefined })]);
  await paid.runPaid({ entries: [], limitCents: 0, profile, fetch: fakeFetch({}), client: fake([]).client });
  const f = fake([spec('42'), { status: 'fulfilled', result: JSON.stringify({ results: [] }) }]);
  const res = await routed.routePage({ key: listing().key, profile, client: f.client });
  assert.equal(res.applyLink, 'no room left under the spend limit of this round: not sent');
  assert.ok(!f.calls().some((c) => c.tool === LI.posting), 'the posting was not asked');
  assert.equal(store.loadState().jobs[listing().key].routedTried?.apply_link, undefined);
});

test('two files side by side share the last room and pay for one pair one time', async () => {
  reset();
  const now = Date.now();
  const files = ['43', '44'].map((n) => fake([...jsearchRun(n), spec(`${n}`), run('linkedin-jobs.json')]));
  const [a, b] = await Promise.all(files.map((f) => round([planned()], f, { now })));
  assert.equal([...a, ...b].filter((r) => r.tool === LI.search && r.status === 'ok').length, 1);
  assert.match([...a, ...b].find((r) => r.tool === LI.search && r.status === 'not_run').reason, /ran already/);
  reset();
  const three = await Promise.all(['45', '46', '47'].map((n) => round([planned(`role${n} engineer jobs in Toronto`)], fake([...jsearchRun(n)]), { now, limitCents: 2 * J })));
  assert.deepEqual(three.map((r) => r[0].status).sort(), ['not_run', 'ok', 'ok']);
  assert.match(three.flat().find((r) => r.status === 'not_run').reason, /limit of 0\.6 cents/);
});

test('an added search that was paid and then failed is not paid again in the period', async () => {
  reset();
  const bad = { status: 'failed', reason: 'the seller answered 500' };
  await round([planned()], fake([...jsearchRun('48'), spec('49'), bad, spec('50'), bad]));
  const again = await round([planned()], fake([...jsearchRun('51')]), { now: NOW + 60000 });
  assert.deepEqual(statuses(again), ['planned ok']);
});

test('the country of the planned search goes with a place that does not name it', () => {
  const at = (query, country) => paid.twinOf(entries([{ tool: JS, input: { query, country } }])[0]).location;
  assert.equal(at('data engineer jobs in London', 'ca'), 'London, Canada');
  assert.equal(at('data engineer jobs in Toronto, Canada', 'ca'), 'Toronto, Canada');
  assert.equal(at('data engineer jobs in London, UK', 'gb'), 'London, UK');
  assert.equal(at('data engineer jobs in Austin', 'us'), 'Austin, United States');
});

// ---- J itself ----------------------------------------------------------------------------------------------------------------------
const cli = (args) => runJobs(home, args, { offline: true });
const standIn = (f) => {
  const bin = path.join(home, '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'tenjin'), `#!/bin/sh\ncase "$1" in\n --version) echo 0.1.0-alpha.39;;\n install) echo "--fund";;\n balance) echo '{"ok":true,"data":{"balance":{"usd":"5"}}}';;\n mcp) exec "${f.client.bin}" "$@";;\n *) exit 1;;\nesac\n`, { mode: 0o755 });
  return () => fs.rmSync(bin, { recursive: true });
};
const fileOf = (list) => { const p = path.join(home, `paid-${list.length}.json`); fs.writeFileSync(p, JSON.stringify(list)); return p; };

test('--limit-cents through J holds for the next command, and its error names the round', async () => {
  reset();
  const off = standIn(fake([...jsearchRun('52')]));
  assert.match(cli(['search', 'paid', '--file', fileOf([planned()]), '--limit-cents', 'abc']).json.error, /the paid searches of the whole round may cost/);
  const first = cli(['search', 'paid', '--file', fileOf([planned()]), '--limit-cents', String(J)]);
  assert.deepEqual(statuses(first.json.results), ['planned ok', 'twin waits'], first.stdout + first.stderr);
  const second = cli(['search', 'paid', '--file', fileOf([planned('platform engineer jobs in Toronto')])]);
  assert.deepEqual(statuses(second.json.results), ['planned not_run', 'twin waits']);
  off();
});

test('--done with the paid searches unable to run names the waiting searches and closes the round', async () => {
  reset();
  await round([planned()], fake([...jsearchRun('53')]), { limitCents: 100 });
  const done = cli(['search', 'round', '--done']);
  assert.equal(done.code, 0, done.stdout + done.stderr);
  assert.match(done.json.unrun, /1 LinkedIn search\(es\) that waited did not run, because paid searches cannot run now \(missing\)/);
  assert.equal(store.loadState().search.rounds.length, 1);
  assert.equal(store.loadState().search.open, undefined);
});

test('--done with an approval needed keeps the search waiting, and the --done after a yes sends it', async () => {
  reset();
  await round([planned()], fake([...jsearchRun('54')]), { limitCents: 100, now: Date.now() });
  let off = standIn(fake([spec('55'), { status: 'needs_approval', reason: 'the limit of the person is reached' }]));
  const done = cli(['search', 'round', '--done']);
  off();
  assert.equal(done.code, 4, done.stdout + done.stderr);
  assert.match(done.json.next, /needs the person's approval.*yes or no, run J search round --done again/);
  assert.equal(done.json.linkedin[0].status, 'needs_approval');
  assert.equal(store.loadState().search.rounds.length, 0);
  assert.equal(paid.waitingSearches().length, 1);
  const yes = fake([spec('56'), run('linkedin-jobs.json')]);
  off = standIn(yes);
  const sent = cli(['search', 'round', '--done']);
  off();
  assert.equal(sent.json.linkedin[0].status, 'ok', sent.stdout);
  assert.deepEqual(toolCalls(yes), [LI.search]);
  assert.deepEqual(paid.waitingSearches(), []);
});

test('a waiting search that needs the approval a second time is dropped, and the round closes', async () => {
  reset();
  const two = [planned(), planned('platform engineer jobs in Toronto')];
  await round(two, fake([...jsearchRun('57'), ...jsearchRun('58')]), { limitCents: 100, now: Date.now() });
  const no = () => standIn(fake([spec('59'), { status: 'needs_approval', reason: 'the limit of the person is reached' }]));
  let off = no();
  assert.equal(cli(['search', 'round', '--done']).code, 4);
  off();
  off = no();
  const second = cli(['search', 'round', '--done']);
  off();
  assert.equal(second.code, 0, second.stdout + second.stderr);
  assert.match(second.json.unrun, /approval a second time/);
  assert.equal(store.loadState().search.rounds.length, 1);
});

test('a listing read that falls back to the page reader and pays nothing gives back only what it took', async () => {
  reset([listing()]);
  const now = Date.now();
  await round([planned()], fake([...jsearchRun('71')]), { limitCents: 2 * J, now });
  const held = () => searchstate.searchOf(store.loadState()).open.spent;
  assert.equal(held(), J);
  for (let k = 0; k < 2; k += 1) {
    const f = fake([gone, spec('72'), { status: 'failed', reason: 'provider refused', providerError: '{"charged":false}' }]);
    assert.equal((await routed.routeRead({ key: listing().key, profile, fetch: fakeFetch({}), client: f.client })).spent, false);
    assert.equal(held(), J);
  }
});

test('a post search that ends as an unpaid "not found" gives its room back', async () => {
  reset();
  const nf = { status: 'failed', reason: 'the provider answered 404', providerStatus: 404, providerError: '{"code":"provider_rejected_request","message":"not found","charged":false}' };
  const now = Date.now();
  const [r] = await round([{ tool: 'anyapi-linkedin-search-posts', input: { query: 'x hiring' } }], fake([spec('73'), nf]), { limitCents: J, now });
  assert.deepEqual([r.status, r.paid], ['empty', false]);
  assert.equal(searchstate.searchOf(store.loadState()).open.spent, 0);
  assert.equal((await round([planned()], fake([...jsearchRun('74')]), { now: now + 1000 }))[0].status, 'ok');
});
