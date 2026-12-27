import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeFetch, tmpHome } from './helpers/env.mjs';

// The paid search of companies' own career sites. It pays with `tenjin pay`, which checks no spending limit, so these tests hold the
// limits, the counts and what is left. The payment command is a stub: no test makes a paid call.
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const paid = await import(`${S}paid.mjs`);
const cs = await import(`${S}careersites.mjs`);
const { ALL_SYSTEMS } = await import(`${S}boards.mjs`);

const NOW = Date.parse('2026-12-20T10:00:00Z');
const profile = { includeOld: true, hn: false, yc: false };
const reset = () => fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true });
const row = (n) => ({ title: `Backend Engineer ${n}`, organization: `Acme ${n}`, url: `https://careers.example.com/jobs/${n}`, source: 'workday', date_posted: '2026-12-19T08:00:00', locations_normalized: ['Toronto, Ontario, Canada'], description_text: `<p>Build services ${n}.</p>`, ai_salary_currency: 'CAD', ai_salary_min_value: 100000, ai_salary_max_value: 120000, ai_salary_unit_text: 'YEAR' });
const money = (atomic) => ({ atomic: String(atomic), usd: String(atomic / 1e6) });
// `tenjin status` and `tenjin pay`: the counts and the rows come from the test, and every payment is logged.
function stub({ counts = [0], cap = 1e6, budget = null, committed = 0, balance = 5e6, enabled = true, fail = null, unread = false } = {}) {
  const calls = [];
  let spent = 0;
  let next = 0;
  const run = (args) => {
    if (args[0] === 'status') return { code: 0, stdout: unread ? 'no' : JSON.stringify({ ok: true, data: { enabled, caps: { maxAutoSpend: money(cap) }, wallet: { balance: money(balance) }, window: { committed: money(committed + spent), reserved: money(0), budget: budget === null ? null : money(budget) } } }) };
    const url = new URL(args[1]);
    const price = Math.round(Number(args[args.indexOf('--max-price') + 1]) * 1e6);
    const rows = url.searchParams.get('limit');
    calls.push({ url, price, rows: rows === null ? null : Number(rows), offset: Number(url.searchParams.get('offset')) });
    const f = fail && fail(calls.length);
    if (f) return { code: 1, stdout: JSON.stringify({ ok: false, error: f }) };
    spent += price;
    const body = rows === null ? { count: counts[Math.min(next++, counts.length - 1)] } : Array.from({ length: Number(rows) }, (_, i) => row(Number(url.searchParams.get('offset')) + i + 1));
    return { code: 0, stdout: JSON.stringify({ ok: true, data: { body } }) };
  };
  return { run, calls };
}
const entry = (input = {}) => paid.validatePaidFile([{ tool: 'career-sites', input: { query: '"backend engineer"', place: 'Toronto', ...input } }]).entries;
const search = async (s, { input, now = NOW } = {}) => (await paid.runPaid({ entries: entry(input), profile, fetch: fakeFetch({}), now, pay: s.run }))[0];
const jobs = () => Object.values(store.loadState().jobs);

test('a count of zero pays for the count only and stores nothing', async () => {
  reset();
  const s = stub({ counts: [0] });
  const r = await search(s);
  assert.equal(r.status, 'empty');
  assert.deepEqual(s.calls.map((c) => [c.price, c.rows]), [[2000, null]]);
  assert.equal(store.loadState().search.history[0].cents, 0.2);
});

