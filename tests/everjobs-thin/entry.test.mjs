// The entry script: the search commands, the move's note, the holds on written answers, a host with an account, and the cover letter.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ANSWERS, doc, field, FIELDS, home, PERSON, WHY } from './helpers.mjs';
import { SHOW_WRITTEN } from '../../skills/everjobs-thin/scripts/lib/older.mjs';

const stored = (h, key) => JSON.parse(fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8')).jobs[key];
const letter = field('cl', 'Cover letter', { type: 'input_file' });
const LETTER = 'I like small teams and developer tools.';
const lettered = (value = LETTER) => ({ id: 'cl', kind: 'file', by: 'letter', value, name: PERSON.name });

test('for J find boards --count is a switch, and the other search options take a value', () => {
  const h = home();
  assert.match(h.j('find', 'boards', '--count', '--words', h.file({ title: ['engineer'] }), '--only', h.file(['Acme'])).say, /--count goes without --only/);
  assert.match(h.j('find', 'yc', '--role', 'pilot', '--budget', '5').say, /J find yc --role/);
  assert.equal(h.j('next', '--count', '1').ok, true);
});
test('J status shows the note of a move until J told, and an old copy that is still there', () => {
  const h = home({ document: null });
  const old = path.join(path.dirname(h.dir), 'job-search');
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, 'profile.json'), JSON.stringify({ search: { role: 'Backend Engineer' } }));
  const copy = path.join(h.root, '.claude', 'skills', 'job-search', 'scripts', 'lib');
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, 'move.mjs'), '');
  const r = h.must('status');
  assert.equal(r.notes.length, 1);
  assert.equal(r.oldCopy.length, 1);
  h.must('told', r.notes[0].id);
  assert.equal(h.must('status').notes, undefined);
  assert.equal(h.j('told', r.notes[0].id).why, 'no_such_note');
});
test('while the document holds the sentence, a form with a written answer waits for a yes', () => {
  const h = home({ document: doc({ text: `I like small teams.\n\n${SHOW_WRITTEN}` }) });
  h.ready('a');
  assert.equal(h.start('a').why, 'needs_yes');
  h.add('b'); h.form('b');
  assert.equal(h.answers('b', ANSWERS.map((a) => (a.id === 'why' ? { id: 'why', kind: 'open', by: 'none', ask: 'Why?' } : a))).waits.length, 1);
  assert.equal(stored(h, 'b').answers.showFirst, null);
});
test('J same keeps the answers, and they wait for a yes once the sentence is there', () => {
  const h = home();
  h.ready('a');
  h.write(doc({ text: `I like small teams. I want to work on developer tools.\n\n${SHOW_WRITTEN}` }));
  h.must('same', 'a', '--wishes', h.wishes('a'));
  assert.equal(h.start('a').why, 'needs_yes');
});
test('an account on a host lifts the sign in and account stops there, and no other stop', () => {
  const h = home();
  for (const k of ['a', 'b', 'c', 'd']) h.add(k);
  const stop = (key, kind, ...more) => h.must('form', key, '--stop', kind, '--words', 'no', ...more);
  h.must('add', h.file([{ key: 'a', company: 'Company a', title: 'Backend Engineer', url: 'https://jobs.example.org/a' }]));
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
  assert.equal(h.check('a', step, { fields, over: { cl: [path.basename(entry.file)] } }).ok, true);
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
test('J status counts no job that is marked no as waiting for work', () => {
  const h = home();
  h.add('a'); h.add('b', { fit: 20, mark: 'no' });
  assert.deepEqual(h.must('status').jobs, { form: 1 });
});
