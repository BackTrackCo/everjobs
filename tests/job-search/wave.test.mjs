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
const run = async (agents, impl = async (p) => `done ${p}`, rules) => {
  const body = src.replace(/^export const meta = .*$/m, '');
  const calls = [];
  const fn = new (Object.getPrototypeOf(async () => {}).constructor)('args', 'agent', 'parallel', 'phase', body);
  const res = await fn({ skillDir: SD, agents, ...(rules === undefined ? {} : { rules }) }, async (prompt, o) => { calls.push({ prompt, o }); return impl(prompt, o); }, (ts) => Promise.all(ts.map((t) => t().catch(() => null))), () => {});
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

test('each workflow agent receives its own input, the skill path, model and effort', async () => {
  const { calls } = await run([{ kind: 'finder', spec: 'the words file /tmp/w.json' }, { kind: 'slice', file: '/tmp/slice-1.json' }, { kind: 'post', file: '/tmp/post-review-1.json' }]);
  assert.ok(calls[0].prompt.includes(`${SD}/references/search.md`) && calls[0].prompt.includes('/tmp/w.json'));
  assert.ok(calls[1].prompt.includes(`${SD}/references/slice.md`) && calls[1].prompt.includes('J review show --file /tmp/slice-1.json'));
  assert.ok(calls[2].prompt.includes('/tmp/post-review-1.json') && calls[2].prompt.includes('J ingest'));
  assert.ok(calls.every((c) => c.prompt.includes(`${SD}/scripts/jobs.mjs`)));
  assert.deepEqual(calls.map((c) => [c.o.model, c.o.effort]), [['haiku', undefined], ['haiku', 'medium'], ['haiku', undefined]]);
  for (const c of calls) { assert.doesNotMatch(c.prompt, /\$\{CLAUDE_SKILL_DIR\}/); assert.equal(c.o.agentType, 'general-purpose'); }
});

test('args.rules is added after the template of every kind, and nothing changes without it', async () => {
  const agents = [{ kind: 'finder', spec: 'x' }, { kind: 'slice', file: '/tmp/slice-1.json' }, { kind: 'post', file: '/tmp/post-review-1.json' }, { kind: 'employer', jobs: [{ key: 'k' }] }, { kind: 'raw', prompt: 'pa' }];
  const plain = await run(agents);
  const ruled = await run(agents, undefined, 'Use no browser tool.');
  assert.deepEqual(ruled.calls.map((c) => c.prompt), plain.calls.map((c) => `${c.prompt}\nUse no browser tool.`));
  assert.deepEqual(ruled.calls.map((c) => c.o), plain.calls.map((c) => c.o));
  assert.equal(plain.calls.at(-1).prompt, 'pa');
});

test('labels come from the kind and the file or index', async () => {
  const { res } = await run([{ kind: 'slice', file: '/tmp/d/slice-2.json' }, { kind: 'finder', spec: 'x' }]);
  assert.deepEqual(res.map((r) => r.label), ['slice slice-2.json', 'finder 2']);
});

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const reset = (jobs) => store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });

test('J work prints counts by reason, --reason filters, --reason with --commit is refused', () => {
  reset([mkJob(), mkJob(), mkJob(), mkJob({ status: 'shortlisted', needsWriting: true })]);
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
  assert.equal(all.json.judgeWaits, 3);
});

test('J help gives the usage of every command the Every start line names', () => {
  const r = runJobs(home, ['help']);
  assert.equal(r.code, 0);
  for (const c of ['tenjin', 'start', 'chrome', 'rc', 'arm', 'work', 'watch']) assert.ok(r.json.usage[c], c);
  assert.match(r.json.usage.chrome, /set on\|off/);
  const help = runJobs(home, ['help', 'tenjin']).json.tenjin;
  assert.equal(help, r.json.usage.tenjin);
  const rejected = runJobs(home, ['tenjin', 'ask-done', 'never', '--kind', 'free_path']);
  assert.equal(rejected.code, 2);
  assert.ok(help.includes(rejected.json.error), 'help gives the same usage as the handler');
});

