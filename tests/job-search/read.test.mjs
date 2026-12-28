// Reading and scoring: the person, what waits, the files, the scores and the list.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { doc, home, RESUME } from './helpers/env.mjs';

const WANT = 'Backend work in Go. No managing.';
const PERSON = { role: 'backend engineer', roleWords: ['golang'], remote: true, freelance: 'off', places: ['Toronto'] };
const fitting = (want = WANT, more = {}) => doc({ ...more, text: `## My goal and pace\n\nFive a day.\n\n## What fits me\n\n<!-- a hint -->\n${want}\n\n## Answers I give\n\nNone yet.` });
const fresh = { fit: undefined, mark: undefined, line: undefined, action: undefined };
const setup = ({ document = fitting() } = {}) => {
  const h = home({ document });
  h.person = (p = PERSON) => h.must('read', '--person', h.file(p));
  h.read = (...flags) => h.must('read', '--dir', path.join(h.root, 'files'), ...flags);
  h.slices = (r) => r.calls.flat().filter((a) => a.kind === 'slice');
  h.body = (file) => JSON.parse(fs.readFileSync(h.must('read', '--file', file).file, 'utf8'));
  h.score = (ops) => h.j('score', h.file(ops));
  h.job = (key) => JSON.parse(fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8')).jobs[key];
  return h;
};
// jobs that were read and wait for their score
const readJobs = (keys, more = {}) => {
  const h = setup();
  for (const k of keys) h.add(k, { ...fresh, ...more });
  h.person();
  for (const s of h.slices(h.read())) h.body(s.file);
  return h;
};
const rank = (key, fit, more = {}) => ({ op: 'rank', key, fit, line: 'a doubt', action: 'send', ...more });

test('J read asks for the person, and again when the section changed', () => {
  const h = setup();
  const r = h.j('read');
  assert.deepEqual([r.why, r.section], ['person', WANT]);
  h.person();
  assert.equal(h.read().jobs, 0);
  h.write(fitting('Only remote work.'));
  assert.equal(h.j('read').why, 'person');
});
test('the reader file holds the note, the person and each job with its text', () => {
  const h = setup();
  h.add('a', { ...fresh, desc: `Инженер 後端 ${'We build billing services. '.repeat(1500)}Requirements: five years of Go, café.`, city: 'Toronto', country: 'Canada', salary: '150000 CAD/year', openConfirmed: true });
  h.person();
  const [slice] = h.slices(h.read());
  const body = h.body(slice.file);
  assert.deepEqual(Object.keys(body), ['read', 'note', 'person', 'jobs']);
  assert.equal(body.note, WANT);
  assert.deepEqual(body.person, { ...PERSON, applying: 'automatic', facts: {}, resume: RESUME.trim() });
  const [job] = body.jobs;
  assert.deepEqual([job.status, job.place, job.pay, job.open, job.remote], ['new', 'Toronto, Canada', '150000 CAD/year', 'yes', false]);
  assert.ok(job.text.length > 1 && job.text.every((l) => l.length <= 160));
  assert.ok(job.text.join(' ').endsWith('five years of Go, café.'), 'no cut end');
  assert.ok(job.rev.startsWith(`${h.job('a').hash}.`));
});
test('with no heading the note is all the text outside the block', () => {
  const h = setup({ document: doc({ text: 'I like small teams.' }) });
  h.add('a', fresh); h.person();
  assert.equal(h.body(h.slices(h.read())[0].file).note, 'I like small teams.');
});
test('slices hold at most 20 jobs, 8 to a call, and an open one is handed out once', () => {
  const h = setup();
  h.must('add', h.file(Array.from({ length: 170 }, (_, i) => ({ key: `k${i}`, company: `Company ${i}`, title: 'Engineer', desc: `Text ${i}.` }))));
  h.person();
  const r = h.read();
  assert.deepEqual(r.calls.map((c) => c.length), [8, 8]);
  assert.equal(h.slices(r).reduce((n, s) => n + s.count, 0), 170);
  assert.deepEqual([h.read().jobs, h.read('--again').jobs], [0, 170]);
});
test('a left job and a job at a Never company are not read', () => {
  const h = setup({ document: doc({ never: 'Company a', text: `## What fits me\n\n${WANT}` }) });
  h.add('a', fresh); h.add('b', fresh); h.add('c', fresh);
  h.must('leave', 'b', '--why', 'not for me');
  h.person();
  assert.equal(h.read().jobs, 1);
});
test('a score: the mark from the number and the action, and what a rank needs', () => {
  const h = readJobs(['a', 'b', 'c']);
  assert.equal(h.score([{ op: 'rank', key: 'a', fit: 60 }]).ok, false);
  assert.equal(h.score([rank('a', 70), rank('b', 50), rank('c', 49, { action: 'skip', contactTitles: ['Head of Engineering'] })]).ranked, 3);
  assert.deepEqual(['a', 'b', 'c'].map((k) => h.job(k).mark), ['fit', 'possible', 'no']);
  assert.deepEqual(h.job('c').contactTitles, ['Head of Engineering']);
});
test('a score needs a read, the second one of a job is dropped, and one of another text too', () => {
  const h = readJobs(['a', 'b']);
  h.add('c', fresh);
  const r = h.score([rank('a', 80), rank('a', 20), rank('b', 80, { rev: 'another' }), rank('c', 80)]);
  assert.deepEqual([r.ranked, r.ignored, r.superseded, r.needsFullRead], [1, ['a'], ['b'], ['c']]);
  assert.equal(h.job('a').fit, 80);
});
test('one bad op lands nothing', () => {
  const h = readJobs(['a', 'b']);
  assert.equal(h.score([rank('a', 80), rank('b', 101)]).ok, false);
  assert.equal(h.job('a').fit, undefined);
});
test('a warning with hold stays with the job', () => {
  const h = readJobs(['a']);
  h.score([rank('a', 80), { op: 'warn', key: 'a', warning: 'recruiter post', hold: true }]);
  assert.deepEqual([h.job('a').warnings, h.job('a').readHolds, h.must('list').jobs[0].warnings], [undefined, ['recruiter post'], ['recruiter post']]);
});
test('after a changed wish the job is read again, is held in J next, and counts as older', () => {
  const h = readJobs(['a']);
  h.score([rank('a', 80)]);
  assert.equal(h.read().jobs, 0);
  h.write(fitting('Only remote work.'));
  h.person();
  assert.equal(h.must('status').found.olderWishes, 1);
  assert.deepEqual(h.must('next').waiting, { 'its score is for older words': 1 });
  assert.equal(h.read().jobs, 1);
});
test('a skip for a job with a form stays possible', () => {
  const h = readJobs(['a']);
  h.score([rank('a', 80)]);
  h.form('a');
  h.write(fitting('Only remote work.'));
  h.person();
  h.body(h.slices(h.read())[0].file);
  h.score([rank('a', 30, { action: 'skip' })]);
  assert.equal(h.job('a').mark, 'possible');
});
test('posts and jobs with no page to apply on get files of their own', () => {
  const h = setup({ document: fitting(WANT, { paid: 'at most 1 USD a week on searches' }) });
  h.add('a', { url: 'https://www.linkedin.com/jobs/view/1' });
  h.person();
  h.change((s) => { s.posts = [{ url: 'https://news.ycombinator.com/item?id=1', author: 'someone', text: 'We hire a Go engineer. jobs@example.org', status: 'new', source: 'hn' }]; });
  const agents = h.read().calls.flat();
  const file = (kind) => JSON.parse(fs.readFileSync(agents.find((a) => a.kind === kind).file, 'utf8'));
  assert.deepEqual(file('posts').posts[0].emails, ['jobs@example.org']);
  assert.deepEqual(file('posts').person, { role: PERSON.role, roleWords: PERSON.roleWords });
  assert.deepEqual(file('pages').jobs.map((j) => j.key), ['a']);
  assert.ok(file('pages').never.includes('linkedin.com'));
  assert.equal(file('pages').paid, 'at most 1 USD a week on searches');
  assert.deepEqual([h.must('status').found.posts, h.must('status').found.noPage], [1, 1]);
});
test('J list --keys gives the stage of these jobs, writes nothing, takes no lock and says busy on a half-written record', () => {
  const h = setup();
  h.add('a', fresh); h.add('b,c', fresh); h.add('d', fresh); h.add('other', fresh);
  h.must('result', 'd', 'sent', '--person', 'I applied');
  h.change((s) => { s.jobs['b,c'].stop = { kind: 'closed', words: 'gone' }; });
  const files = () => fs.readdirSync(h.dir, { recursive: true }).sort().map((f) => [f, fs.statSync(path.join(h.dir, f)).isFile() ? fs.readFileSync(path.join(h.dir, f), 'base64') : null]);
  const before = files();
  const stages = () => h.must('list', '--keys', 'a', 'b,c', 'd', 'gone').jobs.map((j) => `${j.key}: ${j.stage}`);
  assert.deepEqual(stages(), ['a: can go', 'b,c: stopped', 'd: sent']);
  fs.writeFileSync(path.join(h.dir, 'state.lock'), String(process.pid)); // a writer holds it
  assert.equal(stages().length, 3);
  fs.rmSync(path.join(h.dir, 'state.lock'));
  assert.deepEqual(files(), before);
  for (const f of ['state.json', 'state.copy.json']) fs.appendFileSync(path.join(h.dir, f), ' ');
  const half = files();
  assert.equal(h.j('list', '--keys', 'a').why, 'busy');
  assert.deepEqual(files(), half);
});
test('J list gives the best first, with counts and what is not shown', () => {
  const h = setup();
  h.add('a', { fit: 55, mark: 'possible' }); h.add('b', { fit: 90, found: 'LinkedIn' }); h.add('c', fresh);
  h.add('d', { fit: 10, mark: 'no', firstSeen: '2020-01-01T00:00:00.000Z' });
  const r = h.must('list', '--count', '2');
  assert.deepEqual(r.jobs.map((j) => j.company), ['Company b', 'Company a']);
  assert.deepEqual([r.jobs[0].found, r.counts], ['LinkedIn', { fit: 1, possible: 1, no: 1, unread: 1, shown: 2, more: 2 }]);
  assert.equal(h.must('list', '--mark', 'no').jobs.length, 1);
  assert.equal(h.must('list', '--days', '7').jobs.length, 3);
});
