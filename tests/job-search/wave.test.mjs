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
});

test('J help gives the usage of every command the Every start line names', () => {
  const r = runJobs(home, ['help']);
  assert.equal(r.code, 0);
  for (const c of ['tenjin', 'start', 'chrome', 'rc', 'arm', 'work', 'watch']) assert.ok(r.json.usage[c], c);
  assert.match(r.json.usage.chrome, /set on\|off/);
});
