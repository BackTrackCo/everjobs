import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL, mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const src = fs.readFileSync(path.join(SKILL, 'workflows', 'wave.js'), 'utf8');

test('wave.js is a workflow: a pure literal meta with name and description, no clock or random, reads args.agents', () => {
  const m = /^export const meta = (\{.*\})$/m.exec(src);
  assert.ok(m, 'meta is one literal line');
  const meta = Function(`"use strict"; return (${m[1]})`)();
  assert.ok(meta.name && meta.description);
  assert.doesNotMatch(m[1], /[`$]|\.\.\.|\(/, 'no template, spread or call in meta');
  assert.doesNotMatch(src, /Date\.now|Math\.random|new Date\(\)/);
  assert.match(src, /args\.agents/);
});

const SD = '/real/skill';
const run = async (agents, impl = async (p) => `done ${p}`) => {
  const body = src.replace(/^export const meta = .*$/m, '');
  const calls = [];
  const fn = new (Object.getPrototypeOf(async () => {}).constructor)('args', 'agent', 'parallel', 'phase', body);
  const res = await fn({ skillDir: SD, agents }, async (prompt, o) => { calls.push({ prompt, o }); return impl(prompt, o); }, (ts) => Promise.all(ts.map((t) => t().catch(() => null))), () => {});
  return { res, calls };
};

test('wave.js runs raw agents in order with the default model, general-purpose, effort only when given, and a line for a null report', async () => {
  const { res, calls } = await run(
    [{ kind: 'raw', label: 'a', prompt: 'pa' }, { kind: 'raw', label: 'b', prompt: 'pb', model: 'opus', effort: 'medium' }, { kind: 'raw', label: 'c', prompt: 'pc ${CLAUDE_SKILL_DIR}/x' }],
    async (p) => (p.startsWith('pc') ? null : `done ${p}`),
  );
  assert.deepEqual(res.map((r) => r.label), ['a', 'b', 'c']);
  assert.equal(res[0].report, 'done pa');
  assert.match(res[2].report, /stopped or failed/);
  assert.equal(calls[0].o.model, 'haiku');
  assert.equal(calls[0].o.agentType, 'general-purpose');
  assert.ok(!('effort' in calls[0].o));
  assert.equal(calls[1].o.model, 'opus');
  assert.equal(calls[1].o.effort, 'medium');
  assert.equal(calls[2].prompt, `pc ${SD}/x`, 'raw prompts get the real folder too');
});

// The documented prompts are the code blocks of search.md section 2, in order: slice, check, post review.
const doc = fs.readFileSync(path.join(SKILL, 'references', 'search.md'), 'utf8');
const sec2 = doc.slice(doc.indexOf('## 2. Subagent prompts'), doc.indexOf('## Freelance'));
const blocks = [...sec2.matchAll(/```\n([\s\S]*?)\n```/g)].map((m) => m[1]);
const real = (t) => t.split('${CLAUDE_SKILL_DIR}').join(SD);

test('each template renders the exact prompt that search.md documents, and the model and effort of its kind', async () => {
  assert.equal(blocks.length, 3);
  const { calls } = await run([{ kind: 'slice', spec: 'the words file /tmp/w.json' }, { kind: 'check', file: '/tmp/check-1.json' }, { kind: 'post', file: '/tmp/post-review-1.json' }]);
  const spec = real(blocks[0]).replace(/Slice: <.*>\.$/, 'Slice: the words file /tmp/w.json.');
  assert.equal(calls[0].prompt, spec);
  assert.equal(calls[1].prompt, real(blocks[1]).replace('<path>', '/tmp/check-1.json'));
  assert.equal(calls[2].prompt, real(blocks[2]).replace('<path>', '/tmp/post-review-1.json'));
  assert.deepEqual(calls.map((c) => [c.o.model, c.o.effort]), [['haiku', undefined], ['haiku', 'medium'], ['haiku', undefined]]);
  for (const c of calls) { assert.doesNotMatch(c.prompt, /\$\{CLAUDE_SKILL_DIR\}/); assert.equal(c.o.agentType, 'general-purpose'); }
});

test('labels come from the kind and the file or index', async () => {
  const { res } = await run([{ kind: 'check', file: '/tmp/d/check-2.json' }, { kind: 'slice', spec: 'x' }]);
  assert.deepEqual(res.map((r) => r.label), ['check check-2.json', 'slice 2']);
});

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const reset = (jobs) => store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
const fin = (fit) => ({ finder: { fit, why: 'x', at: '2026-11-24T00:00:00.000Z' }, foundBy: 's1', slice: true });

test('J work prints counts by reason, --reason filters, --reason with --commit is refused, --check auto counts finder 70 or more', () => {
  reset([mkJob(fin(90)), mkJob(fin(75)), mkJob(fin(50)), mkJob({ status: 'shortlisted', needsWriting: true })]);
  const all = runJobs(home, ['work']);
  assert.equal(all.code, 0);
  assert.ok(all.json.counts && Object.keys(all.json.counts).length);
  const total = (c) => Object.values(c).reduce((a, b) => a + b, 0);
  assert.equal(total(all.json.counts), all.json.items.length);
  const reason = Object.keys(all.json.counts)[0];
  const f = runJobs(home, ['work', '--reason', reason]);
  assert.ok(f.json.items.every((i) => i.reason === reason));
  assert.deepEqual(f.json.counts, all.json.counts, 'counts cover the whole list');
  const bad = runJobs(home, ['work', '--reason', reason, '--commit']);
  assert.equal(bad.code, 2);
  assert.match(bad.json.error, /--commit/);
  assert.equal(store.loadState().jobs[Object.keys(store.loadState().jobs)[0]].inFlight, undefined, 'nothing was claimed');
  const auto = runJobs(home, ['work', '--check', 'auto']);
  assert.equal(auto.json.checkAuto, 2);
  assert.equal(auto.json.counts.new_job, 2);
  // a new job with an older review is review_due and goes out outside the count: it must not add a job under 70 to the check
  reset([mkJob(fin(90)), mkJob(fin(75)), mkJob(fin(50)), mkJob(fin(50)), mkJob({ ...fin(90), status: 'new', hash: 'h2', reviewedHash: 'h1' })]);
  const again = runJobs(home, ['work', '--check', 'auto']);
  assert.equal(again.json.counts.review_due, 1);
  assert.equal(again.json.checkAuto, 2);
  assert.equal(again.json.counts.new_job, 2, 'the two jobs under 70 stay out');
});

test('J help gives the usage of every command the Every start line names', () => {
  const r = runJobs(home, ['help']);
  assert.equal(r.code, 0);
  for (const c of ['tenjin', 'start', 'chrome', 'rc', 'arm', 'work', 'watch']) assert.ok(r.json.usage[c], c);
  assert.match(r.json.usage.chrome, /set on\|off/);
});

const info = await import('../../skills/everjobs-start/scripts/lib/postinfo.mjs');
const sizes = (n) => info.evenGroups(Array.from({ length: n }, (_, i) => i)).map((g) => g.length);

test('check groups: ceil(n/20), a count above 8 rounds up to a multiple of 8, even sizes, none above 20', () => {
  assert.deepEqual(sizes(83), [17, 17, 17, 16, 16]);
  assert.deepEqual(sizes(160), Array(8).fill(20));
  assert.deepEqual(sizes(165), [...Array(5).fill(11), ...Array(11).fill(10)]);
  assert.deepEqual(sizes(21), [11, 10]);
  assert.deepEqual(sizes(1), [1]);
  assert.deepEqual(sizes(8), [8]);
  assert.deepEqual(sizes(20), [20]);
  assert.equal(sizes(159).length, 8);
  assert.equal(sizes(161).length, 16);
  assert.equal(sizes(320).length, 16);
  assert.equal(sizes(321).length, 24);
  assert.deepEqual(sizes(0), []);
  for (let n = 1; n <= 700; n++) {
    const s = sizes(n);
    assert.equal(s.reduce((a, b) => a + b, 0), n);
    assert.ok(Math.max(...s) <= 20 && Math.max(...s) - Math.min(...s) <= 1, String(n));
    assert.ok(s.length <= 8 || s.length % 8 === 0, String(n));
  }
});

test('calls fill a list of 8 before the next, with post batches after the check groups', () => {
  const files = [...Array.from({ length: 10 }, (_, i) => ({ kind: 'check', file: `c${i}` })), { kind: 'post', file: 'p1' }];
  const c = info.chunkCalls(files);
  assert.deepEqual(c.map((l) => l.length), [8, 3]);
  assert.deepEqual(c[1].map((x) => x.file), ['c8', 'c9', 'p1']);
  assert.deepEqual(info.chunkCalls([]), []);
});

test('J work --check auto --groups prints calls of at most 8 and keeps groups; J work without --groups has no calls', () => {
  const jobs = Array.from({ length: 165 }, (_, i) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i}`, ...fin(80) }));
  reset(jobs);
  const plain = runJobs(home, ['work']);
  assert.equal(plain.json.calls, undefined);
  assert.equal(plain.json.groups, undefined);
  const r = runJobs(home, ['work', '--check', 'auto', '--groups']);
  assert.equal(r.json.groups.length, 16);
  assert.ok(r.json.groups.every((g) => g.count === 10 || g.count === 11));
  assert.deepEqual(r.json.calls.map((l) => l.length), [8, 8]);
  assert.deepEqual(r.json.calls[0][0], { kind: 'check', file: r.json.groups[0].path });
});

