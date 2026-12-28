import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeFetch, tmpHome } from './helpers/env.mjs';

// The paid search of companies' own career sites: two router tools called by id, paid by the posting that is asked for. These tests hold
// the counts, the batches and what is left. The router client is a stub: no test makes a paid call.
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const paid = await import(`${S}paid.mjs`);
const cs = await import(`${S}careersites.mjs`);
const { ALL_SYSTEMS } = await import(`${S}boards.mjs`);
const { renderReport } = await import(`${S}report.mjs`);

const NOW = Date.parse('2026-12-20T10:00:00Z');
const profile = { includeOld: true, hn: false, yc: false };
const reset = () => fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true });
const row = (n) => ({ title: `Backend Engineer ${n}`, organization: `Acme ${n}`, url: `https://careers.example.com/jobs/${n}`, source: 'workday', date_posted: '2026-12-19T08:00:00', locations_normalized: ['Toronto, Ontario, Canada'], description_text: `<p>Build services ${n}.</p>`, ai_salary_currency: 'CAD', ai_salary_min_value: 100000, ai_salary_max_value: 120000, ai_salary_unit_text: 'YEAR' });
// The router: a spec with an offer for a tool id, then one run. `approveUpTo` is the number of paid runs before it asks for approval.
function stub({ counts = [0], approveUpTo = Infinity, fail = null, missing = false } = {}) {
  const calls = [];
  const refused = [];
  let next = 0;
  let tool = null;
  const client = {
    timeouts: { query: 1, run: 1, contentionRetry: 1 },
    start: async () => { if (missing) throw Object.assign(new Error('not installed'), { code: 'tenjin_missing' }); },
    close: async () => {},
    request: async (args) => {
      if (args.tool) { tool = args.tool; return { status: 'spec', id: `offer-${calls.length}` }; }
      const input = args.input;
      if (calls.length >= approveUpTo) {
        refused.push({ tool, input });
        return { status: 'needs_approval', reason: 'One call to Fantastic.jobs costs $0.75. That is over the $0.5 this machine pays for one call without asking, so nothing was paid.' };
      }
      calls.push({ tool, input, rows: input.limit ?? null, offset: input.offset });
      const f = fail && fail(calls.length);
      if (f) return f;
      const body = tool === 'career-site-job-count' ? { count: typeof counts === 'function' ? counts(input) : counts[Math.min(next++, counts.length - 1)] } : Array.from({ length: input.limit }, (_, i) => row(input.offset + i + 1));
      return { status: 'fulfilled', result: JSON.stringify(body) };
    },
  };
  return { client, calls, refused };
}
const entry = (input = {}) => paid.validatePaidFile([{ tool: 'career-sites', input: { query: '"backend engineer"', place: 'Toronto', ...input } }]).entries;
const search = async (s, { input, now = NOW } = {}) => (await paid.runPaid({ entries: entry(input), profile, fetch: fakeFetch({}), now, client: s.client }))[0];
const jobs = () => Object.values(store.loadState().jobs);

test('a count of zero pays for the count only and stores nothing', async () => {
  reset();
  const s = stub({ counts: [0] });
  const r = await search(s);
  assert.equal(r.status, 'empty');
  assert.deepEqual(s.calls.map((c) => [c.tool, c.rows]), [['career-site-job-count', null]]);
  assert.equal(store.loadState().search.history[0].cents, 0.2);
});

test('after the count it asks for exactly that many postings, for that price, and stores them with their hiring system', async () => {
  reset();
  const s = stub({ counts: [3] });
  const r = await search(s);
  assert.deepEqual([r.status, r.found, r.new], ['ok', 3, 3]);
  assert.deepEqual(s.calls.map((c) => [c.tool, c.rows]), [['career-site-job-count', null], ['career-site-job-search', 3]]);
  assert.equal('description_format' in s.calls[1].input, false); // the row sets it
  assert.equal(s.calls[1].input.date_created_gte, '2026-06-23T10:00:00'); // the first run takes everything still open, 180 days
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
  const out = s.calls[0].input.exclude_source.split(',');
  assert.deepEqual(out, ALL_SYSTEMS.map((n) => (n === 'lever' ? 'lever.co' : n)));
});

test('a remote entry asks for remote work in its place, and is its own search', async () => {
  reset();
  const s = stub({ counts: [0] });
  await search(s);
  await search(s, { input: { place: 'Canada', remote: true }, now: NOW + 1000 });
  assert.equal(s.calls[0].input.ai_work_arrangement, undefined);
  assert.equal(s.calls[1].input.ai_work_arrangement, 'Remote OK,Remote Solely');
  assert.equal(s.calls[1].input.location, 'Canada');
  assert.equal(s.calls[1].input.date_created_gte, '2026-06-23T10:00:01');
});