test('after the count it asks for exactly that many postings, for that price, and stores them with their hiring system', async () => {
  reset();
  const s = stub({ counts: [3] });
  const r = await search(s);
  assert.deepEqual([r.status, r.found, r.new], ['ok', 3, 3]);
  assert.deepEqual(s.calls.map((c) => [c.price, c.rows]), [[2000, null], [22500, 3]]);
  assert.equal(s.calls[1].url.searchParams.get('description_format'), 'text');
  assert.equal(s.calls[1].url.searchParams.get('date_created_gte'), '2026-06-23T10:00:00'); // the first run takes everything still open, 180 days
  const [j] = jobs();
  assert.equal(j.hiringSystem, 'workday');
  assert.equal(j.url, 'https://careers.example.com/jobs/1');
  assert.match(j.desc, /^Build services 1/);
  assert.match(JSON.stringify(j.salary), /100000/);
  const h = store.loadState().search.history[0];
  assert.deepEqual([h.cents, h.rows, h.left, h.systems], [2.45, 3, 0, { workday: 3 }]);
});

test('no hiring system that the free sweep reads is asked for', async () => {
  reset();
  const s = stub({ counts: [0] });
  await search(s);
  const out = s.calls[0].url.searchParams.get('exclude_source').split(',');
  assert.deepEqual(out, ALL_SYSTEMS.map((n) => (n === 'lever' ? 'lever.co' : n)));
});

test('a remote entry asks for remote work in its place, and is its own search', async () => {
  reset();
  const s = stub({ counts: [0] });
  await search(s);
  await search(s, { input: { place: 'Canada', remote: true }, now: NOW + 1000 });
  assert.equal(s.calls[0].url.searchParams.get('ai_work_arrangement'), null);
  assert.equal(s.calls[1].url.searchParams.get('ai_work_arrangement'), 'Remote OK,Remote Solely');
  assert.equal(s.calls[1].url.searchParams.get('location'), 'Canada');
  assert.equal(s.calls[1].url.searchParams.get('date_created_gte'), '2026-06-23T10:00:01');
});

test('the same search again reads from an hour before its last good run, and a posting already stored is known', async () => {
  reset();
  await search(stub({ counts: [2] }));
  const s = stub({ counts: [2] });
  const r = await search(s, { now: NOW + 86400000 });
  assert.equal(s.calls[0].url.searchParams.get('date_created_gte'), '2026-12-20T09:00:00');
  assert.deepEqual([r.status, r.new, jobs().length], ['ok', 0, 2]);
});

test('a refused payment pays nothing and is not held; a failed one after sending is held', async () => {
  reset();
  const refused = stub({ counts: [3], fail: () => ({ code: 'REFUSED', message: 'no' }) });
  assert.deepEqual([(await search(refused)).status, store.loadState().held.length], ['not_run', 0]);
  const sent = stub({ counts: [3], fail: (n) => (n === 2 ? { code: 'PAYMENT_FAILED', message: 'the server answered 500' } : null) });
  const r = await search(sent);
  assert.deepEqual([r.status, store.loadState().held.length, jobs().length], ['held', 1, 0]);
});

test('unreadable limits, paused tools or a spent daily limit: nothing is paid', async () => {
  for (const opts of [{ unread: true }, { enabled: false }, { budget: 1e6, committed: 999500 }, { balance: 0 }]) {
    reset();
    const s = stub({ counts: [3], ...opts });
    assert.equal((await search(s)).status, 'not_run', JSON.stringify(opts));
    assert.equal(s.calls.length, 0);
  }
});

test('each payment stays under the limit for one call, and the daily limit ends the buying: the rest is recorded, said, and bought by the next run', async () => {
  reset();
  // 10 cents a call (13 postings) and 30 cents left today
  const first = stub({ counts: [40], cap: 100000, budget: 1e6, committed: 1e6 - 2000 - 295000 });
  const r = await search(first);
  assert.deepEqual(first.calls.map((c) => c.rows), [null, 13, 13, 13]);
  assert.ok(first.calls.every((c) => c.price <= 100000));
  assert.deepEqual([r.status, r.new, r.extra.left, r.extra.leftBy], ['ok', 39, 1, 'the daily limit']);
  const [printed] = paid.printedResults([r]);
  assert.deepEqual([printed.left, printed.kept, 'pending' in printed], [1, 39, false]);
  const second = stub({ counts: [0] });
  const r2 = await search(second, { now: NOW + 3600000 });
  assert.deepEqual(second.calls.map((c) => [c.rows, c.rows ? c.offset : null]), [[null, null], [1, 39]]);
  assert.equal(second.calls[1].url.searchParams.get('date_created_lt'), '2026-12-20T10:00:00');
  assert.deepEqual([r2.status, r2.new, r2.extra.left, jobs().length], ['ok', 1, 0, 40]);
});

