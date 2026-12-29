// A host with an account, and the cover letter.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ANSWERS, field, FIELDS, home, PERSON, WHY } from './helpers/env.mjs';

const stored = (h, key) => JSON.parse(fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8')).jobs[key];
const letter = field('cl', 'Cover letter', { type: 'input_file' });
const LETTER = 'I like small teams and developer tools.';
const lettered = (value = LETTER) => ({ id: 'cl', kind: 'file', by: 'letter', value, name: PERSON.name });

test('an account on a host lifts the sign in and account stops there, and no other stop', () => {
  const h = home();
  for (const k of ['a', 'b', 'c', 'd']) h.add(k);
  const stop = (key, kind, ...more) => h.must('form', key, '--stop', kind, '--words', 'no', ...more);
  h.must('add', h.file([{ key: 'a', company: 'Company a', title: 'Backend Engineer', url: 'https://jobs.example.org/a', desc: 'Go services.' }]));
  stop('a', 'account');
  stop('b', 'sign_in', '--url', 'https://jobs.example.org/login');
  stop('c', 'bot_check', '--url', 'https://jobs.example.org/c');
  stop('d', 'sign_in');
  assert.deepEqual(h.must('ok', '--site', 'jobs.example.org', '--again', '--words', 'I made an account').again.sort(), ['a', 'b']);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((k) => stored(h, k).stop?.kind), [undefined, undefined, 'bot_check', 'sign_in']);
});
test('a cover letter goes up as a file of its own, and the send record keeps its text', () => {
  const h = home();
  const fields = [...FIELDS, letter];
  h.ready('a', { fields, answers: [...ANSWERS, lettered()] });
  const step = h.begin('a');
  const entry = step.fill.find((f) => f.id === 'cl');
  assert.equal(path.basename(entry.file), `${PERSON.name} cover letter.txt`);
  assert.equal(path.dirname(entry.file), path.dirname(step.file));
  assert.equal(fs.readFileSync(entry.file, 'utf8'), LETTER);
  assert.deepEqual(h.check('a', step, { fields }).problems.map((p) => p.id), ['cl']); // the resume in the letter's box
  const check = () => h.check('a', step, { fields, over: { cl: [path.basename(entry.file)] } });
  fs.writeFileSync(entry.file, 'Another letter.');
  assert.equal(check().why, 'other_file');
  fs.writeFileSync(entry.file, LETTER);
  assert.equal(check().ok, true);
  h.result(step.step, 'sent');
  assert.equal(fs.existsSync(entry.file), false);
  assert.match(h.sends()[0].wrote.join(' '), new RegExp(LETTER));
});
test('a letter with no resume field has its file removed when the step ends', () => {
  const h = home();
  const fields = [FIELDS[0], FIELDS[1], letter];
  h.ready('a', { fields, answers: [ANSWERS[0], ANSWERS[1], lettered()] });
  const { file } = h.begin('a').fill.find((f) => f.id === 'cl');
  h.result(stored(h, 'a').step.id, 'stopped', '--kind', 'upload');
  assert.equal(fs.existsSync(file), false);
});
test('a resume never goes into a letter field, a letter never into a resume field, and a letter is checked as written text', () => {
  const h = home();
  h.add('a'); h.form('a', [...FIELDS, letter]);
  const bad = (extra) => h.answers('a', [...ANSWERS.filter((a) => a.id !== extra.id), extra]).bad.map((b) => b.id);
  assert.deepEqual(bad({ id: 'cl', kind: 'file', by: 'resume' }), ['cl']);
  assert.deepEqual(bad({ ...lettered(), id: 'resume' }), ['resume']);
  assert.deepEqual(bad(lettered(`${WHY} I led 40 people.`)), ['cl']);
  assert.deepEqual(bad({ ...lettered(), name: 'Somebody Else' }), ['cl']);
});

test('--help on any command prints that command\'s own usage and changes no file', () => {
  const h = home();
  h.add('a'); // state that a command could change
  const skills = h.own.TENJIN_SKILLS_DIR;
  const tree = () => fs.readdirSync(skills, { recursive: true }).sort().map((f) => [f, fs.statSync(path.join(skills, f)).isFile() ? fs.readFileSync(path.join(skills, f), 'utf8') : null]);
  const before = tree();
  for (const name of h.j('--help').commands) { // every command of the CLI's own table, so a new one is covered
    const r = h.j(name, '--help');
    assert.deepEqual([r.code, r.ran], [0, false], name);
    assert.ok(r.help.join('\n').includes(`J ${name}`), name);
    assert.deepEqual(tree(), before, `J ${name} --help changes nothing`);
  }
});
