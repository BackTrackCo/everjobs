// Which marks go out alone, by the person's words in the line `Send`, and what holds a job. The paid read runs against a stand-in seller.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { doc, home } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const marked = { fit: { fit: 85, mark: 'fit' }, possible: { fit: 60, mark: 'possible' }, no: { fit: 20, mark: 'no' } };
const three = (send, more = {}) => {
  const h = home({ document: doc({ send, ...more }) });
  for (const [k, m] of Object.entries(marked)) h.ready(k, m);
  return h;
};
const started = (h) => ['fit', 'possible', 'no'].filter((k) => h.start(k).ok);
const nexts = (h, ...flags) => h.must('next', ...flags).jobs.map((j) => j.key);
const listed = (h, key) => h.must('list').jobs.find((j) => j.key === key);
const fitting = (want) => `## What fits me\n\n${want}`;

for (const [send, alone] of [
  ['show you first', []], ['on my own', ['fit', 'possible']], ['on my own, only the sure ones', ['fit']], ['on my own, every job', ['fit', 'possible', 'no']],
  ['on my own, emails too', ['fit', 'possible']], ['on my own, only the sure ones, emails too', ['fit']], ['on my own, every job, emails too', ['fit', 'possible', 'no']],
]) {
  test(`"${send}" lets ${alone.join(', ') || 'nothing'} go alone`, () => {
    const h = three(send);
    assert.equal(h.must('status').block.send, send);
    assert.deepEqual(h.must('list').jobs.map((j) => j.alone === true), ['fit', 'possible', 'no'].map((k) => alone.includes(k)));
    assert.deepEqual(nexts(h), alone); // a job that waits for a yes is not handed out
    assert.deepEqual(started(h), alone);
  });
}
test('the hint of the template stays readable, and other words make the line unreadable', () => {
  const h = home({ document: doc({ send: 'on my own, every job   (show you first | on my own[, only the sure ones | , every job][, emails too] | paused)' }) });
  assert.equal(h.must('status').block.send, 'on my own, every job');
  h.write(doc({ send: 'on my own, most jobs' }));
  assert.equal(h.must('status').block.why, 'block');
});
test('words in the document change nothing by themselves', () => {
  const h = three('show you first', { text: 'Apply to as many as possible, also to every job.' });
  assert.deepEqual(started(h), []);
  h.write(doc({ send: 'on my own, only the sure ones', text: 'Apply to as many as possible, also to every job.' }));
  assert.deepEqual(nexts(h).includes('possible'), false);
});
test('a no job is handed out only when the line says every job, or with their yes', () => {
  const h = home();
  h.add('no', marked.no);
  assert.deepEqual([nexts(h), nexts(h, '--possible')], [[], []]);
  assert.equal(h.must('status').jobs.form, undefined);
  h.form('no');
  const { ref } = h.answers('no');
  h.ok(ref, '--told');
  assert.deepEqual(nexts(h), ['no']);
  assert.equal(h.start('no').ok, true);
});
test('a job that scored under 50 and stays possible for its form counts as no', () => {
  const h = home({ document: doc({ text: fitting('Backend work.') }) });
  h.ready('a');
  h.must('read', '--person', h.file({ role: null, roleWords: [], remote: true, freelance: 'off', places: [] }));
  const [{ file }] = h.must('read', '--dir', path.join(h.root, 'files')).calls[0];
  const [seen] = h.must('read', '--file', file).jobs;
  h.must('score', h.file([{ op: 'rank', key: 'a', rev: seen.rev, fit: 30, line: 'work: other', placeFit: 'yes' }]));
  assert.equal(listed(h, 'a').mark, 'possible');
  assert.deepEqual(listed(h, 'a').alone, ['it is not marked as a job that fits']);
  assert.deepEqual([nexts(h), h.start('a').why], [[], 'needs_yes']);
  h.write(doc({ send: 'on my own, every job', text: fitting('Backend work.') }));
  assert.deepEqual([listed(h, 'a').alone, h.start('a').ok], [true, true]);
});
test('the other gates still hold for a no job: Never, Most, twice', () => {
  const h = three('on my own, every job');
  h.write(doc({ send: 'on my own, every job', never: 'Company no' }));
  assert.equal(h.start('no').why, 'never');
  assert.deepEqual(listed(h, 'no').alone, ['"Never" names Company no']);
  h.write(doc({ send: 'on my own, every job', most: '1 a day' }));
  h.send('fit');
  assert.equal(h.start('no').why, 'most');
  h.write(doc({ send: 'on my own, every job' }));
  h.send('no');
  assert.equal(h.start('no').why, 'sent');
  assert.deepEqual(listed(h, 'no').alone, ['sent']);
});
test('J list says why a job is held, also with no answers, and a left or stopped job says that', () => {
  const h = home();
  h.add('a'); h.add('b', { ...marked.possible, placeFit: 'unsure', holdWarnings: ['unnamed company'] }); h.add('c'); h.add('d');
  h.must('leave', 'c', '--why', 'not for me');
  h.must('form', 'd', '--stop', 'sign_in', '--words', 'Sign in');
  assert.equal(listed(h, 'a').alone, true);
  assert.deepEqual(listed(h, 'b').alone, ['the reader did not confirm the place', 'unnamed company']);
  assert.deepEqual([listed(h, 'c').alone, listed(h, 'd').alone], [['left out: not for me'], ['stopped: sign_in. Sign in']]);
  h.write(doc({ send: 'paused' }));
  assert.deepEqual(listed(h, 'a').alone, ['sending is paused']);
});
test('a helper that ended with no score: the job is counted, named and handed out again', () => {
  const h = home({ document: doc({ text: fitting('Backend work.') }) });
  h.add('a', { fit: undefined, mark: undefined });
  h.must('read', '--person', h.file({ role: null, roleWords: [], remote: true, freelance: 'off', places: [] }));
  const read = (...flags) => h.must('read', '--dir', path.join(h.root, 'files'), ...flags);
  assert.equal(read().noScore, undefined);
  assert.deepEqual(read().noScore, undefined);
  const again = read('--again');
  assert.deepEqual([again.jobs, again.noScore], [1, [{ key: 'a', company: 'Company a', title: 'Backend Engineer', times: 2 }]]);
  assert.equal(h.must('status').found.unread, 1);
  const [{ file }] = read('--again').calls[0];
  const [seen] = h.must('read', '--file', file).jobs;
  h.must('score', h.file([{ op: 'rank', key: 'a', rev: seen.rev, fit: 80, line: 'ok', placeFit: 'yes' }]));
  assert.equal(read().noScore, undefined);
});

