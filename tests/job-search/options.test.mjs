// Each command takes its own options and no other. A refused call changes nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from '../../skills/everjobs-start/scripts/j.mjs';
import { OPTIONS } from '../../skills/everjobs-start/scripts/lib/help.mjs';
import { doc, home, tmp, within } from './helpers/env.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../skills/everjobs-start');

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
    [['status', '--tab', '3'], '--tab'],
    [['status', '--nope'], '--nope'],
    [['list', '--tab', 't1'], '--tab'],
    [['start', 'a', '--tab', 't1', '--all'], '--all'],
    [['check', 'x', '-', '--words', 'w'], '--words'],
    [['ok', 'a', '--words', 'w', '--all'], '--all'],
    [['leave', 'a', '--why', 'w', '--past-limit'], '--past-limit'],
    [['show', 'a', '--count', '1'], '--count'],
    [['find', 'hn', '--words', 'go', '--role', 'x'], '--role'],
    [['find', 'freelance', '--budget', '1'], '--budget'],
    [['read', '--settle', 'x'], '--settle'],
    [['paid', 'searches', '1', '--tab', 't'], '--tab'],
  ];
  for (const [args, option] of calls) {
    const r = h.j(...args);
    assert.deepEqual([r.code, r.why], [2, 'usage'], args.join(' '));
    assert.ok(r.say.includes(option), r.say);
  }
  assert.deepEqual(tree(path.dirname(h.dir)), before);
});

test('--help on every command, in any place, explains it and reads or writes no state', () => {
  const h = home();
  h.ready('a'); h.begin('a');
  const old = path.join(h.own.TENJIN_SKILLS_DIR, 'job-search');
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, 'state.json'), JSON.stringify({ jobs: {} })); // not moved yet
  const empty = tmp('everjobs-empty-');
  const at = (dir) => fs.readdirSync(dir, { recursive: true }).sort().map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs]);
  for (const own of [h.own, { ...h.own, TENJIN_SKILLS_DIR: empty, CLAUDE_PROJECT_DIR: empty, HOME: empty }]) {
    const all = () => [tree(own.HOME), at(own.HOME)];
    const before = all();
    const say = (...args) => within(own, () => run(args)); // a promise here would be a command that began
    const { commands } = say();
    assert.ok(commands.length > 20);
    assert.deepEqual(say('--help').commands, commands);
    for (const args of [[], ['pick'], ['find', 'hn']]) assert.deepEqual(say('help', ...args), say(...args, '--help'));
    for (const name of commands) {
      for (const args of [[name, '--help'], [name, '-h'], [name, 'a', '--words', '--help'], [name, 'searches', '-', '--help', '--count']]) {
        const r = say(...args);
        assert.ok(r.ok && r.help[0]?.includes(`J ${name}`), `${args.join(' ')} => ${JSON.stringify(r)}`);
      }
    }
    assert.match(say('answers', '--help').help.join(' '), /`demographic`/);
    assert.match(say('start', '--help').help.join(' '), /`needs_yes`/);
    assert.match(say('find', 'hn', '--help').help[0], /J find hn/);
    assert.deepEqual(all(), before);
    for (const [command, options] of Object.entries(OPTIONS)) {
      const help = say(...command.split(' '), '--help').help.join(' ');
      for (const o of options.split(' ')) assert.match(help, new RegExp(`--${o.replace('=', '')}(?![\\w-])`), `J ${command} takes --${o}, and its help does not name it`);
    }
  }
  assert.match(h.j('list', '--nope').help[0], /J list/); // a wrong argument gets the help of its command
});

test('a value is never the next option of the command, and may start with two dashes otherwise', () => {
  const h = home();
  h.ready('a');
  for (const [args, option] of [[['check', 'x', '-', '--tab', '--url'], '--tab'], [['form', 'a', '-', '--words', '--stop', 'closed'], '--words']]) {
    const r = h.j(...args);
    assert.deepEqual([r.code, r.why], [2, 'usage'], args.join(' '));
    assert.ok(r.say.startsWith(option), r.say);
  }
  assert.equal(h.j('form', 'a', '--stop', 'closed', '--words', '-- This job is closed --').stopped, 'closed');
  h.ready('b');
  assert.equal(h.j('form', 'b', '--stop', 'closed', '--words', '--tab').stopped, 'closed'); // no option of this command
});

test('a slip in the command line is never the word of the person, and nothing is written', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const a = h.ready('a'), b = h.ready('b');
  const { step } = (h.ok(b), h.begin('b'));
  h.add('b c'); h.add('c'); h.must('form', 'c', '--stop', 'bot_check', '--words', 'no');
  const before = tree(h.dir);
  const slips = ['', ' ', '-', '--', '-x', '--file', '--tab', '...', '\u200b', 'a', a, 'b c#1', `b c#${'0'.repeat(12)}`, `gone#${'0'.repeat(12)}`, `${a} ${b}`];
  for (const slip of slips) {
    for (const args of [['ok', a, '--words', slip], ['ok', 'c', '--again', '--words', slip], ['ok', '--go-on', '--words', slip], ['ok', '--site', 'x.example', '--again', '--words', slip], ['result', step, 'sent', '--person', slip], ['leave', 'a', '--why', slip]]) {
      assert.deepEqual([h.j(...args).why], ['usage'], args.join(' '));
    }
  }
  assert.equal(h.j('result', step, 'sent', '--words', '--tab').why, 'usage');
  assert.equal(h.j('status', 'x', '-h').why, 'usage');
  assert.equal(h.j('leave', 'a', '--why', 'x', '--back').why, 'usage');
  for (const none of ['', ' ']) assert.equal(h.j('resume', 'x.pdf', '--text', 'x.txt', '--for', none).why, 'usage'); // it would replace the main resume
  assert.deepEqual(tree(h.dir), before);
  h.printed('a');
  for (const words of ['-- yes, send it --', '--yes send it', '1', '\u{1F44D}', '\u0434\u0430']) assert.ok(h.must('ok', a, '--words', words).jobs[0].ok, words);
});

test('every command with an option that the guides and the code write takes it', () => {
  const files = (dir, ends) => fs.readdirSync(path.join(SKILL, dir), { recursive: true }).filter((f) => ends.test(f) && !f.includes('vendor')).map((f) => path.join(SKILL, dir, f));
  const texts = [path.join(SKILL, 'SKILL.md'), ...files('references', /\.md$/), ...files('workflows', /\.js$/), ...files('scripts', /\.mjs$/)];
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
    assert.equal(r.why, 'usage', `${file}: J ${mention}`);
    assert.match(r.say, /--zz/, `${file}: J ${mention}`);
  }
});
