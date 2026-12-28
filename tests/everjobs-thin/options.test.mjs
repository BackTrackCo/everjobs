// Each command takes its own options and no other. A refused call changes nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { home } from './helpers.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../skills/everjobs-thin');

const tree = (dir) => fs.readdirSync(dir, { recursive: true }).sort().filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(dir, f), 'base64')]);

test('an option that no command has, or that only another command has, is refused and nothing is written', () => {
  const h = home();
  h.ready('a');
  // an older setup that is not moved yet: a command that got as far as its move would write
  const old = path.join(path.dirname(h.dir), 'job-search');
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, 'state.json'), JSON.stringify({ jobs: {} }));
  const before = tree(path.dirname(h.dir));
  const calls = [
    [['status', '--tab', '3'], '`J status` takes no option --tab.'],
    [['status', '--nope'], '`J status` takes no option --nope.'],
    [['next', '--tab', 't1'], '`J next` takes no option --tab.'],
    [['start', 'a', '--tab', 't1', '--all'], '`J start` takes no option --all.'],
    [['check', 'x', '-', '--words', 'w'], '`J check` takes no option --words.'],
    [['ok', 'a', '--words', 'w', '--all'], '`J ok` takes no option --all.'],
    [['leave', 'a', '--why', 'w', '--past-limit'], '`J leave` takes no option --past-limit.'],
    [['show', 'a', '--count', '1'], '`J show` takes no option --count.'],
    [['find', 'hn', '--words', 'go', '--role', 'x'], '`J find hn` takes no option --role.'],
    [['find', 'freelance', '--budget', '1'], '`J find freelance` takes no option --budget.'],
    [['read', '--settle', 'x'], '`J read` takes no option --settle.'],
    [['paid', 'searches', '1', '--tab', 't'], '`J paid` takes no option --tab.'],
  ];
  for (const [args, say] of calls) {
    const r = h.j(...args);
    assert.deepEqual([r.code, r.why, r.say], [2, 'usage', say], args.join(' '));
  }
  assert.deepEqual(tree(path.dirname(h.dir)), before);
});

test('a value is never the next option of the command, and may start with two dashes otherwise', () => {
  const h = home();
  h.ready('a');
  for (const [args, say] of [[['check', 'x', '-', '--tab', '--url'], '--tab needs a value.'], [['form', 'a', '-', '--words', '--stop', 'closed'], '--words needs a value.']]) {
    const r = h.j(...args);
    assert.deepEqual([r.code, r.say], [2, say], args.join(' '));
  }
  assert.equal(h.j('form', 'a', '--stop', 'closed', '--words', '-- This job is closed --').stopped, 'closed');
  h.ready('b');
  assert.equal(h.j('form', 'b', '--stop', 'closed', '--words', '--tab').stopped, 'closed'); // no option of this command
});

test('every command with an option that the guides and the code write takes it', () => {
  const files = (dir, ends) => fs.readdirSync(path.join(SKILL, dir), { recursive: true }).filter((f) => ends.test(f) && !f.includes('vendor')).map((f) => path.join(SKILL, dir, f));
  const texts = [path.join(SKILL, 'SKILL.md'), path.join(SKILL, 'INTERFACE.md'), ...files('references', /\.md$/), ...files('workflows', /\.js$/), ...files('scripts', /\.mjs$/)];
  const written = new Map();
  for (const file of texts) {
    // one mention: from "J <command>" to the end of its code span or line, or to the next mention
    const text = fs.readFileSync(file, 'utf8').replace(/<[^<>\n]*>/g, ''); // a placeholder is no mention: "<the value from J show>"
    for (const [, name, rest] of text.matchAll(/\bJ ([a-z]+)((?:(?!\bJ [a-z])[^`\n])*)/g)) {
      const sub = name === 'find' ? /^ ([a-z]+)/.exec(rest)?.[1] : null;
      for (const [, option] of rest.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)) written.set([name, sub, option].filter(Boolean).join(' '), path.relative(SKILL, file));
    }
  }
  assert.ok(written.size > 30, `${written.size} found`);
  const h = home();
  for (const [mention, file] of written) {
    const words = mention.split(' ');
    const option = words.pop();
    // `--zz` is no option, so no command runs: the refusal names the first option that the command does not take
    const r = h.j(...words, `--${option}`, 'x', '--zz');
    assert.equal(r.say, `\`J ${words.join(' ')}\` takes no option --zz.`, `${file}: J ${mention}`);
  }
});