const wk = await import('../../skills/everjobs-start/scripts/lib/work.mjs');

test('layoff and employer templates render the item fields and their gate text, with the real folder', async () => {
  const { calls } = await run([
    { kind: 'layoff', key: 'k1', title: 'Engineer', company: 'Acme' },
    { kind: 'employer', key: 'k2', title: 'Dev', company: 'Beta', website: 'beta.test', careersUrl: 'https://beta.test/c', reverify: true },
    { kind: 'employer', key: 'k3', title: 'Dev', company: 'Gamma' },
  ]);
  assert.ok(calls[0].prompt.startsWith(`J is node ${SD}/scripts/jobs.mjs. Item layoff_due, job key k1 (Engineer at Acme). `));
  assert.ok(calls[0].prompt.endsWith(wk.GATES.layoff_due));
  assert.match(wk.GATES.layoff_due, /\{"op":"layoff","key":"<job key>","warning":"<short text>"\}/);
  assert.match(calls[1].prompt, /Item employer_page \(re-verify\), job key k2 \(Dev at Beta\), website beta\.test, careers URL https:\/\/beta\.test\/c\. /);
  assert.ok(calls[1].prompt.endsWith(wk.GATES.employer_page));
  assert.ok(!/website|careers URL|re-verify/.test(calls[2].prompt.split('. ' + wk.GATES.employer_page)[0].replace('Item employer_page', '')));
  for (const c of calls) { assert.doesNotMatch(c.prompt, /\$\{CLAUDE_SKILL_DIR\}/); assert.equal(c.o.model, 'haiku'); }
});

