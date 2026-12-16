import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, SKILL } from './helpers/env.mjs';

const HOOK = path.join(ROOT, 'hooks', 'skill-again.mjs');
const run = (stdin, hook = HOOK) => { const r = spawnSync(process.execPath, [hook], { input: stdin, encoding: 'utf8' }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'skill-again-'));
const transcript = (rows) => { const f = path.join(tmp(), 's.jsonl'); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); return f; };
const input = (file, source = 'compact') => JSON.stringify({ session_id: 's', transcript_path: file, source });

const plain = { type: 'user', message: { role: 'user', content: 'find me a job' } };
const load = (dir = '/p/everjobs/1.0/skills/everjobs-start') => ({ type: 'user', isMeta: true, message: { role: 'user', content: [{ type: 'text', text: `Base directory for this skill: ${dir}\n\n# Job Search\n\nbody` }] } });
const silent = (r) => { assert.equal(r.code, 0); assert.equal(r.out, ''); assert.equal(r.err, ''); };

test('hooks.json: one SessionStart entry for compact and resume only, running the script from the plugin root', () => {
  const h = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.deepEqual(Object.keys(h), ['SessionStart']);
  assert.equal(h.SessionStart.length, 1);
  const [entry] = h.SessionStart;
  // Claude Code reads a pipe-only matcher as the exact values, so every other source is out of it
  const sources = entry.matcher.split('|');
  assert.deepEqual(sources, ['compact', 'resume']);
  for (const other of ['startup', 'clear', 'fork']) assert.equal(sources.includes(other), false, other);
  assert.equal(entry.hooks.length, 1);
  assert.match(entry.hooks[0].command, /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/skill-again\.mjs"$/);
  assert.equal(fs.existsSync(HOOK), true);
});

test('a session that loaded the skill, by the slash command or by the Skill tool, gets the skill text with real paths', () => {
  for (const dir of ['/home/x/.claude/plugins/cache/eververb/everjobs/0.4.0/skills/everjobs-start', 'C:\\Users\\x\\everjobs\\skills\\everjobs-start']) {
    const r = run(input(transcript([plain, load(dir), plain])));
    assert.equal(r.code, 0);
    assert.equal(r.err, '');
    assert.match(r.out, /^Base directory for this skill: .*skills\/everjobs-start\n\n# Job Search\n\n/);
    assert.match(r.out, /## Gates \(hard, first\)/);
    assert.match(r.out, /## Start and recover/);
    assert.doesNotMatch(r.out, /^---\nname:/m, 'no front matter');
    assert.doesNotMatch(r.out, /\$\{/, 'no placeholder is left');
    assert.match(r.out, /\n---\nThis text is here again because the conversation was compacted or resumed\. Run the commands of "Start and recover" now\./);
  }
  const out = run(input(transcript([load()]))).out;
  const dir = path.join(ROOT, 'skills', 'everjobs-start');
  assert.ok(out.includes(`\`J\` = \`node ${dir}/scripts/jobs.mjs\``), 'the J line works as printed');
  assert.equal(fs.existsSync(path.join(dir, 'scripts', 'jobs.mjs')), true);
});

test('the text names the hook own version and fits the 10,000 characters Claude Code keeps, also at a long install path', () => {
  const root = path.join(tmp(), 'plugins', 'cache', 'eververb', 'everjobs', '0123456789abcdef0123456789abcdef01234567');
  fs.mkdirSync(path.join(root, 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(root, 'skills', 'everjobs-start'), { recursive: true });
  fs.copyFileSync(HOOK, path.join(root, 'hooks', 'skill-again.mjs'));
  fs.copyFileSync(path.join(SKILL, 'SKILL.md'), path.join(root, 'skills', 'everjobs-start', 'SKILL.md'));
  const r = run(input(transcript([load()])), path.join(root, 'hooks', 'skill-again.mjs'));
  assert.ok(r.out.includes(`node ${fs.realpathSync(root)}/skills/everjobs-start/scripts/jobs.mjs`) || r.out.includes(`node ${root}/skills/everjobs-start/scripts/jobs.mjs`));
  const longest = r.out.length + 2 * (150 - root.length); // the plugin root is in the text twice
  assert.ok(longest <= 10000, `with a plugin root of 150 characters the text is ${longest} characters: shorten SKILL.md or print less (docs: hooks, "Add context for Claude")`);
});

test('the skill text uses no placeholder but CLAUDE_SKILL_DIR, which the hook fills', () => {
  const body = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n\n?/, '');
  assert.deepEqual([...new Set(body.match(/\$\{[^}]*\}|\$ARGUMENTS|\$\d/g))], ['${CLAUDE_SKILL_DIR}']);
});

test('a session that did not load the skill gets nothing: no load, a mention of the word, a quoted file, another skill', () => {
  const text = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  const mention = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: /p/skills/everjobs-start\n\nI use everjobs-start' }] } };
  const typed = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'what does everjobs-start do?' }] } };
  const result = { type: 'user', isMeta: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: `Base directory for this skill: /p/skills/everjobs-start\n${text}` }] } };
  const quoted = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Base directory for this skill: /p/skills/everjobs-start\n\nGates' }] } };
  const other = load('/p/other/skills/another-skill');
  const later = { ...load('/p/skills/everjobs-start-old'), isMeta: true };
  for (const rows of [[], [plain], [plain, typed], [mention], [result], [quoted], [other], [later], [{ ...load(), isMeta: false }]]) silent(run(input(transcript(rows))));
  const f = path.join(tmp(), 'broken.jsonl');
  fs.writeFileSync(f, `not json Base directory for this skill: /p/skills/everjobs-start\n${JSON.stringify(plain)}\n`);
  silent(run(input(f)));
});

test('a transcript that cannot be read, and an input that cannot be read, give no output and exit 0', () => {
  silent(run(input(path.join(tmp(), 'missing.jsonl'))));
  silent(run(input(tmp())));
  silent(run(JSON.stringify({ session_id: 's', source: 'compact' })));
  silent(run(JSON.stringify({ transcript_path: 5 })));
  silent(run('not json'));
  silent(run('null'));
  silent(run(''));
});

test('a large transcript is read as a stream, and the load is found anywhere in it', () => {
  const f = path.join(tmp(), 'big.jsonl');
  const big = JSON.stringify({ type: 'user', message: { role: 'user', content: 'x'.repeat(1 << 20) } }) + '\n';
  fs.writeFileSync(f, big.repeat(20));
  silent(run(input(f)));
  fs.appendFileSync(f, JSON.stringify(load()) + '\n' + big);
  assert.match(run(input(f)).out, /## Gates/);
});
