// Small faults that the last check of the pull request found.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { ANSWERS, doc, field, FIELDS, home, words } from './helpers/env.mjs';

test('a try again is not promised for a job whose send nobody can tell about', () => {
  const h = home();
  h.ready('a');
  h.must('result', 'a', 'sent', '--person', 'I sent it');
  h.change((s) => { s.jobs.a.end.outcome = 'unknown'; s.jobs.a.stop = { kind: 'bot_check', words: '', at: new Date().toISOString() }; });
  const [r] = h.must('ok', 'a', '--again', '--words', 'try it again').jobs;
  assert.deepEqual([r.again, r.why], [undefined, 'unknown']);
});

test('J status puts what needs the person first and stays short with many forms that wait', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const terms = field('terms', 'I agree to the terms', { type: 'checkbox', kind: 'legal', text: 'Terms. '.repeat(100) });
  h.add('seen');
  for (let i = 0; i < 45; i++) h.ready(`j${i}`, { fields: [...FIELDS, terms], answers: [...ANSWERS, { id: 'terms', kind: 'legal', by: 'agree', words: 'I like small teams.' }] });
  h.change((s) => { s.jobs.seen.stop = { kind: 'bot_check', words: 'Are you human?', at: new Date().toISOString() }; });
  const s = h.must('status');
  const text = JSON.stringify(s, null, 1);
  assert.ok(text.length < 28000, `${text.length} characters`);
  assert.ok(Object.keys(s).indexOf('stopped') < Object.keys(s).indexOf('ready'));
  assert.equal(s.ready.length + s.readyMore, 45);
  assert.equal(s.stopped.length, 1);
});

test('two bot checks at two employers under co.uk hold no third one', async () => {
  const body = fs.readFileSync(new URL('../../skills/everjobs-start/workflows/apply.js', import.meta.url), 'utf8').replace('export const meta', 'const meta');
  const run = new (Object.getPrototypeOf(async () => {}).constructor)('agent', 'parallel', 'args', body);
  const jobs = [1, 2, 3].map((n) => ({ key: `k${n}`, company: `C${n}`, title: 'T', url: `https://careers.c${n}.co.uk/1`, need: 'fill' }));
  let turn = Promise.resolve();
  const out = await run((p, o) => { const n = Number(o.label.at(-1)); return (turn = turn.then(() => ({ outcome: n < 3 ? 'bot_check' : 'sent' }))); }, async (list) => { const got = []; for (const f of list) got.push(await f()); return got; }, { skillDir: '/s', jobs });
  assert.match(out[2], /sent/);
});

test('a writer call that fails does not lose the report of the other jobs', async () => {
  const body = fs.readFileSync(new URL('../../skills/everjobs-start/workflows/apply.js', import.meta.url), 'utf8').replace('export const meta', 'const meta');
  const run = new (Object.getPrototypeOf(async () => {}).constructor)('agent', 'parallel', 'args', body);
  const jobs = [['k1', 'answers'], ['k2', 'fill']].map(([key, need]) => ({ key, company: key, title: 'T', url: 'https://x.example', need }));
  const out = await run(async (p, o) => { if (o.phase === 'Write') throw new Error('the budget is spent'); return { outcome: 'sent' }; }, (list) => Promise.all(list.map((f) => f().catch(() => null))), { skillDir: '/s', jobs });
  assert.match(out[0], /no answers/);
  assert.match(out[1], /sent/);
});

test('J sent refuses a --days that is no number', () => {
  const h = home();
  for (const bad of ['abc', '0', '1.5']) assert.match(h.j('sent', '--days', bad).say, /whole number/);
  assert.equal(h.must('sent', '--days', '2').sends.length, 0);
});

test('J show --to-write stays within what one call prints', () => {
  const h = home();
  h.add('a', { desc: 'Go services. '.repeat(3000) });
  const r = h.must('show', 'a', '--to-write');
  assert.ok(JSON.stringify(r, null, 1).length <= 28100);
  assert.equal(r.jobs[0].descCut, true);
});

test('two boxes with one label that stay empty can be told apart', () => {
  const h = home();
  const more = [field('x1', 'If yes, please explain', { required: false, parent: 'Relatives here?' }), field('x2', 'If yes, please explain', { required: false, parent: 'Worked here?' })];
  h.ready('a', { fields: [...FIELDS, ...more] });
  assert.deepEqual(h.begin('a').leaveEmpty.map((x) => [x.id, x.parent]), [['x1', 'Relatives here?'], ['x2', 'Worked here?']]);
});

test('an email that they send themselves says nothing about a tab', () => {
  const h = home({ document: doc({ send: 'you press submit' }) });
  const { answered } = h.mail('a', 'jobs@northwind.example');
  assert.equal(answered.ok, true);
  const step = h.must('start', 'a');
  const r = h.j('check', step.step, h.file({ to: step.to, subject: step.subject, text: step.text }));
  assert.equal(r.why, 'filled');
  assert.doesNotMatch(r.say, /tab|click/);
});

test('a text box is no file field, whatever the writer calls it', () => {
  const h = home({ resume: true });
  h.add('a');
  const fields = [...FIELDS, field('paste', 'Paste your resume', { type: 'textarea' })];
  h.form('a', fields);
  const r = h.answers('a', [...ANSWERS, { id: 'paste', kind: 'file', by: 'resume' }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.notEqual(h.show('a').answers.items.find((x) => x.id === 'paste').value, '<resume>');
});
