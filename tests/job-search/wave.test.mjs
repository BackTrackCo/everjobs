import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL } from './helpers/env.mjs';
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
