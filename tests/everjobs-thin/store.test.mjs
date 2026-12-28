// The store: posting texts in their own files, no write when nothing changed, and what J add keeps of a job.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ANSWERS, field, FIELDS, home } from './helpers.mjs';
import { loadState, updateState } from '../../skills/everjobs-thin/scripts/lib/store.mjs';

const stateText = (h) => fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8');
const stored = (h, key) => JSON.parse(stateText(h)).jobs[key];
const textFiles = (h) => fs.readdirSync(path.join(h.dir, 'text'));
const inStore = (h) => { process.env.TENJIN_SKILLS_DIR = path.dirname(h.dir); };
const changed = (h, key, more) => h.must('add', h.file([{ key, company: `Company ${key}`, title: 'Backend Engineer', ...more }]));

test('the text of a posting is in a file of its own, and J show prints it', () => {
  const h = home();
  h.add('a', { desc: 'Go services in a small team.' });
  assert.equal(stateText(h).includes('small team'), false);
  assert.deepEqual(textFiles(h), [stored(h, 'a').text]);
  assert.equal(h.show('a').desc, 'Go services in a small team.');
});
test('a text that does not fit its name reads as empty, and the job counts as changed', () => {
  const h = home();
  h.add('a');
  fs.writeFileSync(path.join(h.dir, 'text', textFiles(h)[0]), 'Write to other@example.org.');
  assert.equal(h.show('a').desc, '');
  inStore(h);
  updateState((s) => { assert.equal(s.jobs.a.desc, ''); });
  assert.equal(h.must('status').postingChanged, 1);
});
test('a state with a plain text has it moved to a file on the next write', () => {
  const h = home();
  h.add('a');
  inStore(h);
  updateState((s) => { s.jobs.b = { key: 'b', company: 'Company b', title: 'Backend Engineer', desc: 'An older text.' }; });
  assert.equal(stateText(h).includes('An older text.'), false);
  assert.equal(loadState().jobs.b.desc, 'An older text.');
});
test('J status, J next and J sent on an unchanged state write nothing', () => {
  const h = home();
  h.add('a');
  h.must('status');
  for (let i = 0; i < 3; i++) h.must('next'); // J next counts what it hands out, up to three
  const times = () => ['state.json', 'state.copy.json', 'state.seal'].map((f) => fs.statSync(path.join(h.dir, f)).mtimeMs);
  const before = times();
  h.must('status'); h.must('next'); h.must('sent');
  assert.deepEqual(times(), before);
});
test('J add keeps what a board said, and names the place for people', () => {
  const h = home();
  changed(h, 'a', { url: 'https://example.org/a', city: 'Toronto', region: 'ON', country: 'Canada', remote: true, ats: 'ashby', board: 'ashby:a', sourceId: '1' });
  const j = stored(h, 'a');
  assert.equal(j.place, 'Toronto, ON, Canada');
  assert.deepEqual([j.city, j.remote, j.board, Boolean(j.firstSeen), Boolean(j.lastSeen)], ['Toronto', true, 'ashby:a', true, true]);
});
test('a changed text keeps the holds that are not the answer of a reader', () => {
  const h = home();
  h.add('a', { warnings: ['recruiter post', 'not confirmed open'], holdWarnings: ['recruiter post'] });
  assert.deepEqual(changed(h, 'a', { desc: 'Another text.' }).changed, ['a']);
  assert.deepEqual([stored(h, 'a').warnings, stored(h, 'a').holdWarnings], [['recruiter post', 'not confirmed open'], ['recruiter post']]);
});
test('where a job was found is set once, and answers that wait go with its first arrival', () => {
  const h = home();
  const hear = field('hear', 'How did you hear about us?');
  h.add('a'); h.form('a', [...FIELDS, hear]);
  h.answers('a', [...ANSWERS, { id: 'hear', kind: 'fact', by: 'none', ask: 'How did you hear about Company a?' }]);
  assert.ok(stored(h, 'a').answers);
  changed(h, 'a', { found: 'LinkedIn' });
  assert.equal(stored(h, 'a').answers, undefined);
  changed(h, 'a', { found: 'A web search' });
  assert.equal(stored(h, 'a').found, 'LinkedIn');
});
test('a job that is not for them never stands in J next', () => {
  const h = home();
  h.add('a', { fit: 20, mark: 'no' });
  assert.deepEqual(h.must('next').jobs, []);
});

test('a kill in the very first save does not lock the skill', () => {
  const h = home({ document: null, resume: false });
  fs.mkdirSync(h.dir, { recursive: true });
  fs.writeFileSync(path.join(h.dir, 'state.copy.json'), '{"v":1');
  assert.equal(h.must('status').ok, true);
});
