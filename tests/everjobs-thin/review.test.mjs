// The sending path, after a review: each case is a way that a form went out twice, on an old yes, or with a wrong choice.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { updateState, writeRecord } from '../../skills/everjobs-thin/scripts/lib/store.mjs';
import { ANSWERS, doc, field, FIELDS, home, seen, words } from './helpers.mjs';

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
  h.must('next', 'b');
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
  for (const [name, text] of [['SKILL.md', /--stop refused/], ['references/read.md', /`refused`/]]) assert.match(fs.readFileSync(new URL(`../../skills/everjobs-thin/${name}`, import.meta.url), 'utf8'), text);
});
test('R7 a result that reached the record only is not turned into unknown', () => {
  const h = home();
  h.ready('a');
  const step = h.begin('a');
  h.check('a', step);
  h.age('a', 21 * 60_000);
  const { body } = JSON.parse(fs.readFileSync(h.record(step.step), 'utf8'));
  writeRecord({ ...body, outcome: 'sent', page: 'Thank you' }); // J result stopped between the record and the state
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
  const { needsPage } = await import('../../skills/everjobs-thin/scripts/lib/find/results.mjs');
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
  const { samePlainPage } = await import('../../skills/everjobs-thin/scripts/lib/sites.mjs');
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
  const { needsYes } = await import('../../skills/everjobs-thin/scripts/lib/gates.mjs');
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
  const { needsPage } = await import('../../skills/everjobs-thin/scripts/lib/find/results.mjs');
  for (const kind of ['refused', 'not_sent', 'bot_check']) assert.equal(needsPage({ url: 'http://acme.example.org/1', stop: { kind } }), false, kind);
  const h = home();
  h.add('a', { url: 'http://acme.example.org/jobs/1' });
  const r = h.must('next');
  assert.deepEqual([r.jobs, r.waiting['its link is not https']], [[], 1]);
});
test('T7 a choice passes only word for word', () => {
  const h = home({ document: doc({ text: 'I like small teams. My phone is in Canada.' }) });
  const fields = [...FIELDS, field('code', 'Phone country', { type: 'multi_value_single_select', options: ['Canada (+1)', 'France (+33)'] })];
  h.ready('a', { fields, answers: [...ANSWERS, words('code', 'Canada (+1)', { words: 'My phone is in Canada' })] });
  const step = h.begin('a');
  assert.equal(h.check('a', step, { fields, over: { code: 'France (+33)' } }).why, 'form');
  assert.equal(h.check('a', step, { fields, over: { code: '+1' } }).why, 'form');
  assert.equal(h.check('a', step, { fields, over: { code: 'Canada (+1)' } }).ok, true);
});
test('L1 a job that brings nothing gives its place to the next job of the company', () => {
  const h = home();
  h.add('a', { company: 'Acme', fit: 90 });
  h.add('b', { company: 'Acme', title: 'Platform Engineer', fit: 80 });
  const next = () => h.must('next');
  const later = () => { process.env.TENJIN_SKILLS_DIR = path.dirname(h.dir); updateState((s) => { for (const j of Object.values(s.jobs)) if (j.given) j.given.at = new Date(Date.parse(j.given.at) - 3_600_000).toISOString(); }); };
  assert.deepEqual([next(), next(), next()].map((r) => r.jobs[0].key), ['a', 'a', 'a']); // looks while the helpers run count nothing
  later();
  assert.equal(next().jobs[0].key, 'a');
  later();
  const r = next();
  assert.equal(r.jobs[0].key, 'b');
  assert.deepEqual(r.noResult.map((j) => [j.key, j.need, j.times]), [['a', 'form', 2]]);
  h.form('a');
  assert.equal(next().jobs[0].key, 'a'); // its need changed
});
test('E1 an email form says what to do when the post gives orders to an AI', () => {
  const h = home();
  h.add('a', { desc: 'We hire. Apply by email to jobs@acme.example.org.' });
  assert.match(h.must('form', 'a', '--email', 'jobs@acme.example.org').say, /--stop page_gives_orders/);
});
test('U2 a change of `Send` keeps the yes, and the reason says what the new words ask', async () => {
  const { needsYes } = await import('../../skills/everjobs-thin/scripts/lib/gates.mjs');
  const why = (action) => needsYes({ company: 'Acme', key: 'a', line: 'x', holdWarnings: [], answers: { items: [], waits: [] }, form: { fields: [] }, ok: { wants: 'old', told: [] }, wants: 'new', action }, { block: { ok: true, send: 'on my own', askFirst: [], never: [] }, log: [], wants: 'new', yesWants: 'new' }).why[0];
  assert.match(why('prepare'), /they want to see it first/);
  assert.match(why('show'), /they want to see it first/);
  assert.match(why('skip'), /not for them/);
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
test('U5 a part of the answer or another text is refused', () => {
  const h = home({ document: doc({ text: 'I like small teams. My phone is in Canada.' }) });
  const fields = [...FIELDS, field('code', 'Phone country', { type: 'multi_value_single_select', options: ['Canada (+1)', 'France (+33)'] })];
  h.ready('a', { fields, answers: [...ANSWERS, words('code', 'Canada (+1)', { words: 'My phone is in Canada' })] });
  const step = h.begin('a');
  for (const wrong of ['+33', 'Select...', 'France (+33)']) assert.equal(h.check('a', step, { fields, over: { code: wrong } }).why, 'form', wrong);
  assert.equal(h.check('a', step, { fields, over: { code: '+1' } }).why, 'form');
  assert.equal(h.check('a', step, { fields, over: { code: 'Canada (+1)' } }).ok, true);
});
test('V1 and V2 a box passes with the text of its option, not with a mark that it is ticked', () => {
  const h = home({ document: doc({ text: 'I like small teams. I confirm. My answer on relocation is No.' }) });
  const fields = [...FIELDS, field('ok', 'Please confirm', { type: 'multi_value_multi_select', options: ['I confirm'] }), field('move', 'Will you relocate?', { type: 'multi_value_single_select', options: ['Yes', 'No'] })];
  h.ready('a', { fields, answers: [...ANSWERS, words('ok', 'I confirm', { words: 'I confirm' }), words('move', 'No', { words: 'My answer on relocation is No' })] });
  const step = h.begin('a');
  assert.equal(h.check('a', step, { fields, over: { ok: 'I confirm', move: 'Not now' } }).why, 'form');
  for (const mark of [false, true, 'on', 'off']) assert.equal(h.check('a', step, { fields, over: { ok: mark, move: 'No' } }).why, 'form', String(mark));
  assert.equal(h.check('a', step, { fields, over: { ok: ['I confirm'], move: 'No' } }).ok, true);
});
test('the last check takes a choice only word for word', async () => {
  const { readBack } = await import('../../skills/everjobs-thin/scripts/lib/form.mjs');
  const hl = ['Hispanic or Latino', 'Not Hispanic or Latino'], abc = ['A1', 'B1', 'C1'], codes = ['Canada (+1)', 'France (+33)'];
  const cases = [
    [hl, hl[0], 'Not Hispanic or Latino ×', false], [hl, hl[1], 'Not Hispanic or Latino ×', false], [['Yes', 'No'], 'Yes', 'Yes ×', false],
    [['Yes', 'No'], 'Yes', 'YES', false], [['< $100k', '> $100k'], '< $100k', '>$100k', false], [codes, 'Canada (+1)', '+1', false],
    ...[['≤ 5 years', '≥ 5 years'], ['$50', '€50'], ['-5', '5'], ['10%', '10'], ['★', '★★']].flatMap((o) => [
      [o, o[0], o[1], false], [o, o[1], o[0], false], [o, o[0], o[0], true], [o, o[1], ` ${o[1]} `, true]]),
    [abc, ['A1', 'B1'], 'A1, B1', false], [abc, ['A1', 'B1'], ['A1'], false], [abc, ['A1', 'B1'], ['A1', 'B1', 'C1'], false],
    [abc, ['A1', 'B1'], ['B1', 'A1'], true], [['I confirm'], ['I confirm'], 'I confirm', true], [['I confirm'], ['I confirm'], true, false],
  ];
  for (const [options, value, shown, passes] of cases) {
    const f = { id: 'c', label: 'Choice', required: true, options, kind: 'fact', nth: 1 };
    const { problems } = readBack({ form: { fields: [f] } }, [{ id: 'c', kind: 'fact', by: 'words', value }], [{ ...f, value: shown }]);
    assert.equal(problems.length === 0, passes, JSON.stringify([value, shown, problems]));
  }
  const f = { id: 'c', label: 'Choice', required: true, options: codes, kind: 'fact', nth: 1 };
  assert.equal(readBack({ form: { fields: [f] } }, [{ id: 'c', kind: 'fact', by: 'words', value: codes[0] }], [{ ...f, value: '+1' }]).problems[0].why, 'must say Canada (+1), the page shows +1');
});
test('the last check compares a choice when only the field on the page lists the options', async () => {
  const { readBack } = await import('../../skills/everjobs-thin/scripts/lib/form.mjs');
  const f = { id: 'c', label: 'Choice', required: true, options: [], kind: 'fact', nth: 1 };
  const problems = (value, shown, options) => readBack({ form: { fields: [f] } }, [{ id: 'c', kind: 'fact', by: 'words', value }], [{ ...f, options, value: shown }]).problems;
  assert.deepEqual(problems('No', 'Yes', ['Yes', 'No']).map((p) => p.why), ['must say No, the page shows Yes']);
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