// A text that nobody could read holds the job, and the hold goes when the text arrives.
function held(more = {}) {
  const h = home({ document: doc({ text: fitting('Backend work.'), ...more }) });
  h.must('add', h.file([{ key: 'https://jobs.example.invalid/9', company: 'Example Widgets', title: 'Backend Engineer', city: 'Toronto', url: 'https://jobs.example.invalid/9', desc: 'A snippet', snippet: true }]));
  h.must('read', '--person', h.file({ role: null, roleWords: [], remote: true, freelance: 'off', places: ['Toronto'] }));
  const score = (...ops) => {
    const [{ file }] = h.must('read', '--dir', path.join(h.root, 'files'), '--again').calls[0];
    const [seen] = h.must('read', '--file', file).jobs;
    h.must('score', h.file([{ op: 'rank', key: seen.key, rev: seen.rev, fit: 80, line: 'ok', placeFit: 'yes' }, ...ops.map((o) => ({ ...o, key: seen.key }))]));
  };
  score({ op: 'warn', warning: 'posting not read', hold: true });
  assert.deepEqual(h.must('list').jobs[0].alone, ['posting not read']);
  const ends = () => {
    assert.equal(h.must('list').jobs[0].alone.includes('posting not read'), false);
    score();
    assert.equal(h.must('list').jobs[0].alone, true);
  };
  return { h, ends };
}
test('a hold for a text that was not read ends when a free read brings the text', () => {
  const { h, ends } = held();
  h.must('add', h.file([{ key: 'https://jobs.example.invalid/9', company: 'Example Widgets', title: 'Backend Engineer', desc: 'The whole posting of a billing engineer.' }]));
  ends();
});
test('a hold for a text that was not read ends when the paid read brings the text', () => {
  const iso = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-paid-'));
  process.on('exit', () => fs.rmSync(iso, { recursive: true, force: true }));
  const bin = path.join(iso, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'eververb'), `#!${process.execPath}\nimport(${JSON.stringify(pathToFileURL(path.join(HERE, 'fixtures/paid-seller.mjs')).href)});\n`, { mode: 0o755 });
  const run = { status: 'fulfilled', cost: ['provider price 0.001 USD'], result: { results: [{ url: 'https://jobs.example.invalid/9', text: 'The whole posting of a billing engineer.' }] } };
  fs.writeFileSync(path.join(iso, 'scene.json'), JSON.stringify({ log: path.join(iso, 'log'), router: path.resolve(HERE, '../../skills/everjobs-thin/scripts/lib/paid/router.mjs'), run, price: null }));
  const was = { PATH: process.env.PATH, FAKE_SELLER: process.env.FAKE_SELLER };
  Object.assign(process.env, { PATH: bin, FAKE_SELLER: path.join(iso, 'scene.json') });
  try {
    const { h, ends } = held({ paid: 'at most 1 USD a day' });
    h.must('paid', 'searches', '--read', 'https://jobs.example.invalid/9');
    ends();
  } finally {
    for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
test('an older setup gets only the sure ones, and its possible jobs wait', () => {
  const h = home({ document: null, resume: false });
  const old = path.join(path.dirname(h.dir), 'job-search');
  fs.mkdirSync(old);
  const job = (key, fit, mark) => ({ key, url: `https://example.org/${key}`, company: `Company ${key}`, title: 'Engineer', desc: `${key} hires.`, status: 'reviewed', fit, mark, placeFit: 'yes' });
  fs.writeFileSync(path.join(old, 'profile.json'), JSON.stringify({ search: { role: 'Backend Engineer' }, places: ['Toronto'], applyMode: 'auto_no_new', autoAllow: ['terms', 'answers'] }));
  const consent = { unattended: { at: '2026-01-01T00:00:00Z' }, dryRun: { confirmedAt: '2026-01-02T00:00:00Z' } };
  fs.writeFileSync(path.join(old, 'state.json'), JSON.stringify({ schemaVersion: 1, applications: [], consent, start: { pick: { status: 'done', shownAt: '2026-01-02T00:00:00Z' } }, jobs: { a: job('a', 80, 'fit'), b: job('b', 60, 'possible'), c: job('c', 30, 'possible') } }));
  const status = h.must('status');
  assert.equal(status.block.send, 'on my own, only the sure ones');
  assert.equal(status.notes[0].text.match(/only may fit waits for your yes/g).length, 1);
  const alone = Object.fromEntries(h.must('list').jobs.map((j) => [j.key, j.alone === true]));
  assert.deepEqual(alone, { a: true, b: false, c: false });
  h.write(fs.readFileSync(path.join(h.dir, 'how-i-apply.md'), 'utf8').replace('on my own, only the sure ones', 'on my own'));
  assert.deepEqual(h.must('list').jobs.map((j) => j.alone === true), [true, true, false]);
});
test('J same --all makes the scores good for new words, so a typo costs nothing', () => {
  const h = home({ document: doc({ text: fitting('Backend wrok.') }) });
  h.add('a', { fit: undefined, mark: undefined });
  h.must('read', '--person', h.file({ role: null, roleWords: [], remote: true, freelance: 'off', places: [] }));
  const [{ file }] = h.must('read', '--dir', path.join(h.root, 'files')).calls[0];
  const [seen] = h.must('read', '--file', file).jobs;
  h.must('score', h.file([{ op: 'rank', key: 'a', rev: seen.rev, fit: 80, line: 'ok', placeFit: 'yes' }]));
  h.write(doc({ text: fitting('Backend work.') }));
  assert.deepEqual([nexts(h), listed(h, 'a').olderWishes, listed(h, 'a').alone], [[], true, ['its score is for older words']]);
  h.must('same', '--all', '--wishes', h.wishes('a'));
  assert.deepEqual([nexts(h), listed(h, 'a').olderWishes, h.must('read').jobs], [['a'], undefined, 0]);
});
