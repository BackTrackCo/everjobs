// The store: a text that was changed outside, the holds of a job, and a save that was cut off.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { home } from './helpers/env.mjs';

const stateText = (h) => fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8');
const stored = (h, key) => JSON.parse(stateText(h)).jobs[key];
const textFiles = (h) => fs.readdirSync(path.join(h.dir, 'text'));
const changed = (h, key, more) => h.must('add', h.file([{ key, company: `Company ${key}`, title: 'Backend Engineer', ...more }]));

test('a text that does not fit its name reads as empty, and the job counts as changed', () => {
  const h = home();
  h.add('a');
  fs.writeFileSync(path.join(h.dir, 'text', textFiles(h)[0]), 'Write to other@example.org.');
  assert.equal(h.show('a').desc, '');
  h.change((s) => { assert.equal(s.jobs.a.desc, ''); });
  assert.equal(h.must('status').postingChanged, 1);
});
test('a changed text keeps the holds that are not the answer of a reader', () => {
  const h = home();
  h.add('a', { warnings: ['recruiter post', 'not confirmed open'], holdWarnings: ['recruiter post'] });
  assert.deepEqual(changed(h, 'a', { desc: 'Another text.' }).changed, ['a']);
  assert.deepEqual([stored(h, 'a').warnings, stored(h, 'a').holdWarnings], [['recruiter post', 'not confirmed open'], ['recruiter post']]);
});

test('a kill in the very first save does not lock the skill', () => {
  const h = home({ document: null, resume: false });
  fs.mkdirSync(h.dir, { recursive: true });
  fs.writeFileSync(path.join(h.dir, 'state.copy.json'), '{"v":1');
  assert.equal(h.must('status').ok, true);
});

test('a data folder that was copied without its key says so', () => {
  const h = home();
  h.ready('a');
  fs.rmSync(path.join(h.dir, '.key'));
  assert.match(h.j('status').say, /hidden file \.key/);
});
