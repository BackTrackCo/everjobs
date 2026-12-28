import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL, mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const src = fs.readFileSync(path.join(SKILL, 'workflows', 'wave.js'), 'utf8');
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

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const reset = (jobs) => store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
const wk = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const { stateDir } = await import('../../skills/everjobs-start/scripts/lib/paths.mjs');

test('a second J work --groups leaves out the jobs of an open slice, and --retry hands out the ones no slice judged', () => {
  const key = (i) => `https://boards.greenhouse.io/acme/jobs/${i}`;
  reset(Array.from({ length: 45 }, (_, i) => mkJob({ key: key(i), foundBy: 's1' })));
  const hand = (...flags) => runJobs(home, ['work', '--commit', '--groups', ...flags]).json;
  const keysOf = (r) => r.groups.flatMap((g) => JSON.parse(fs.readFileSync(g.path, 'utf8')));
  fs.writeFileSync(path.join(stateDir(), 'profile.json'), JSON.stringify({ search: { role: 'Engineer' } }));
  const rank = (keys) => {
    const shown = runJobs(home, ['review', 'show', ...keys]).json.jobs;
    const r = runJobs(home, ['ops', JSON.stringify(shown.map((j) => ({ op: 'rank', key: j.key, rev: j.rev, fit: 80, action: 'send', line: 'ok' })))]);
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