test('a left window older than the source keeps a posting is given up and counted', async () => {
  reset();
  const s = stub({ counts: [20], budget: 1e6, committed: 1e6 - 2000 - 75000 });
  const r = await search(s);
  assert.deepEqual([r.new, r.extra.left, r.extra.leftBy], [10, 10, 'the daily limit']);
  const later = stub({ counts: [0] });
  const r2 = await search(later, { now: NOW + 200 * 86400000 });
  assert.deepEqual([later.calls.length, r2.extra.expired], [1, 10]);
});

test('a skills search asks for the words in the text, and never counts them over more than a month', async () => {
  reset();
  const s = stub({ counts: [2] });
  await search(s, { input: { skills: 'golang' } });
  assert.deepEqual(s.calls.map((c) => [c.url.searchParams.get('time_frame'), c.url.searchParams.get('description'), c.rows]), [['1m', 'golang', null], ['6m', 'golang', 2]]);
  assert.equal(s.calls[0].url.searchParams.get('date_created_gte'), '2026-11-19T10:00:00');
  const again = stub({ counts: [0] });
  await search(again, { input: { skills: 'golang' }, now: NOW + 86400000 });
  assert.equal(again.calls[0].url.searchParams.get('time_frame'), '7d');
});

test('a posting that is still open is kept however old, also for a person with a date window', async () => {
  reset();
  const [r] = await paid.runPaid({ entries: entry(), profile: { hn: false, yc: false, windowDays: 14 }, fetch: fakeFetch({}), now: Date.parse('2027-03-01T10:00:00Z'), pay: stub({ counts: [2] }).run });
  assert.deepEqual([r.status, r.new], ['ok', 2]);
});

test('a count that fails keeps what a limit left before', async () => {
  reset();
  await search(stub({ counts: [20], budget: 1e6, committed: 1e6 - 2000 - 97500 }));
  await search(stub({ fail: () => ({ code: 'PAYMENT_FAILED', message: 'x' }) }), { now: NOW + 3600000 });
  const next = stub({ counts: [0] });
  await search(next, { now: NOW + 7200000 });
  assert.deepEqual(next.calls.map((c) => c.rows), [null, 7]);
});

test('the level and the work arrangement that the model writes go to the source as written, and no other value does', async () => {
  reset();
  const s = stub({ counts: [0] });
  await search(s, { input: { level: ['10+', '5-10'], arrangement: ['Hybrid'] } });
  assert.deepEqual([s.calls[0].url.searchParams.get('ai_experience_level'), s.calls[0].url.searchParams.get('ai_work_arrangement')], ['10+,5-10', 'Hybrid']);
  await search(s);
  assert.deepEqual([s.calls[1].url.searchParams.get('ai_experience_level'), s.calls[1].url.searchParams.get('ai_work_arrangement')], [null, null]);
  assert.match(paid.validatePaidFile([{ tool: 'career-sites', input: { query: 'a', level: ['senior'] } }]).faults.join(), /is a list of 0-2/);
});

test('a place is only for this search, and it is checked', () => {
  assert.match(paid.validatePaidFile([{ tool: 'exa-search', input: { query: 'a', place: 'Toronto' } }]).faults.join(), /only goes with career-sites/);
  assert.equal(entry()[0].days, 180);
  assert.match(paid.validatePaidFile([{ tool: 'exa-search', input: { query: 'a', skills: 'go' } }]).faults.join(), /only goes with career-sites/);
});