const info = await import('../../skills/everjobs-start/scripts/lib/postinfo.mjs');
const sizes = (n) => info.evenGroups(Array.from({ length: n }, (_, i) => i)).map((g) => g.length);

test('slice groups: ceil(n/20), a count above 8 rounds up to a multiple of 8, even sizes, none above 20', () => {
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

test('calls fill a list of 8 before the next, with post batches after the slice groups', () => {
  const files = [...Array.from({ length: 10 }, (_, i) => ({ kind: 'slice', file: `c${i}` })), { kind: 'post', file: 'p1' }];
  const c = info.chunkCalls(files);
  assert.deepEqual(c.map((l) => l.length), [8, 3]);
  assert.deepEqual(c[1].map((x) => x.file), ['c8', 'c9', 'p1']);
  assert.deepEqual(info.chunkCalls([]), []);
});

test('J work --groups gives every waiting job to one slice and keeps the same prompts for Workflow and Agent', async () => {
  const jobs = Array.from({ length: 165 }, (_, i) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i}`, foundBy: 's1' }));
  reset(jobs);
  const plain = runJobs(home, ['work']);
  assert.equal(plain.json.calls, undefined);
  assert.equal(plain.json.groups, undefined);
  const r = runJobs(home, ['work', '--commit', '--groups']);
  assert.equal(r.json.groups.length, 16);
  assert.ok(r.json.groups.every((g) => g.count === 10 || g.count === 11));
  assert.deepEqual(r.json.calls.map((l) => l.length), [8, 8]);
  assert.equal(r.json.counts.new_job, jobs.length);
  const { calls } = await run(r.json.calls.flat());
  assert.deepEqual(calls.map((c) => c.prompt), r.json.groups.map((g) => g.prompt.replaceAll(SKILL, SD)));
  const keys = r.json.groups.flatMap((g) => JSON.parse(fs.readFileSync(g.path, 'utf8')));
  assert.deepEqual(keys.sort(), jobs.map((j) => j.key).sort());
});

const wk = await import('../../skills/everjobs-start/scripts/lib/work.mjs');

test('J work --commit batches up to five gated employer items per agent, with the live lookup gate', async () => {
  const jobs = Array.from({ length: 11 }, (_, i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, employerPosting: null, status: 'reviewed', mark: 'fit', fit: 90, company: `Co${i}`, employerWebsite: `co${i}.test` }));
  store.updateState((s) => { Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] }, tenjin: { status: 'ready' }, start: { firstAt: new Date().toISOString() } }); for (const j of jobs) s.jobs[j.key] = j; });
  assert.equal(runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', 'none', '--words', 'as many as possible']).code, 0);
  const plain = runJobs(home, ['work']);
  assert.equal(plain.json.calls, undefined);
  const r = runJobs(home, ['work', '--commit']);
  const flat = r.json.calls.flat();
  const items = r.json.items.filter((i) => i.reason === 'employer_page' && i.gate);
  assert.ok(items.length > 5);
  assert.deepEqual(flat.flatMap((a) => a.jobs.map((j) => j.key)), items.map((i) => i.key));
  assert.ok(flat.every((a) => a.kind === 'employer' && a.jobs.length <= 5));
  assert.equal(flat.length, Math.ceil(items.length / 5));
  const { calls } = await run(flat);
  calls.forEach(({ prompt, o }, i) => {
    assert.ok(prompt.startsWith(`J is node ${SD}/scripts/jobs.mjs.`));
    assert.ok(prompt.includes(JSON.stringify(flat[i].jobs)));
    // a Workflow helper has no Agent tool: the split into fives is made by `calls`, so the prompt asks for no subagent
    assert.ok(prompt.endsWith(wk.GATES.employer_page.replace('One Haiku subagent for each 5 of these items: find', 'For each item, find')));
    assert.doesNotMatch(prompt, /subagent for|(start|spawn|launch)[^.]*subagent|Agent tool/i);
    assert.equal(o.model, 'haiku');
  });
});

test('J work --commit with no money choice keeps employer items out of calls: the money ask replaced their gate', () => {
  const jobs = Array.from({ length: 3 }, (_, i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, ats: null, employerPosting: null, status: 'reviewed', mark: 'fit', fit: 90, unresolved: 'no_board' }));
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
  const job = mkJob();
  reset([job]);
  const bare = runJobs(home, ['ops', JSON.stringify({ op: 'warn', key: job.key, warning: 'Check location' })]);
  assert.equal(bare.code, 0, bare.stdout);
  assert.deepEqual(store.loadState().jobs[job.key].warnings, ['Check location']);
  const bad = runJobs(home, ['ops', JSON.stringify('nope')]);
  assert.notEqual(bad.code, 0);
  assert.match(bad.json.error, /ops must be a JSON array of op objects/);
  const obj = runJobs(home, ['ops', JSON.stringify({ x: 1 })]);
  assert.match(obj.json.error, /ops must be a JSON array of op objects/);
});

const { stateDir } = await import('../../skills/everjobs-start/scripts/lib/paths.mjs');

test('a second J work --groups leaves out the jobs of an open slice, and --retry hands out the ones no slice judged', () => {
  const key = (i) => `https://boards.greenhouse.io/acme/jobs/${i}`;
  reset(Array.from({ length: 45 }, (_, i) => mkJob({ key: key(i), foundBy: 's1' })));
  const hand = (...flags) => runJobs(home, ['work', '--commit', '--groups', ...flags]).json;
  const keysOf = (r) => r.groups.flatMap((g) => JSON.parse(fs.readFileSync(g.path, 'utf8')));
  fs.writeFileSync(path.join(stateDir(), 'profile.json'), JSON.stringify({ search: { role: 'Engineer' } }));
  const rank = (keys) => {
    const shown = runJobs(home, ['review', 'show', ...keys]).json.jobs;
    const r = runJobs(home, ['ops', JSON.stringify(shown.map((j) => ({ op: 'rank', key: j.key, rev: j.rev, placeFit: 'yes', fit: 80 })))]);
    assert.equal(r.json.ranked, keys.length, r.stdout);
  };

  const first = hand();
  assert.equal(first.groups.length, 3);
  const [done, partial, dead] = first.groups.map((g) => JSON.parse(fs.readFileSync(g.path, 'utf8')));

  // a finder stores one more job while all three slices are out
  store.updateState((s) => { s.jobs[key(45)] = mkJob({ key: key(45), foundBy: 's1' }); });
  const second = hand();
  assert.deepEqual(keysOf(second), [key(45)], 'no job is in two open slices');
  assert.equal(second.inOpenSlice, 45);
  assert.ok(second.items.every((i) => i.reason !== 'new_job'), 'a held job is not printed one by one');

  // one slice hands in all its jobs, one all but a job, one nothing; the new job is judged
  const missed = [partial[0], ...dead];
  rank(done);
  rank(partial.slice(1));
  rank([key(45)]);
  assert.deepEqual(keysOf(hand()), [], 'a missing result is not handed out again before the retry');
  assert.deepEqual(keysOf(hand('--retry')).sort(), [...missed].sort(), 'the retry hands out exactly the jobs no slice judged');

  // what is still missing after the retry stays visible
  rank(missed.slice(1));
  assert.equal(runJobs(home, ['work']).json.judgeWaits, 1);
  assert.equal(runJobs(home, ['search', 'facts']).json.counts.awaitingCheck, 1);

  // an open slice ends after 20 minutes, so a round that was cut off loses no job
  store.updateState((s) => { s.jobs[missed[0]].handedOut = new Date(Date.now() - wk.CLAIM_MS).toISOString(); });
  assert.deepEqual(keysOf(hand()), [missed[0]]);
});
