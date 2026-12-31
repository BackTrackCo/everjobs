// Their pick stands: a set-aside or unwanted job that they name is made ready, the number never holds it back, and only a closed job and one
// already applied to are refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIELDS, ANSWERS, doc, home, seen } from './helpers/env.mjs';

test('a job that was set aside, or that the check dropped, is made ready once they pick it', () => {
  const h = home();
  h.add('a', { action: 'send' });
  h.add('b', { action: 'skip' });
  h.must('leave', 'a', '--why', 'not picked from the first list');
  assert.equal(h.next().jobs.length, 0);
  const r = h.must('pick', h.file({ asked: ['a', 'b'] }));
  assert.deepEqual(r.jobs.map((j) => [j.key, j.need, j.picked]), [['a', 'form', true], ['b', 'form', true]]);
  h.form('a');
  assert.equal(h.answers('a').ok, true);
});

test('a job that they applied to is refused when they pick it, and named', () => {
  const h = home();
  h.ready('a', { company: 'Acme' });
  h.send('a');
  const r = h.must('pick', h.file({ asked: ['a'] }));
  assert.deepEqual(r.applied.map((j) => j.key), ['a']);
  assert.match(r.say, /Acme/);
  assert.equal(r.jobs.length, 0);
});

test('the number never holds back a job that they picked, on the list or at the start', () => {
  const h = home({ document: doc({ most: '1 a day', send: 'you press submit' }) });
  h.ready('a', { company: 'Acme' });
  h.add('b', { company: 'Globex' }); h.form('b'); h.answers('b');
  assert.equal(h.check('b', h.begin('b')).why, 'filled'); // theirs to press, and it takes the day's one place
  h.ready('c', { company: 'Initech' });
  const before = h.start('c');
  assert.equal(before.why, 'most', JSON.stringify(before));
  h.must('pick', h.file({ asked: ['c'] }));
  const after = h.start('c');
  assert.equal(after.ok, true, JSON.stringify(after));
});
