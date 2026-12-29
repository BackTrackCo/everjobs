import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const file = new URL('../../skills/everjobs-start/workflows/apply.js', import.meta.url);
const parallel = (list) => Promise.all(list.map((f) => f().catch(() => null)));
async function run(jobs, agent, more = {}) {
  const Fn = Object.getPrototypeOf(async () => {}).constructor;
  const body = fs.readFileSync(file, 'utf8').replace('export const meta', 'const meta');
  return new Fn('agent', 'parallel', 'phase', 'log', 'args', body)(agent, parallel, () => {}, () => {}, { skillDir: '/s', jobs, ...more });
}
const job = (n, need) => ({ key: `k${n}`, company: `C${n}`, title: 'T', url: 'https://x.example', need });

test('only jobs that the writer hands on as "fill" get a form helper, and each job gets its line', async () => {
  const calls = [];
  const out = await run([job(1, 'form'), job(2, 'form'), job(3, 'form'), job(4, 'answers'), job(5, 'fill'), job(6, 'form')], async (prompt, o) => {
    calls.push(o.label);
    if (o.phase === 'Read') return o.label.endsWith('C3') ? { ready: false, detail: 'closed' } : { ready: true };
    if (o.phase === 'Write') return { jobs: ['k1:fill', 'k2:yes', 'k4:question', 'k6:fill'].map((x) => x.split(':')).filter(([k]) => prompt.includes(`"${k}"`)).map(([key, next]) => ({ key, next })) };
    return { outcome: 'sent', words: 'thank you' };
  });
  assert.deepEqual(calls.filter((c) => c.startsWith('fill')).sort(), ['fill C1', 'fill C5', 'fill C6']);
  assert.deepEqual(calls.filter((c) => c.startsWith('write')), ['write 3', 'write 1']);
  assert.match(out[1], /yes/);
  assert.match(out[2], /form not read: closed/);
  assert.equal(out.length, 6);
});
test('with `prepare` the forms are read and answered, and none is filled', async () => {
  const phases = [];
  await run([job(1, 'form'), job(2, 'fill')], async (p, o) => { phases.push(o.phase); return o.phase === 'Read' ? { ready: true } : { jobs: [{ key: 'k1', next: 'fill' }] }; }, { prepare: true });
  assert.deepEqual(phases, ['Read', 'Write']);
});
test('a helper that dies never leads to a fill', async () => {
  const calls = [];
  await run([job(1, 'form')], async (p, o) => { calls.push(o.phase); return o.phase === 'Read' ? { ready: true } : null; });
  assert.deepEqual(calls, ['Read', 'Write']);
});
test('after two bot checks on one hiring system its other forms wait, and other systems go on', async () => {
  const at = (n, host) => ({ ...job(n, 'fill'), url: `https://jobs.${host}/x/${n}` });
  const filled = [];
  const out = await run([at(1, 'one.example'), at(2, 'one.example'), { ...at(3, 'one.example'), need: 'answers' }, { ...at(4, 'two.example'), need: 'answers' }], async (p, o) => {
    if (o.phase === 'Write') { await new Promise((r) => { setTimeout(r, 20); }); return { jobs: [{ key: 'k3', next: 'fill' }, { key: 'k4', next: 'fill' }] }; }
    filled.push(o.label);
    return { outcome: p.includes('one.example') ? 'bot_check' : 'sent', words: '' };
  });
  assert.deepEqual(filled, ['fill C1', 'fill C2', 'fill C4']);
  assert.match(out[2], /waits/);
  // no other stop makes a hiring system wait
  const all = await run([1, 2, 3].map((n) => at(n, 'one.example')), async () => ({ outcome: 'harmful_page', words: '' }));
  assert.ok(all.every((x) => /harmful_page/.test(x)));
});
test('a form that shows more fields gets their answers and is finished in its tab, one time', async () => {
  const calls = [];
  const out = await run([job(1, 'fill')], async (p, o) => {
    calls.push([o.phase, /"tab":"t9"/.test(p)]);
    return o.phase === 'Write' ? { jobs: [{ key: 'k1', next: 'fill' }] } : { outcome: 'more_fields', tab: 't9' };
  });
  assert.deepEqual(calls, [['Fill', false], ['Write', false], ['Fill', true]]);
  assert.match(out[0], /more_fields/);
  const held = await run([job(1, 'fill')], async (p, o) => (o.phase === 'Write' ? { jobs: [{ key: 'k1', next: 'yes' }] } : { outcome: 'more_fields', tab: 't9' }));
  assert.match(held[0], /yes/);
});
test('a note travels with the job, and an email job gets no form helper', async () => {
  const prompts = {};
  await run([{ ...job(1, 'form'), note: 'new_field: Which visa?' }, job(2, 'fill')], async (p, o) => { prompts[o.phase] = p; return o.phase === 'Read' ? { ready: false } : { outcome: 'sent' }; });
  assert.match(prompts.Read, /Which visa\?/);
  const phases = [];
  await run([{ ...job(3, 'fill'), email: 'jobs@x.example' }], async (p, o) => { phases.push(o.phase); });
  assert.deepEqual(phases, []);
});
test('G117 every helper is told: one plain call, no script, no second way after a refusal, and a refused job never gets a form helper', async () => {
  const prompts = {};
  const out = await run([job(1, 'form')], async (p, o) => { prompts[o.phase] = p; return o.phase === 'Read' ? { ready: true } : { jobs: [{ key: 'k1', next: 'refused', detail: 'Undermining Oversight' }] }; });
  assert.match(out[0], /refused: Undermining Oversight/);
  assert.equal(prompts.Fill, undefined);
  await run([job(2, 'fill')], async (p, o) => { prompts[o.phase] = p; return { outcome: 'sent' }; });
  // the block of rules is one text in the workflow: each helper gets all of it, and it names the word for a refusal that the report takes
  const rules = /const rules = `([^`]*)`/.exec(fs.readFileSync(file, 'utf8'))[1].replaceAll('\\n', '\n');
  assert.ok(rules.includes('"refused"'));
  for (const phase of ['Read', 'Write', 'Fill']) assert.ok(prompts[phase].includes(rules), phase);
});
test('a slice helper gets the command with its own file', async () => {
  const find = new URL('../../skills/everjobs-start/workflows/find.js', import.meta.url);
  const Fn = Object.getPrototypeOf(async () => {}).constructor;
  const prompts = [];
  await new Fn('agent', 'parallel', 'phase', 'log', 'args', fs.readFileSync(find, 'utf8').replace('export const meta', 'const meta'))(async (p) => { prompts.push(p); }, parallel, () => {}, () => {}, { skillDir: '/s', agents: [{ kind: 'slice', file: '/f.json' }] });
  assert.match(prompts[0], /J read --file \/f\.json\n/);
});
test('a skill folder with a space in its path is quoted for every helper, and any other stays as it is', async () => {
  const Fn = Object.getPrototypeOf(async () => {}).constructor;
  for (const [name, args] of [['apply', { jobs: [job(1, 'fill')] }], ['find', { agents: [{ kind: 'slice', file: '/f.json' }] }]]) {
    const body = fs.readFileSync(new URL(`../../skills/everjobs-start/workflows/${name}.js`, import.meta.url), 'utf8').replace('export const meta', 'const meta');
    for (const [skillDir, line] of [['/a b/s', 'J is node "/a b/s/scripts/jobs.mjs", written'], ['/s', 'J is node /s/scripts/jobs.mjs, written']]) {
      const prompts = [];
      await new Fn('agent', 'parallel', 'phase', 'log', 'args', body)(async (p) => { prompts.push(p); return { outcome: 'sent' }; }, parallel, () => {}, () => {}, { ...args, skillDir });
      assert.ok(prompts[0].startsWith(line), prompts[0]);
    }
  }
});
test('a fill helper in "you press submit" gets no task to submit or send', async () => {
  const prompts = [];
  await run([{ ...job(1, 'fill'), fillOnly: true }], async (p) => { prompts.push(p); return { outcome: 'filled' }; });
  const task = prompts[0].split('\n').find((l) => l.startsWith('Your task:'));
  assert.ok(task);
  assert.doesNotMatch(task, /submit|send/i);
  assert.match(prompts[0], /"fillOnly":true/);
});