test('J work --commit puts layoff and employer items into calls after the files, 8 to a list; J work does not', () => {
  const jobs = [
    ...Array.from({ length: 6 }, (_, i) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/L${i}`, status: 'shortlisted', mark: 'fit', layoffDue: true })),
    ...Array.from({ length: 5 }, (_, i) => mkJob({ key: `https://example.test/E${i}`, ats: null, employerPosting: null, status: 'reviewed', mark: 'fit', fit: 90, unresolved: 'no_board' })),
  ];
  // a money choice is made: the employer items keep their gate and go into calls
  store.updateState((s) => { Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] }, tenjin: { status: 'ready' } }); for (const j of jobs) s.jobs[j.key] = j; });
  const plain = runJobs(home, ['work']);
  assert.equal(plain.json.calls, undefined);
  const r = runJobs(home, ['work', '--commit']);
  const flat = (r.json.calls || []).flat();
  assert.ok(flat.filter((x) => x.kind === 'layoff').length >= 1);
  assert.ok(flat.filter((x) => x.kind === 'employer').length >= 1, 'employer items with a gate are in calls');
  assert.ok((r.json.calls || []).every((l) => l.length <= 8));
  for (const x of flat) assert.ok(['layoff', 'employer'].includes(x.kind) && x.key && x.company);
  assert.equal(flat.length, r.json.items.filter((i) => ['layoff_due', 'employer_page'].includes(i.reason)).length);
});

test('J work --commit with no money choice keeps employer items out of calls: the money ask replaced their gate', () => {
  const jobs = Array.from({ length: 3 }, (_, i) => mkJob({ key: `https://example.test/N${i}`, ats: null, employerPosting: null, status: 'reviewed', mark: 'fit', fit: 90, unresolved: 'no_board' }));
  reset(jobs);
  const r = runJobs(home, ['work', '--commit']);
  const emp = r.json.items.filter((i) => i.reason === 'employer_page');
  assert.ok(emp.length >= 1);
  assert.ok(emp.every((i) => !i.gate && i.ask && i.ask.kind === 'setup'));
  assert.equal((r.json.calls || []).flat().filter((x) => x.kind === 'employer').length, 0);
});

test('J --help, J -h and J with no command print the same as J help, exit 0', () => {
  const h = runJobs(home, ['help']);
  for (const args of [['--help'], ['-h'], []]) {
    const r = runJobs(home, args);
    assert.equal(r.code, 0, args.join(' '));
    assert.deepEqual(r.json, h.json);
  }
});

test('J ops takes one bare op object as a list of one, and refuses another non-array with a clear error', () => {
  reset([mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/L1', status: 'shortlisted', mark: 'fit', layoffDue: true })]);
  const bare = runJobs(home, ['ops', JSON.stringify({ op: 'layoff', key: 'https://boards.greenhouse.io/acme/jobs/L1' })]);
  assert.equal(bare.code, 0, bare.stdout);
  assert.equal(store.loadState().jobs['https://boards.greenhouse.io/acme/jobs/L1'].layoffDue, undefined);
  const bad = runJobs(home, ['ops', JSON.stringify('nope')]);
  assert.notEqual(bad.code, 0);
  assert.match(bad.json.error, /ops must be a JSON array of op objects/);
  const obj = runJobs(home, ['ops', JSON.stringify({ x: 1 })]);
  assert.match(obj.json.error, /ops must be a JSON array of op objects/);
});
