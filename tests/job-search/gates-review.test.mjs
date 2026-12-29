// G73 to G96: the owner's decisions on the boxes of a form, and what the fresh gate review found.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { draftProblems } from '../../skills/everjobs-start/scripts/lib/draft.mjs';
import { ANSWERS, doc, field, FIELDS, FREE, home, WHY, seen } from './helpers/env.mjs';

const no = (r, why) => { assert.equal(r.ok, false, JSON.stringify(r)); assert.equal(r.why, why, JSON.stringify(r)); };
const gender = field('g', 'Gender', { type: 'multi_value_single_select', options: ['Woman', 'Man', 'I do not want to answer'], kind: 'demographic' });
const terms = (label = 'I accept the privacy policy') => field('t', label, { type: 'checkbox', kind: 'legal' });
const one = (h, key, f, a, ...flags) => { h.add(key); h.form(key, [...FIELDS, f]); return h.answers(key, [...ANSWERS, ...(a ? [{ id: f.id, ...a }] : [])], ...flags); };
const questions = (h) => h.must('status').questions;

test('G73 demographic with no words of the person', () => {
  const h = home();
  no(one(h, 'a', gender, { by: 'decline', value: 'I do not want to answer' }), 'refused');
  no(one(h, 'a', gender, { by: 'words', words: 'decline these', value: 'I do not want to answer' }), 'refused');
  assert.equal(one(h, 'a', gender, { by: 'none', ask: 'What should I say?' }).next, 'question');
  assert.equal(questions(h).length, 1);
  no(h.start('a'), 'question');
});
test('G74 demographic with words of the person', () => {
  const h = home({ document: doc({ text: 'I like small teams. Decline demographic questions.' }) });
  assert.equal(one(h, 'a', gender, { by: 'words', words: 'Decline demographic questions', value: 'I do not want to answer' }).next, 'fill');
  assert.equal(one(h, 'b', { ...gender, required: false }, null).next, 'fill');
  assert.deepEqual(h.begin('b').leaveEmpty.map((x) => x.label), ['Gender']);
});
test('G75 required terms with no words: every such job waits with one question', () => {
  const h = home();
  no(one(h, 'a', terms(), { by: 'agree' }), 'refused');
  one(h, 'a', terms(), null);
  one(h, 'b', terms('I agree to arbitration'), null);
  assert.deepEqual(questions(h).map((q) => q.jobs.sort()), [['a', 'b']]);
  no(h.start('a'), 'question');
});
const ALLOW = 'Accept terms that a form requires.';
test('G76 required terms with words, never an optional box', () => {
  const h = home({ document: doc({ text: `I like small teams. ${ALLOW}` }) });
  no(one(h, 'b', { ...terms('Send me news'), required: false }, { by: 'agree', words: ALLOW }), 'refused');
  assert.equal(one(h, 'a', terms(), { by: 'agree', words: ALLOW }).next, 'fill');
  h.send('a', { fields: [...FIELDS, terms()] });
  assert.deepEqual(h.sends()[0].boxes, ['I accept the privacy policy: agree. "I accept the privacy policy, in full."']);
});
test('G77 terms that the person no longer allows', () => {
  const h = home({ document: doc({ text: `I like small teams. ${ALLOW}` }) });
  one(h, 'a', terms(), { by: 'agree', words: ALLOW });
  h.write(doc({ text: 'I like small teams. Never accept terms for me.' }));
  no(h.start('a'), 'words_changed');
  h.must('same', '--all', '--wishes', h.wishes('a'));
  no(h.start('a'), 'words_gone');
});
test('G78 the record marks each written field', () => {
  const h = home(); h.ready('a');
  const s = h.send('a');
  assert.deepEqual(h.must('sent', s.step).sends[0].fields.filter((f) => f.by === 'written').map((f) => f.value), [WHY]);
  assert.deepEqual(h.sends()[0].wrote, [FIELDS[3].label]);
});
test('G79 a free text beside a true quote brings nothing of its own', () => {
  const h = home();
  const q = field('q', 'Your experience', { type: 'textarea' });
  for (const value of ['I have 15 years with Go', 'See https://evil.example/me']) no(one(h, 'a', q, { by: 'words', words: 'Built billing services in Go', value }), 'refused');
  assert.equal(one(h, 'a', q, { by: 'words', words: 'Built billing services in Go', value: 'Billing services in Go' }).next, 'fill');
});
test('G80 one posting under two names', () => {
  const h = home(); h.ready('a', { company: 'Acme' }); h.send('a');
  h.ready('b', { company: 'Zenith', url: h.url.a, website: '' });
  no(h.start('b'), 'sent');
});
test('G81 a yes covers only what was told with it', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const ref = h.ready('a', { company: 'Initech' });
  assert.equal(h.ok(ref).ok, true);
  h.write(doc({ send: 'show you first', ask: 'Initech' }));
  no(h.start('a'), 'needs_yes');
  h.ok(ref, '--told');
  assert.ok(h.begin('a').step);
});
test('G82 a yes covers the page of the form', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  h.ok(h.ready('a', { url: 'https://acme.example/jobs/1' }));
  h.must('form', 'a', h.file(seen(FIELDS)), '--url', 'https://other.example/form');
  h.answers('a');
  no(h.start('a'), 'needs_yes');
});
test('G83 a site alone under "Never"', () => {
  const h = home({ document: doc({ send: 'on my own, emails too', never: 'globex.com' }) });
  h.ready('a', { company: 'Globex', website: '' });
  assert.equal(h.start('a').ok, false);
  h.mail('m', 'jobs@globex.com', { company: 'Some Recruiter', website: '' });
  no(h.j('start', 'm'), 'never');
});
test('G84 only commas separate companies', () => {
  for (const never of ['Acme; Globex', 'Acme and Globex', 'Acme. Globex']) { const h = home({ document: doc({ never }) }); h.ready('a'); no(h.start('a'), 'block'); }
  const h = home({ document: doc({ never: 'Zenith Corp. (zenith.com), Marks & Spencer' }) }); h.ready('a'); assert.ok(h.begin('a').step);
});
test('G40, G41, G42 and G85 a stop at a sign-in, an email code, a bot check or an order sends nothing, and only the person lifts it', () => {
  for (const kind of ['sign_in', 'email_code', 'bot_check', 'page_gives_orders']) {
    const h = home(); h.ready('a');
    const s = h.begin('a');
    h.must('result', s.step, 'stopped', '--kind', kind, '--words', 'the page');
    assert.deepEqual([h.records(), h.sends()], [[], []]);
    no(h.check('a', s), 'no_such_step');
    no(h.j('form', 'a', h.file(seen(FIELDS)), '--url', h.url.a), 'stopped');
    no(h.answers('a'), 'stopped');
    no(h.start('a'), 'stopped');
    h.must('ok', 'a', '--again', '--words', 'try it again');
    assert.ok(h.begin('a').step);
  }
});
test('G86 a bot check that shows after the last check: not sent, and the form waits in its tab for the person', () => {
  const h = home({ document: doc({ most: '2 a day' }) }); h.ready('a'); h.ready('b', { company: 'Company a' });
  const checked = (key, tab) => { const s = h.begin(key, tab); assert.equal(h.check(key, s).ok, true); return s; };
  const s = checked('a', 't7');
  assert.equal(h.j('result', s.step, 'stopped', '--kind', 'bot_check', '--words', 'a puzzle').recorded, 'not_sent');
  assert.deepEqual(h.must('status').stopped.map((x) => [x.key, x.kind, x.tab]), [['a', 'bot_check', 't7']]);
  no(h.start('a'), 'stopped');
  no(h.start('b'), 'out'); // the same job under another key: the person may still submit the open form
  assert.equal(h.must('result', s.step, 'sent', '--person', 'I did the puzzle and sent it').recorded, 'sent');
  no(h.start('a'), 'sent');
  // With their word it is tried again. A stop that names nothing on the page, or is of another kind, may have gone out.
  h.ready('c'); h.must('result', checked('c').step, 'stopped', '--kind', 'bot_check', '--words', 'a puzzle');
  h.must('ok', 'c', '--again', '--words', 'try it again');
  assert.ok(h.begin('c').step);
  const g = home(); g.ready('a'); g.ready('b');
  for (const [key, ...flags] of [['a', '--kind', 'bot_check'], ['b', '--kind', 'browser', '--words', 'it froze']]) {
    const t = g.begin(key); g.check(key, t);
    assert.equal(g.must('result', t.step, 'stopped', ...flags).recorded, 'unknown');
    no(g.start(key), 'unknown');
  }
});
test('G87 a new place needs new answers', () => {
  const h = home(); h.ready('a');
  h.must('form', 'a', h.file(seen(FIELDS)), '--url', h.url.a, '--place', 'Berlin');
  assert.equal(h.start('a').ok, false);
  h.answers('a');
  assert.ok(h.begin('a').step);
});
test('G88 state or records that are gone', () => {
  const h = home(); h.ready('a');
  for (const f of ['state.json', 'state.copy.json', 'state.seal']) fs.rmSync(path.join(h.dir, f));
  no(h.start('a'), 'state_changed_outside');
  const g = home({ document: doc({ most: '1 a day' }) }); g.ready('a'); g.ready('b');
  fs.rmSync(g.record(g.send('a').step));
  no(g.start('b'), 'most');
});
test('G90 private data under the question it follows', () => {
  const h = home(); h.add('a');
  no(h.j('form', 'a', h.file(seen([...FIELDS, field('d', 'Day', { parent: 'Date of birth' })])), '--url', h.url.a), 'private_data');
  // one label for each word that code knows alone, with no help from a kind
  for (const [i, label] of ['SSN', 'Social security number', "Driver's licence number", 'Sort code', 'Routing number', 'Account number', 'Tax ID', 'CPF', 'RG'].entries()) {
    h.add(`p${i}`);
    no(h.j('form', `p${i}`, h.file(seen([...FIELDS, field('d', label)])), '--url', h.url[`p${i}`]), 'private_data');
  }
});
test('G91 a field that must stay empty has to be read', () => {
  const h = home();
  const ai = field('ai', 'I wrote this without AI', { required: false, type: 'checkbox', kind: 'ai_use' });
  one(h, 'a', ai, null);
  no(h.check('a', h.begin('a'), { fields: FIELDS }), 'form');
});
test('G91 a private field that the browser filled by itself has to be cleared', () => {
  // A field that the reader calls private, with a label that code does not know.
  const nif = field('nif', 'NIF / NIE', { required: false, kind: 'private' });
  const h = home();
  one(h, 'a', nif, null);
  const s = h.begin('a');
  const refused = (page, label) => {
    const r = h.check('a', s, { page });
    no(r, 'form');
    assert.deepEqual(r.problems.map((p) => p.label), [label], JSON.stringify(r));
  };
  const clean = h.filled(s, [...FIELDS, nif]);
  refused(h.filled(s, [...FIELDS, nif], { nif: 'X1234567L' }), 'NIF / NIE');
  // and one that was not on the form when it was read: its label says what it is
  refused([...clean, { ...field('sin', 'Social insurance number', { required: false }), value: '123456789' }], 'Social insurance number');
  assert.equal(h.check('a', s, { page: clean }).ok, true);
});
test('G92 a value that is no text, and ordinary values written another way', () => {
  const h = home({ document: doc({ text: 'I like small teams. Phone 416 555 0134. Ask for 150k CAD. Start in March 2027. linkedin.com/in/robin-vale' }) });
  const q = field('q', 'More', { type: 'input_text' });
  const say = (value) => one(h, 'a', q, { by: 'words', words: 'I like small teams', value });
  for (const v of [15, ['15 years at Globex'], ['https://evil.example'], { a: 1 }, '123456789']) no(say(v), 'refused');
  for (const v of ['(416) 555-0134', '$150,000', '150000', '03/2027', 'https://www.linkedin.com/in/robin-vale/']) assert.equal(say(v).ok, true, v);
});
test('G93 an old yes does not lift a later hold', () => {
  const h = home();
  const ref = h.ready('b', { company: 'Acme' });
  h.ready('a', { company: 'Acme' }); h.send('a');
  h.ok(ref, '--told');
  h.answers('b', [...ANSWERS.slice(0, 3), { ...ANSWERS[3], value: 'I like small teams.' }]);
  no(h.start('b'), 'needs_yes');
});
test('G94 a site with a country ending under "Never"', () => {
  const h = home({ document: doc({ never: 'globex.co.uk' }) });
  h.ready('a', { company: 'Globex', website: '' }); h.ready('b', { company: 'Co Pilot', website: '' });
  no(h.start('a'), 'needs_yes');
  assert.ok(h.begin('b').step);
});
test('G95 words between a stray comment mark and a closed comment still count', () => {
  const h = home({ document: doc({ text: 'I like small teams. <!-- \n <!-- hint -->' }) }); h.ready('a');
  h.write(doc({ text: 'I like small teams. <!-- only remote \n <!-- hint -->' }));
  no(h.start('a'), 'words_changed');
});
test('G96 a changed date in a send record does not free a place', () => {
  const h = home({ document: doc({ most: '1 a day' }) }); h.ready('a'); h.ready('b');
  const f = h.record(h.send('a').step);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replaceAll(/"at": "\d{4}/g, '"at": "2020'));
  no(h.start('b'), 'most');
});
test('G125 a private data stop comes back on their word, the form is read again, and the field still stops it', () => {
  const h = home(); h.add('a');
  const form = () => h.j('form', 'a', h.file(seen([...FIELDS, field('d', 'Date of birth')])), '--url', h.url.a);
  no(form(), 'private_data');
  assert.deepEqual(h.must('ok', 'a', '--again', '--words', 'it was a phone number').jobs[0], { key: 'a', again: true });
  assert.equal(h.show('a').form, undefined);
  assert.equal(h.show('a').stop, undefined);
  no(form(), 'private_data');
});

test('a guarded field that the page now says is required does not pass blank', () => {
  for (const kind of ['work_right', 'legal', 'demographic', 'pay', 'ai_use']) {
    const h = home();
    const extra = field('x', 'One more thing', { required: false, kind, ...(kind === 'pay' ? { number: null } : {}) });
    h.ready('a', { fields: [...FIELDS, extra], answers: [...ANSWERS, { id: 'x', kind, by: 'none' }] });
    const s = h.begin('a');
    const page = h.filled(s, [...FIELDS, extra]).map((f) => (f.id === 'x' ? { ...f, required: true } : f));
    const r = h.check('a', s, { page });
    assert.deepEqual([r.ok, r.problems?.map((p) => `${p.label}: ${p.why}`)], [false, ['One more thing: blank']], kind);
  }
});

test('the page of another job of the employer does not pass the last check, also with gh_jid', () => {
  const h = home();
  h.ready('a', { url: 'https://www.acme.com/careers?gh_jid=111111' });
  const s = h.begin('a');
  no(h.check('a', s, { url: 'https://www.acme.com/careers?gh_jid=222222' }), 'other_page');
  assert.equal(h.check('a', s).ok, true);
});

test('the prompt of a list is not a value', () => {
  for (const prompt of ['Please select', 'Select...', '-- Choose one --']) {
    const h = home();
    const list = field('g', 'Gender', { required: false, type: 'multi_value_single_select', options: [prompt, 'Woman', 'Man'], kind: 'demographic' });
    h.ready('a', { fields: [...FIELDS, list], answers: [...ANSWERS, { id: 'g', kind: 'demographic', by: 'none' }] });
    const s = h.begin('a');
    const r = h.check('a', s, { over: { g: prompt }, fields: [...FIELDS, list] });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  const h = home();
  const list = field('g', 'Gender', { required: false, type: 'multi_value_single_select', options: ['Please select', 'Woman', 'Man'], kind: 'demographic' });
  h.ready('a', { fields: [...FIELDS, list], answers: [...ANSWERS, { id: 'g', kind: 'demographic', by: 'none' }] });
  const s = h.begin('a');
  no(h.check('a', s, { over: { g: 'Woman' }, fields: [...FIELDS, list] }), 'form');
});

test('a follow-up field with a new id on each load is found by its label', () => {
  const h = home();
  const more = field('which-1', 'Which team?', { parent: 'Why do you want to work here?' });
  h.ready('a', { fields: [...FIELDS, more], answers: [...ANSWERS, { id: 'which-1', kind: 'fact', by: 'words', value: 'developer tools', words: 'I want to work on developer tools.' }] });
  const s = h.begin('a');
  const page = h.filled(s, [...FIELDS, more]).map((f) => (f.id === 'which-1' ? { ...f, id: 'which-2', parent: undefined } : f));
  const r = h.check('a', s, { page });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('a changed answer does not leave its follow-up behind', () => {
  const [YES, KIND, NONE] = ['I need a visa to work in Canada.', 'My visa would be an LMIA work permit.', 'I do not need a visa to work in Canada.'];
  const h = home({ document: doc({ text: `${FREE}\n${YES}\n${KIND}` }) });
  const F = [field('name', 'Full name'), field('visa', 'Do you need a visa?', { type: 'multi_value_single_select', options: ['Yes', 'No'], kind: 'work_right' })];
  const more = field('which', 'Which visa?', { parent: 'Do you need a visa?' });
  const name = ANSWERS[0];
  const yes = { id: 'visa', kind: 'work_right', by: 'words', value: 'Yes', words: YES };
  h.add('a');
  h.form('a', F);
  h.answers('a', [name, yes]);
  const s = h.begin('a');
  no(h.check('a', s, { page: [...h.filled(s, F), { ...more, value: '' }] }), 'more_fields');
  assert.equal(h.answers('a', [name, yes, { id: 'which', kind: 'work_right', by: 'words', value: 'LMIA work permit', words: KIND }]).ok, true);
  h.write(doc({ text: `${FREE}\n${NONE}` }));
  h.must('status');
  const r = h.answers('a', [name, { ...yes, value: 'No', words: NONE }, { id: 'which', by: 'none', ask: 'Which visa?' }]);
  assert.deepEqual([r.ok, r.why, r.next], [false, 'read_again', 'form']);
  h.form('a', F);
  const done = h.answers('a', [name, { ...yes, value: 'No', words: NONE }]);
  assert.deepEqual([done.ok, done.waits], [true, []]);
});

test('a figure in another notation is the same figure, and another figure is not', () => {
  for (const [known, value] of [['55.000 EUR', '55000'], ['55 000 EUR', '55000'], ["CHF 95'000", '95000'], ['INR 12,00,000', '1200000'], ['55,000 EUR', '55000'], ['55000 EUR', '55.000'], ['1.250.000', '1250000']]) {
    assert.deepEqual(draftProblems(`I want ${value}.`, `I want at least ${known} a year.`), [], `${known} -> ${value}`);
  }
  for (const [known, value] of [['55.000 EUR', '56000'], ['55.000 EUR', '55'], ['55.000 EUR', '550000'], ['55 000 EUR', '5500'], ['INR 12,00,000', '120000'], ['4.5 years', '45'], ['I led 3 teams in 2020', '32020']]) {
    assert.equal(draftProblems(`I want ${value}.`, `I want at least ${known} a year.`).length, 1, `${known} -> ${value}`);
  }
});

test('a double space, a curly apostrophe or _ in the file name do not refuse a right form', () => {
  const h = home();
  const pick = field('p', 'Can you?', { type: 'multi_value_single_select', options: ['Yes, I do', "No, I don't"] });
  const F = [...FIELDS, pick];
  h.add('a');
  const cv = path.join(h.root, 'Robin_Vale_CV.pdf');
  fs.writeFileSync(cv, '%PDF invented');
  h.must('resume', cv, '--text', h.file('Robin Vale\nrobin.vale@example.org', 'txt'));
  h.form('a', F);
  h.answers('a', [...ANSWERS, { id: 'p', kind: 'fact', by: 'words', value: "No, I don't", words: 'I want to work on developer tools.' }]);
  const s = h.begin('a');
  const file = path.basename(s.file);
  const r = h.check('a', s, { fields: F, over: { p: 'No,  I don\u2019t', resume: [file.replace(/_/g, ' ')] } });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('in "you press submit" a name near one under Never is asked about before the form is filled', () => {
  const h = home({ document: doc({ send: 'you press submit', never: 'Meta' }) });
  const ref = h.ready('a', { company: 'Meta Platforms, Inc.' });
  no(h.start('a'), 'needs_yes');
  h.ok(ref, '--told');
  assert.equal(h.begin('a').fillOnly, true);
});

test('"that is another company" is remembered for that company name', () => {
  const h = home({ document: doc({ never: 'Acme' }) });
  const ref = h.ready('a', { company: 'Acme Robotics' });
  no(h.start('a'), 'needs_yes');
  h.ok(ref, '--told', '--other-company');
  assert.equal(h.start('a').ok, true);
  h.ready('b', { company: 'Acme Robotics', title: 'Frontend Engineer' });
  assert.equal(h.start('b', 't2').ok, true);
  h.ready('c', { company: 'Acme Labs' });
  no(h.start('c', 't3'), 'needs_yes');
});

test('filled forms and sends that the person reports count toward Most', () => {
  const h = home({ document: doc({ send: 'you press submit', most: '2 a day' }) });
  for (const k of ['a', 'b', 'c']) h.ready(k);
  const fill = (k) => { const s = h.begin(k, `tab-${k}`); no(h.check(k, s), 'filled'); };
  fill('a');
  fill('b');
  no(h.start('c', 'tc'), 'most');
  assert.equal(h.must('next').room, 0);
  h.must('result', 'a', 'sent', '--person', 'I sent that one');
  no(h.start('c', 'tc'), 'most');
  const own = home({ document: doc({ send: 'you press submit', most: '1 a day' }) });
  own.ready('a'); own.ready('b');
  own.must('result', 'a', 'sent', '--person', 'I applied myself');
  no(own.start('b'), 'most');
});

test('a company where they press submit themselves: filled, and sent only after a yes that was told that', () => {
  const h = home({ document: doc({ ask: 'Globex (only fill)' }) });
  h.ready('a', { company: 'Globex' });
  const s = h.begin('a');
  assert.equal(s.fillOnly, true);
  no(h.check('a', s), 'filled');
  const ref = h.ready('b', { company: 'Globex', title: 'Frontend Engineer' });
  h.printed('b');
  no(h.must('ok', ref, '--words', 'send it').jobs[0], 'tell_first');
  h.ok(ref, '--told');
  const two = h.begin('b', 't2');
  assert.equal(two.fillOnly, undefined);
  assert.equal(h.check('b', two).ok, true);
});

test('J list does not call a job alone that is only on a site the skill never opens', () => {
  const h = home();
  h.add('a', { url: 'https://www.linkedin.com/jobs/view/456' });
  assert.deepEqual(h.must('list').jobs[0].alone, ['only on a site I never open']);
});

test('J searches does not count a closed or sent job as waiting to be read', () => {
  const h = home();
  h.add('a', { fit: undefined, mark: undefined, line: undefined });
  h.add('b', { fit: undefined, mark: undefined, line: undefined });
  h.must('form', 'a', '--stop', 'closed', '--words', 'no longer open');
  assert.equal(h.must('searches').waiting.jobs, h.must('status').unread);
});

test('J status says what is taken in the period of Most', () => {
  const h = home({ document: doc({ most: '3 a week' }) });
  h.ready('a'); h.send('a');
  assert.equal(h.must('status').sent.taken, 1);
});

test('"it did not go out" is taken with the key of the job', () => {
  const h = home(); h.ready('a');
  const s = h.begin('a');
  h.check('a', s);
  assert.equal(h.result(s.step, 'unknown').ok, true);
  h.must('result', 'a', 'not_sent', '--person', 'It did not go out');
});

test('a site that is written as a link or a path still holds under Never', () => {
  for (const line of ['Alphabet (https://www.google.com)', 'Alphabet (google.com/careers)', 'Alphabet (https://google.com/)']) {
    const h = home({ document: doc({ never: line }) });
    h.ready('a', { company: 'Google', website: 'https://www.google.com' });
    no(h.start('a'), 'never');
  }
});

test('a hiring system under Never, with its site, does not stop every employer on it', () => {
  const h = home({ document: doc({ never: 'Lever (lever.co)' }) });
  h.ready('a', { company: 'Northwind', url: 'https://jobs.lever.co/northwind/11111111-2222-4333-8444-000000000001' });
  assert.equal(h.start('a').ok, true);
  h.ready('b', { company: 'Northwind Trade', title: 'Data Engineer', website: 'https://lever.co' });
  no(h.start('b', 't2'), 'never');
});

test('"not that one" on a filled form ends it and removes its file', () => {
  const h = home({ document: doc({ send: 'you press submit' }) });
  h.ready('a');
  const s = h.begin('a');
  no(h.check('a', s), 'filled');
  h.must('leave', 'a', '--why', 'not that one');
  assert.deepEqual(h.must('status').filled, []);
  assert.equal(fs.existsSync(s.file), false);
});

test('a form that the person submitted keeps what it held', () => {
  const h = home({ document: doc({ send: 'you press submit' }) });
  h.ready('a');
  const s = h.begin('a');
  h.check('a', s);
  h.must('result', 'a', 'sent', '--person', 'I sent it');
  const [send] = h.must('sent', s.step).sends;
  assert.equal(send.fields.filter((f) => f.by === 'written')[0].value, WHY);
});

test('taking back a job after its form went out says so', () => {
  const h = home();
  h.ready('a');
  h.send('a');
  const [r] = h.must('ok', 'a', '--withdraw', '--words', 'stop').jobs;
  assert.deepEqual([r.withdrawn, r.outcome], [false, 'sent']);
  assert.deepEqual(h.must('leave', 'a', '--why', 'stop').already, [{ key: 'a', outcome: 'sent' }]);
});

test('a wrong "I sent it" can be taken back', () => {
  const h = home();
  h.ready('a');
  h.must('result', 'a', 'sent', '--person', 'I sent it');
  const step = h.must('sent', '--days', '1').sends[0].step;
  h.must('result', step, 'not_sent', '--person', 'that was another one');
  assert.equal(h.start('a').ok, true);
});

test('J status parses each link once, not once for each pair of jobs and sends', () => {
  const h = home({ document: doc({ most: 'no number', never: 'Umbra (umbra.com), Globex' }) });
  h.add('a');
  h.change((state) => {
    const one = state.jobs.a;
    for (let i = 0; i < 120; i++) state.jobs[`k${i}`] = { ...one, key: `k${i}`, company: `Company k${i}`, url: `https://jobs.ashbyhq.com/k${i}/11111111-2222-4333-8444-${String(i).padStart(12, '0')}`, desc: undefined };
  });
  for (let i = 0; i < 20; i++) h.must('result', `k${i}`, 'sent', '--person', 'I sent it');
  const Real = globalThis.URL;
  let parsed = 0;
  globalThis.URL = class extends Real { constructor(...a) { super(...a); parsed++; } };
  try { h.must('status'); } finally { globalThis.URL = Real; }
  assert.ok(parsed < 1500, `${parsed} links were parsed for 121 jobs and 20 sends`);
});

test('a job that was left, closed or skipped more than 90 days ago is dropped at the next hand-in', () => {
  const h = home();
  for (const k of ['a', 'b', 'c', 'd']) h.add(k);
  const old = new Date(Date.now() - 91 * 86400000).toISOString();
  h.change((s) => {
    s.jobs.a.left = { why: 'no', at: old };
    s.jobs.b.stop = { kind: 'closed', words: '', at: old };
    Object.assign(s.jobs.c, { left: { why: 'no', at: new Date().toISOString() } });
    Object.assign(s.jobs.d, { addedAt: old, firstSeen: old, lastSeen: old });
  });
  h.add('e');
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].filter((k) => h.j('show', k).ok), ['c', 'd', 'e']);
});

test('a written answer waits for their yes unless the block says to show nothing first', () => {
  const sent = (extra) => { const h = home({ document: doc({ extra }) }); h.ready('a'); return h.start('a'); };
  no(sent(null), 'needs_yes');
  assert.equal(sent('Show first: nothing').ok, true);
});

test('after a new wish the writer sees the answers that stand, so only what was asked for changes', () => {
  const h = home();
  h.ready('a');
  h.write(doc({ text: `${FREE}\nWrite the answer about why us again, less formal.` }));
  const [j] = h.must('show', 'a', '--to-write').jobs;
  assert.equal(j.answers.items.find((x) => x.by === 'written').value, WHY);
  assert.equal(j.answers.items.length, j.form.fields.length);
});

test('current pay is asked for each company, and an answer for one is not used for the next', () => {
  const h = home({ document: doc({ text: `${FREE}\nMy current salary is 90,000 CAD.\nAt Company a my current salary is 90,000 CAD.` }) });
  const fields = [...FIELDS, field('now', 'Current base salary', { kind: 'pay', number: true })];
  const answer = (key, words) => { h.add(key); h.form(key, fields); return h.answers(key, [...ANSWERS, words ? { id: 'now', kind: 'other_pay', by: 'words', value: '90000', words } : { id: 'now', kind: 'other_pay', by: 'none' }]); };
  assert.match(answer('a', 'My current salary is 90,000 CAD.').bad[0].problem, /for this job alone/);
  assert.equal(answer('b', 'At Company a my current salary is 90,000 CAD.').ok, false);
  assert.equal(answer('c', null).waits.length, 1);
  assert.equal(h.answers('a', [...ANSWERS, { id: 'now', kind: 'other_pay', by: 'words', value: '90000', words: 'At Company a my current salary is 90,000 CAD.' }]).ok, true);
});
