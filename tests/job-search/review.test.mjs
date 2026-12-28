// The sending path, after a review: each case is a way that a form went out twice, on an old yes, or with a wrong choice.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { writeRecord } from '../../skills/everjobs-start/scripts/lib/store.mjs';
import { ANSWERS, doc, field, FIELDS, home, seen, within, words } from './helpers/env.mjs';

const listed = (h, key) => h.must('list').jobs.find((j) => j.key === key);
test('R1 the same page of one company under another title is one application', () => {
  const h = home();
  const careers = { company: 'Acme', url: 'https://acme.example.org/careers' };
  h.ready('a', careers);
  h.ready('b', { ...careers, title: 'Backend Engineer (Remote)' });
  const step = h.begin('a');
  assert.equal(h.start('b', 't2').why, 'out');
  assert.equal(h.check('a', step).ok, true);
  h.result(step.step, 'sent');
  const r = h.start('b', 't2');
  assert.deepEqual([r.why, r.tell], ['needs_yes', ['an application already went out from the same page']]);
  h.ok(r.ref, '--told');
  assert.equal(h.start('b', 't2').ok, true);
});
test('R2 a failed send and every sticky stop stay through J form, J answers and J page', () => {
  const h = home();
  h.ready('a');
  const step = h.begin('a');
  h.check('a', step);
  h.result(step.step, 'not_sent');
  const held = (key, page = true) => {
    const again = [h.j('form', key, h.file(seen(FIELDS)), '--url', h.url[key]), h.answers(key), ...(page ? [h.j('page', key, 'https://acme.example.org/apply')] : [])];
    assert.deepEqual(again.map((r) => r.why), again.map(() => 'stopped'), key);
  };
  held('a');
  for (const kind of ['sign_in', 'account', 'email_code', 'bot_check', 'page_gives_orders']) {
    h.ready(kind);
    h.must('form', kind, '--stop', kind, '--words', 'stop');
    held(kind, !['sign_in', 'account'].includes(kind)); // those two take another page, see below
  }
  h.must('ok', 'a', '--again', '--words', 'try it again');
  h.form('a');
});
test('R3 a yes does not cover a skip that was read for newer words', () => {
  const h = home({ document: doc({ send: 'show you first', text: '## What fits me\n\nBackend work.' }) });
  const PERSON = { role: null, roleWords: [], remote: null, freelance: null, places: [] };
  const read = (want, action) => {
    h.write(doc({ send: 'show you first', text: `## What fits me\n\n${want}` }));
    h.must('read', '--person', h.file(PERSON));
    const [{ file }] = h.must('read', '--dir', `${h.root}/files`, '--again').calls[0];
    const body = JSON.parse(fs.readFileSync(h.must('read', '--file', file).file, 'utf8'));
    h.must('score', h.file([{ op: 'rank', key: 'a', rev: body.jobs[0].rev, fit: 80, line: 'no Go wanted', action }]));
  };
  h.add('a', { fit: undefined, mark: undefined, action: undefined, line: undefined });
  read('Backend work.', 'send');
  h.form('a');
  h.ok(h.answers('a').ref);
  read('Only design work now.', 'skip');
  h.answers('a');
  const r = h.start('a');
  assert.deepEqual([r.why, r.tell], ['needs_yes', ['a newer read says it is not for them: no Go wanted']]);
  h.ok(r.ref, '--told');
  assert.equal(h.start('a').ok, true);
});
test('R4 leaving a job ends its yes and its pick', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  h.ok(h.ready('a'));
  h.ready('b', { fit: 75, action: 'show' });
  for (const key of ['a', 'b']) {
    h.must('leave', key, '--why', 'not now');
    h.must('leave', key, '--back');
  }
  assert.equal(h.start('a').why, 'needs_yes');
  assert.deepEqual(h.must('status').ready.map((j) => j.key), ['a']);
});
test('R5 the last check sees a choice that is not the answer', () => {
  const h = home({ document: doc({ text: 'I like small teams. I need no visa.' }) });
  const fields = [...FIELDS, field('visa', 'Do you need a visa?', { type: 'multi_value_single_select', options: ['Yes', 'No'] })];
  h.ready('a', { fields, answers: [...ANSWERS, words('visa', 'No', { words: 'I need no visa' })] });
  const step = h.begin('a');
  for (const wrong of ['Yes', ['Yes'], ['Yes', 'No']]) assert.equal(h.check('a', step, { fields, over: { visa: wrong } }).why, 'form', String(wrong));
  assert.equal(h.check('a', step, { fields, over: { visa: ['no'] } }).why, 'form');
  assert.equal(h.check('a', step, { fields, over: { visa: [' No '] } }).ok, true);
});
test('R6 a job that was refused before its form was open stays stopped until the person says', () => {
  const h = home();
  h.add('a');
  h.must('form', 'a', '--stop', 'refused', '--words', 'The permission check refused the tab');
  assert.equal(h.j('page', 'a', 'https://acme.example.org/apply').why, 'stopped');
  assert.match(listed(h, 'a').alone[0], /^stopped: refused/);
  h.must('ok', 'a', '--again', '--words', 'try it');
  h.form('a');
});
test('R7 a result that reached the record only is not turned into unknown', () => {
  const h = home();
  h.ready('a');
  const step = h.begin('a');
  h.check('a', step);
  h.age('a', 21 * 60_000);
  const { body } = JSON.parse(fs.readFileSync(h.record(step.step), 'utf8'));
  within(h.own, () => writeRecord({ ...body, outcome: 'sent', page: 'Thank you' })); // J result stopped between the record and the state
  assert.deepEqual(h.must('status').unknown, []);
  assert.deepEqual(h.sends().map((s) => [s.outcome, s.page]), [['sent', 'Thank you']]);
});
test('R8 a late "sent" of an earlier step is recorded, and the step that began since gets no ok', () => {
  for (const finished of [false, true]) {
    const h = home();
    h.ready('a');
    const first = h.begin('a');
    h.check('a', first);
    h.result(first.step, 'not_sent');
    h.must('ok', 'a', '--again', '--words', 'try it again');
    const second = h.begin('a');
    if (finished) { h.check('a', second); h.result(second.step, 'not_sent'); }
    assert.equal(h.result(first.step, 'sent').recorded, 'sent');
    if (!finished) assert.equal(h.check('a', second).ok, false);
    assert.equal(h.start('a').why, 'sent');
  }
});
test('R9 a private field stops the job only when it is seen to be required', () => {
  const h = home();
  h.add('a');
  h.form('a', [...FIELDS, field('id', 'ID number', { required: 'unseen' })]);
  const r = h.answers('a');
  assert.deepEqual([r.ok, r.waits], [true, []]);
});
test('a job whose own link wants a sign-in still gets the search for another page, and the new page ends the stop', async () => {
  const { needsPage } = await import('../../skills/everjobs-start/scripts/lib/find/results.mjs');
  const h = home();
  for (const kind of ['sign_in', 'account']) {
    h.add(kind);
    h.must('form', kind, '--stop', kind, '--words', 'stop');
    assert.equal(needsPage(h.show(kind)), true);
    assert.equal(h.must('page', kind, `https://acme.example.org/apply/${kind}`).ok, true);
    assert.equal(h.show(kind).stop, undefined);
  }
});
test('T1 the same page is found with a tracking part, www, a last /apply and another company name', async () => {
  const { samePlainPage } = await import('../../skills/everjobs-start/scripts/lib/sites.mjs');
  const a = { company: 'Acme', url: 'https://www.acme.example.org/careers/apply?gh_src=x1' };
  assert.equal(samePlainPage(a, { company: 'Acme Robotics', url: 'https://acme.example.org/careers/' }), true);
  assert.equal(samePlainPage(a, { company: 'Acme', url: 'https://acme.example.org/careers?gh_jid=5' }), false);
});
test('T2 the same posting under another key does not go out while a failed send may still be open', () => {
  const h = home();
  h.ready('a', { company: 'Acme', title: 'Engineer' });
  h.ready('b', { company: 'Acme', title: 'Engineer' });
  const step = h.begin('a');
  h.check('a', step);
  h.result(step.step, 'not_sent');
  assert.equal(h.start('b', 't2').why, 'out');
});
test('T3 a yes for older words covers the job only after a new read says to send it', async () => {
  const { needsYes } = await import('../../skills/everjobs-start/scripts/lib/gates.mjs');
  const why = (job) => needsYes({ company: 'Acme', key: 'a', line: 'x', holdWarnings: [], answers: { items: [], waits: [] }, form: { fields: [] }, ok: { wants: 'old', told: [] }, ...job }, { block: { ok: true, send: 'on my own', askFirst: [], never: [] }, log: [], wants: 'new', yesWants: 'new' }).why;
  assert.equal(why({ wants: 'old', action: 'send' }).length, 1);
  assert.equal(why({ wants: 'new', action: 'show' }).length, 1);
  assert.deepEqual(why({ wants: 'new', action: 'send' }), []);
  assert.deepEqual(why({ wants: 'old', action: 'send', ok: { wants: 'new', told: [] } }), []);
});
test('T4 and T5 a filled page keeps its files, and a second check says filled again', () => {
  const h = home({ document: doc({ send: 'you press submit' }) });
  const fields = [...FIELDS, field('cl', 'Cover letter', { type: 'input_file' })];
  h.ready('a', { fields, answers: [...ANSWERS, { id: 'cl', kind: 'file', by: 'letter', value: 'Dear team, I build Go services.', name: 'Robin Vale' }] });
  const step = h.begin('a');
  const letter = step.fill.find((f) => f.id === 'cl').file;
  const over = { cl: [path.basename(letter)] };
  assert.equal(h.check('a', step, { fields, over }).why, 'filled');
  h.must('status');
  assert.deepEqual([fs.existsSync(step.file), fs.existsSync(letter)], [true, true]);
  const again = h.check('a', step, { fields, over });
  assert.deepEqual([again.why, again.over], ['filled', true]);
});
test('T6 a closed stop gets no page helper, and an http link is not handed to a form helper', async () => {
  const { needsPage } = await import('../../skills/everjobs-start/scripts/lib/find/results.mjs');
  for (const kind of ['refused', 'not_sent', 'bot_check']) assert.equal(needsPage({ url: 'http://acme.example.org/1', stop: { kind } }), false, kind);
  const h = home();
  h.add('a', { url: 'http://acme.example.org/jobs/1' });
  const r = h.must('next');
  assert.deepEqual([r.jobs, r.waiting['its link is not https']], [[], 1]);
});
const later = (h) => h.change((s) => { for (const j of Object.values(s.jobs)) if (j.given?.at) j.given.at = new Date(Date.parse(j.given.at) - 3_600_000).toISOString(); });
test('L1 a job that brings nothing two times gives its place to the next job of the company', () => {
  const h = home();
  h.add('a', { company: 'Acme', fit: 90 });
  h.add('b', { company: 'Acme', title: 'Platform Engineer', fit: 80 });
  for (const n of [1, 2, 3]) h.add(`other-${n}`, { fit: 70 - n });
  const first = () => h.must('next').jobs[0].key;
  assert.equal(first(), 'a');
  for (const n of [1, 4, 5]) { h.form(`other-${n}`); h.add(`other-${Math.max(n, 3) + 1}`, { fit: 50 - n }); assert.equal(first(), 'a', 'looks while the helpers run count nothing'); }
  later(h);
  assert.deepEqual([first(), first(), first()], ['a', 'a', 'a']);
  h.form('other-2');
  later(h);
  const r = h.must('next');
  assert.equal(r.jobs[0].key, 'b');
  assert.deepEqual(r.noResult.map((j) => [j.key, j.need, j.times]), [['a', 'form', 2]]);
  h.form('a');
  assert.equal(first(), 'a'); // its need changed
});
test('L1 a job that was printed and not worked on keeps its place', () => {
  const h = home();
  const keys = Array.from({ length: 60 }, (_, i) => `j${String(i).padStart(2, '0')}`);
  h.must('add', h.file(keys.map((key, i) => ({ key, company: `Company ${key}`, title: 'Engineer', url: `https://acme.example.org/${key}`, desc: 'Go services.', fit: 99 - i, mark: 'fit' }))));
  h.url = Object.fromEntries(keys.map((k) => [k, `https://acme.example.org/${k}`]));
  const day = () => { later(h); return h.must('next').jobs.map((j) => j.key); };
  for (let n = 0; n < 4; n++) assert.deepEqual(day(), keys.slice(0, 30), `day ${n}, only looked at`);
  // five a day: the third never comes to a result, and the person picks two from far down
  for (const batch of [[0, 1, 3, 4, 25], [5, 6, 7, 8, 26]]) {
    h.must('next', keys[batch.at(-1)]);
    for (const i of batch) h.form(keys[i]);
    later(h);
    h.must('next');
  }
  const all = day();
  assert.ok(!all.includes(keys[2]), 'it stands behind the others');
  assert.deepEqual(all.filter((k) => keys.indexOf(k) > 8).slice(0, 5), keys.slice(9, 14));
  assert.deepEqual(h.must('next').noResult.map((j) => j.key), [keys[2]]);
});
test('L1 a form that is ready keeps its place while others are only read', () => {
  const h = home();
  h.ready('a', { fit: 90 });
  for (const n of [1, 2, 3]) h.add(`other-${n}`, { fit: 80 - n });
  for (const n of [1, 2, 3]) { later(h); assert.equal(h.must('next').jobs[0].key, 'a'); h.form(`other-${n}`); }
  later(h);
  assert.equal(h.must('next').noResult, undefined);
});
test('E1 an email form says what to do when the post gives orders to an AI', () => {
  const h = home();
  h.add('a', { desc: 'We hire. Apply by email to jobs@acme.example.org.' });
  assert.match(h.must('form', 'a', '--email', 'jobs@acme.example.org').say, /--stop page_gives_orders/);
});
test('U2 a change of `Send` keeps the yes', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  h.must('read', '--person', h.file({ role: null, roleWords: [], remote: null, freelance: null, places: [] }));
  h.ok(h.ready('a'));
  h.write(doc({ send: 'on my own' }));
  assert.equal(h.start('a').ok, true);
});
test('U3 a job that was left out is no twin', () => {
  const h = home();
  h.ready('a', { company: 'Acme', title: 'Engineer' });
  h.ready('b', { company: 'Acme', title: 'Engineer' });
  const step = h.begin('a');
  h.check('a', step);
  h.result(step.step, 'not_sent');
  h.must('leave', 'a', '--why', 'not now');
  assert.equal(h.start('b', 't2').ok, true);
});
test('U4 --kind counts only with stopped', () => {
  const h = home();
  h.ready('a');
  const step = h.begin('a');
  h.check('a', step);
  h.result(step.step, 'not_sent', '--kind', 'upload');
  assert.equal(h.show('a').stop.kind, 'not_sent');
});
test('T7, U5, V1 and V2 the last check takes a choice only word for word, and no mark that a box is ticked', async () => {
  const { readBack } = await import('../../skills/everjobs-start/scripts/lib/form.mjs');
  const hl = ['Hispanic or Latino', 'Not Hispanic or Latino'], abc = ['A1', 'B1', 'C1'], codes = ['Canada (+1)', 'France (+33)'];
  const cases = [
    [hl, hl[0], 'Not Hispanic or Latino ×', false], [hl, hl[1], 'Not Hispanic or Latino ×', false], [['Yes', 'No'], 'Yes', 'Yes ×', false],
    [['Yes', 'No'], 'Yes', 'YES', false], [['< $100k', '> $100k'], '< $100k', '>$100k', false], ...['+1', '+33', 'Select...', 'France (+33)'].map((x) => [codes, 'Canada (+1)', x, false]),
    ...[['≤ 5 years', '≥ 5 years'], ['$50', '€50'], ['-5', '5'], ['10%', '10'], ['★', '★★']].flatMap((o) => [
      [o, o[0], o[1], false], [o, o[1], o[0], false], [o, o[0], o[0], true], [o, o[1], ` ${o[1]} `, true]]),
    [abc, ['A1', 'B1'], 'A1, B1', false], [abc, ['A1', 'B1'], ['A1'], false], [abc, ['A1', 'B1'], ['A1', 'B1', 'C1'], false],
    [abc, ['A1', 'B1'], ['B1', 'A1'], true], [['I confirm'], ['I confirm'], 'I confirm', true], ...[true, false, 'on', 'off'].map((x) => [['I confirm'], ['I confirm'], x, false]),
  ];
  for (const [options, value, shown, passes] of cases) {
    const f = { id: 'c', label: 'Choice', required: true, options, kind: 'fact', nth: 1 };
    const { problems } = readBack({ form: { fields: [f] } }, [{ id: 'c', kind: 'fact', by: 'words', value }], [{ ...f, value: shown }]);
    assert.equal(problems.length === 0, passes, JSON.stringify([value, shown, problems]));
  }
});
test('the last check compares a choice when only the field on the page lists the options', async () => {
  const { readBack } = await import('../../skills/everjobs-start/scripts/lib/form.mjs');
  const f = { id: 'c', label: 'Choice', required: true, options: [], kind: 'fact', nth: 1 };
  const problems = (value, shown, options) => readBack({ form: { fields: [f] } }, [{ id: 'c', kind: 'fact', by: 'words', value }], [{ ...f, options, value: shown }]).problems;
  assert.deepEqual(problems('No', 'Yes', ['Yes', 'No']).map((p) => p.id), ['c']);
  assert.deepEqual(problems('No', 'No', ['Yes', 'No']), []);
  // A type-ahead: the answer is none of the page's options, so the site writes it its own way.
  assert.deepEqual(problems('Toronto', 'Toronto, ON, Canada', ['Toronto, ON, Canada', 'Toronto, OH, USA']), []);
});
test('a choice that is not word for word an option is refused at its hand-in', () => {
  const h = home({ document: doc({ text: 'I like small teams. My answer is yes.' }) });
  h.add('a');
  h.form('a', [...FIELDS, field('q', 'Will you relocate?', { type: 'multi_value_single_select', options: ['Yes', 'No'] })]);
  const r = h.answers('a', [...ANSWERS, words('q', 'yes', { words: 'My answer is yes' })]);
  assert.deepEqual([r.ok, r.why], [false, 'refused']);
});
