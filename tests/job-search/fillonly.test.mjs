// "you press submit": the page is filled, the tab stays open, and the person presses submit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { doc, field, FIELDS, home, PERSON, seen, words } from './helpers/env.mjs';

const fill = (more = {}) => home({ document: doc({ send: 'you press submit', ...more }) });
const listed = (h, key) => h.must('list').jobs.find((j) => j.key === key);
const filled = (h, key) => {
  const step = h.begin(key);
  return { step, r: h.check(key, step) };
};

test('J start needs no yes, J check reads the page back and never says ok', () => {
  const h = fill({ most: '1 a day' });
  h.ready('a', { fit: 80, action: 'prepare' });
  h.ready('b');
  const step = h.begin('a');
  assert.deepEqual([step.fillOnly, step.tell], [true, ['they want to see this kind before it goes out']]);
  const bad = h.check('a', step, { over: { email: '' } });
  assert.deepEqual([bad.ok, bad.why], [false, 'form']);
  const r = h.check('a', step);
  assert.deepEqual([r.ok, r.why, r.over], [false, 'filled', true]);
  assert.equal(h.records().length, 0);
  assert.equal(h.start('b').why, 'most'); // the filled form takes its place of `Most`
  const s = h.must('status');
  assert.deepEqual(s.filled.map((j) => [j.key, j.company, j.title, j.page, j.tab]), [['a', 'Company a', 'Backend Engineer', h.url.a, step.tab]]);
  assert.equal(s.sent.today, 0);
  assert.ok(step.file && fs.existsSync(step.file), 'the file stays for their submit');
});
test('a yes does not make J check say ok', () => {
  const h = fill();
  h.ok(h.ready('a'));
  assert.equal(filled(h, 'a').r.why, 'filled');
  assert.equal(h.records().length, 0);
});
test('a page started under another value and checked under this one gets no ok', () => {
  const h = home({ document: doc({ send: 'on my own' }) });
  h.ready('a');
  const step = h.begin('a');
  h.write(doc({ send: 'you press submit' }));
  assert.equal(h.check('a', step).why, 'filled');
});
test('a required field with no answer is left open for them, and nothing with one is ever sent', () => {
  const fields = [...FIELDS.slice(0, 2), FIELDS[2], field('why', 'Why us?', { type: 'textarea' })];
  const none = (id, ask) => ({ id, kind: id === 'resume' ? 'file' : 'open', by: 'none', ask });
  const answers = [words('name', PERSON.name), words('email', PERSON.email), none('resume', 'Which resume?'), none('why', 'Why us?')];
  const h = fill();
  h.ready('a', { fields, answers });
  assert.equal(h.must('next').jobs[0].fillOnly, true);
  assert.deepEqual(h.must('status').questions.map((q) => q.ask), ['Which resume?', 'Why us?']); // still asked
  const step = h.begin('a');
  assert.deepEqual([step.file, step.leaveEmpty.map((f) => f.id)], [undefined, ['resume', 'why']]);
  assert.equal(h.check('a', step, { fields, over: { email: '' } }).why, 'form'); // an answered one still has to be right
  const r = h.check('a', step, { fields, over: { resume: [] } });
  assert.deepEqual([r.why, r.open], ['filled', ['Resume', 'Why us?']]);
  assert.deepEqual(h.must('status').filled[0].leftEmpty, ['Resume: left open for you', 'Why us?: left open for you']);

  const own = home({ document: doc({ send: 'on my own' }) });
  own.ready('a', { fields, answers });
  assert.equal(own.start('a').why, 'question');
  own.write(doc({ send: 'you press submit' }));
  const begun = own.begin('a');
  own.write(doc({ send: 'on my own' })); // they change their mind while it is filled
  assert.equal(own.check('a', begun, { fields }).why, 'question');
  assert.equal(own.records().length, 0);
});
test('Never still stops it', () => {
  const h = fill({ never: 'Company a' });
  h.ready('a');
  assert.equal(h.start('a').why, 'never');
});
test('a filled job is not offered again, and J ok --again puts it back', () => {
  const h = fill();
  h.ready('a');
  assert.equal(h.must('next').jobs[0].fillOnly, true);
  const { step } = filled(h, 'a');
  assert.deepEqual(h.must('next').jobs, []);
  assert.equal(h.start('a').why, 'filled');
  assert.deepEqual(listed(h, 'a').alone, ['filled, waits for you in its tab']);
  h.write(doc({ send: 'on my own' }));
  assert.equal(h.start('a').why, 'filled');
  h.must('ok', 'a', '--again', '--words', 'the tab is gone');
  assert.equal(fs.existsSync(step.file), false);
  assert.equal(h.start('a').ok, true);
});
test('"I sent that one" is recorded for a filled job and for one with no form, and neither goes out again', () => {
  const h = fill();
  h.ready('a');
  h.add('b');
  const { step } = filled(h, 'a');
  for (const key of ['a', 'b']) assert.equal(h.must('result', key, 'sent', '--person', 'I sent it').recorded, 'sent');
  assert.equal(h.records().length, 2);
  assert.deepEqual([h.must('status').filled, h.must('status').sent.all, h.must('status').sent.today], [[], 2, 2]); // what they sent themselves counts for today
  assert.equal(fs.existsSync(step.file), false);
  assert.equal(h.start('a').why, 'sent');
  h.ready('c', { company: 'Company a' });
  assert.ok(h.begin('c').tell.includes('the same company and title had an application in the last 90 days'));
});
test('a helper that clicked all the same is recorded, and sending stops', () => {
  const h = fill();
  h.ready('a');
  const { step } = filled(h, 'a');
  const r = h.result(step.step, 'sent');
  assert.equal(r.recorded, 'sent');
  assert.match(r.halt, /without its last check/);
});
test('only the file is missing: the person gets the page with what to add, and a send never goes without it', () => {
  const h = fill();
  h.ready('a');
  const step = h.begin('a');
  const check = (over, ...flags) => h.j('check', step.step, h.file(seen(h.filled(step, FIELDS, over))), '--tab', step.tab, '--url', h.url.a, ...flags);
  assert.deepEqual([check({ resume: '' }).why, check({ resume: undefined }).why, check({ resume: '', email: '' }, '--no-file', 'the box took no file').why], ['file', 'file', 'form']);
  assert.equal(h.must('status').filled.length, 0);
  const r = check({ resume: '' }, '--no-file', 'the box took no file');
  assert.deepEqual([r.ok, r.why, r.over, r.add], [false, 'filled', true, ['Resume']]);
  assert.deepEqual(check({}).add, ['Resume']); // asked again
  const [job] = h.must('status').filled;
  assert.deepEqual([job.add, job.noFile, fs.existsSync(step.file)], [[{ label: 'Resume', file: step.file }], 'the box took no file', true]);
  h.write(doc({ send: 'on my own' }));
  h.ready('b');
  const s = h.begin('b');
  const c = h.j('check', s.step, h.file(seen(h.filled(s, FIELDS, { resume: '' }))), '--tab', s.tab, '--url', h.url.b, '--no-file', 'the box took no file');
  assert.deepEqual([c.ok, c.why, c.over], [false, 'file', undefined]);
  assert.match(c.say, /--kind upload/);
  assert.equal(h.records().length, 0);
});