test('the same search again reads from an hour before its last good run, and a posting already stored is known', async () => {
  reset();
  await search(stub({ counts: [2] }));
  const s = stub({ counts: [2] });
  const r = await search(s, { now: NOW + 86400000 });
  assert.equal(s.calls[0].input.date_created_gte, '2026-12-20T09:00:00');
  assert.deepEqual([r.status, r.new, jobs().length], ['ok', 0, 2]);
});

test('an entry with days never buys again what an earlier run of the same search read', async () => {
  reset();
  // two postings that the source first saw three days before the first run
  const seen = Date.parse('2026-12-17T10:00:00Z');
  const counts = (input) => (seen >= Date.parse(`${input.date_created_gte}Z`) && seen < Date.parse(`${input.date_created_lt}Z`) ? 2 : 0);
  const first = stub({ counts });
  await search(first, { input: { days: 7 } });
  assert.deepEqual([first.calls[0].input.date_created_gte, first.calls.map((c) => c.rows)], ['2026-12-13T10:00:00', [null, 2]]); // the first run gets its days
  const again = stub({ counts });
  const r = await search(again, { input: { days: 7 }, now: NOW + 86400000 });
  assert.deepEqual([again.calls[0].input.date_created_gte, again.calls.map((c) => c.rows), r.status], ['2026-12-20T09:00:00', [null], 'empty']);
  // days still narrows: a run long after the last one reads only the days it asks for
  const late = stub({ counts });
  await search(late, { input: { days: 2 }, now: NOW + 10 * 86400000 });
  assert.equal(late.calls[0].input.date_created_gte, '2026-12-28T10:00:00');
  // other words are another search: the old one does not hold it back
  const other = stub({ counts });
  await search(other, { input: { query: '"platform engineer"', days: 7 }, now: NOW + 3600000 });
  assert.equal(other.calls[0].input.date_created_gte, '2026-12-13T11:00:00');
});

// The two shapes of a live answer: the place that the search asked for is not the first one. City and region are the first place, as
// for a free board's posting, and `rawLocation` holds them all.
test('a posting with several places keeps every place, like a free board posting', async () => {
  reset();
  const shapes = [['Bangalore, Karnataka, India', 'Pune, Maharashtra, India', 'Lisbon, Lisbon, Portugal'], ['Berlin, Berlin, Germany', 'Krakow, Lesser Poland Voivodeship, Poland', 'Lisbon, Lisbon, Portugal']];
  const got = shapes.map((places, i) => cs.postingOf({ ...row(i + 1), locations_normalized: places }));
  assert.deepEqual(got.map((p) => [p.city, p.region, p.rawLocation]), [['Bangalore', 'Karnataka', shapes[0].join(' | ')], ['Berlin', 'Berlin', shapes[1].join(' | ')]]);
});

test('a run that paid nothing is not held; one that failed after the payment is held', async () => {
  reset();
  const refused = stub({ counts: [3], fail: () => ({ status: 'unpaid', reason: 'before any payment' }) });
  assert.deepEqual([(await search(refused)).status, store.loadState().held.length], ['not_run', 0]);
  const sent = stub({ counts: [3], fail: (n) => (n === 2 ? { status: 'failed', reason: 'the signed payment left', settlement: 'unknown' } : null) });
  const r = await search(sent);
  assert.deepEqual([r.status, store.loadState().held.length, jobs().length], ['held', 1, 0]);
});

test('a router that is not installed pays nothing', async () => {
  reset();
  const s = stub({ counts: [3], missing: true });
  assert.equal((await search(s)).status, 'not_run');
  assert.equal(s.calls.length, 0);
});

test('a large count is bought in batches; when the router asks for approval the search stops there, says the cost and why, and the next run takes the rest', async () => {
  reset();
  const first = stub({ counts: [250], approveUpTo: 3 });
  const [r, other] = await paid.runPaid({ entries: paid.validatePaidFile([{ tool: 'career-sites', input: { query: 'a' } }, { tool: 'career-sites', input: { query: 'b' } }]).entries, profile, fetch: fakeFetch({}), now: NOW, client: first.client });
  assert.deepEqual(first.calls.map((c) => [c.rows, c.rows ? c.offset : undefined]), [[null, undefined], [100, 0], [100, 100]]);
  assert.equal(first.refused.length, 1); // one refusal, then no other call of this tool and no other way to pay
  assert.deepEqual([r.status, r.new, r.extra.left, other.status], ['ok', 200, 50, 'not_run']);
  assert.match(paid.printedResults([r])[0].reason, /costs \$0\.75\. That is over the \$0\.5 /);
  assert.doesNotMatch(JSON.stringify(paid.printedResults([r])), /Fantastic/);
  const text = renderReport(store.loadState(), { rules: [], lessons: [] }, { now: NOW, profile: {}, short: true });
  assert.match(text, /50 postings of the company career site search are not bought yet, about 37\.5¢\. This step of the search costs \$0\.75\. That is over the /);
  assert.doesNotMatch(text, /Fantastic/);
  const [printed] = paid.printedResults([r]);
  assert.deepEqual([printed.left, printed.kept, 'pending' in printed], [50, 200, false]);
  const second = stub({ counts: [0] });
  const [r2] = await paid.runPaid({ entries: paid.validatePaidFile([{ tool: 'career-sites', input: { query: 'a' } }]).entries, profile, fetch: fakeFetch({}), now: NOW + 3600000, client: second.client });
  assert.deepEqual(second.calls.map((c) => [c.rows, c.rows ? c.offset : undefined]), [[null, undefined], [50, 200]]);
  assert.equal(second.calls[1].input.date_created_lt, '2026-12-20T10:00:00');
  assert.deepEqual([r2.status, r2.new, r2.extra.left, jobs().length], ['ok', 50, 0, 250]);
});

test('a search that was counted and could buy nothing goes back to the parent, and the next run does not buy that time twice', async () => {
  reset();
  const r = await search(stub({ counts: [3], approveUpTo: 1 }));
  assert.deepEqual([r.status, r.paid, jobs().length], ['needs_approval', true, 0]);
  const next = stub({ counts: [0] });
  await search(next, { now: NOW + 86400000 });
  assert.equal(next.calls[0].input.date_created_gte, '2026-12-20T09:00:00'); // the counted time is not counted again
  assert.deepEqual(next.calls.map((c) => c.rows), [null, 3]);
});

test('a count that needs approval pays nothing and asks no postings', async () => {
  reset();
  const s = stub({ counts: [3], approveUpTo: 0 });
  assert.equal((await search(s)).status, 'needs_approval');
  assert.deepEqual([s.calls.length, s.refused.length, jobs().length], [0, 1, 0]);
});

test('a left window older than the source keeps a posting is given up and counted', async () => {
  reset();
  const s = stub({ counts: [120], approveUpTo: 2 });
  const r = await search(s);
  assert.deepEqual([r.new, r.extra.left], [100, 20]);
  const later = stub({ counts: [0] });
  const r2 = await search(later, { now: NOW + 200 * 86400000 });
  assert.deepEqual([later.calls.length, r2.extra.expired], [1, 20]);
});

test('a skills search asks for the words in the text, and never counts them over more than a month', async () => {
  reset();
  const s = stub({ counts: [2] });
  await search(s, { input: { skills: 'golang' } });
  assert.deepEqual(s.calls.map((c) => [c.input.time_frame, c.input.description, c.rows]), [['1m', 'golang', null], ['6m', 'golang', 2]]);
  assert.equal(s.calls[0].input.date_created_gte, '2026-11-19T10:00:00');
  const again = stub({ counts: [0] });
  await search(again, { input: { skills: 'golang' }, now: NOW + 86400000 });
  assert.equal(again.calls[0].input.time_frame, '7d');
});

test('a posting that is still open is kept however old, also for a person with a date window', async () => {
  reset();
  const [r] = await paid.runPaid({ entries: entry(), profile: { hn: false, yc: false, windowDays: 14 }, fetch: fakeFetch({}), now: Date.parse('2027-03-01T10:00:00Z'), client: stub({ counts: [2] }).client });
  assert.deepEqual([r.status, r.new], ['ok', 2]);
});

test('a count that fails keeps what a limit left before', async () => {
  reset();
  await search(stub({ counts: [120], approveUpTo: 2 }));
  await search(stub({ fail: () => ({ status: 'failed', reason: 'x' }) }), { now: NOW + 3600000 });
  const next = stub({ counts: [0] });
  await search(next, { now: NOW + 7200000 });
  assert.deepEqual(next.calls.map((c) => c.rows), [null, 20]);
});

test('the level and the work arrangement that the model writes go to the source as written, and no other value does', async () => {
  reset();
  const s = stub({ counts: [0] });
  await search(s, { input: { level: ['10+', '5-10'], arrangement: ['Hybrid'] } });
  assert.deepEqual([s.calls[0].input.ai_experience_level, s.calls[0].input.ai_work_arrangement], ['10+,5-10', 'Hybrid']);
  await search(s);
  assert.deepEqual([s.calls[1].input.ai_experience_level, s.calls[1].input.ai_work_arrangement], [undefined, undefined]);
  assert.match(paid.validatePaidFile([{ tool: 'career-sites', input: { query: 'a', level: ['senior'] } }]).faults.join(), /is a list of 0-2/);
});

test('a place is only for this search, and it is checked', () => {
  assert.match(paid.validatePaidFile([{ tool: 'exa-search', input: { query: 'a', place: 'Toronto' } }]).faults.join(), /only goes with career-sites/);
  assert.equal(entry()[0].days, 180);
  assert.match(paid.validatePaidFile([{ tool: 'exa-search', input: { query: 'a', skills: 'go' } }]).faults.join(), /only goes with career-sites/);
});
