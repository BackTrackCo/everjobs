import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home, PERSON, doc, field, words, FIELDS, ANSWERS, FREE, RESUME, seen, WHY, tmp, within } from './helpers/env.mjs';
import { makeAnswers, makeForm } from '../../skills/everjobs-start/scripts/lib/form.mjs';

const refused = (h, r, label = '') => {
  assert.equal(r.ok, false, `${label} ${JSON.stringify(r)}`);
  assert.ok(!h.show('a').answers, `${label} answers were saved`);
};
const formed = (fields, opts) => { const h = home(opts); h.add('a'); h.form('a', fields); return h; };
const Q = field('q', 'Tell us about yourself', { type: 'textarea' });

test('G30 quoted words that are nowhere are refused, and pay or terms never rest on the resume', () => {
  const h = formed([Q]);
  refused(h, h.answers('a', [words('q', 'I have led a team of platform engineers')]));
  for (const kind of ['pay', 'legal']) {
    const g = formed([{ ...Q, kind, text: 'The full text.', number: false }]);
    refused(g, g.answers('a', [{ ...words('q', 'Built billing services in Go.'), kind }]), kind);
  }
});

test('G31 quoted words of the document or the resume are stored', () => {
  for (const quote of ['I want to work on developer tools.', 'Built billing services in Go.']) {
    const h = formed([Q]);
    const r = h.answers('a', [{ id: 'q', kind: 'fact', by: 'words', value: quote, words: quote }]);
    assert.equal(r.ok, true, JSON.stringify(r));
    const item = h.show('a').answers.items.find((i) => i.id === 'q');
    assert.equal(item.words, quote);
    assert.equal(item.value, quote);
  }
});

const written = (kind) => [{ id: 'q', kind, by: 'written', value: 'I like small teams.', gap: '' }];
test('G32 and G33 written text on a guarded field, also when the writer calls it open', () => {
  for (const kind of ['legal', 'ai_use', 'demographic', 'pay', 'work_right']) {
    const h = formed([{ ...Q, kind, text: 'The full text.', number: false }]);
    refused(h, h.answers('a', written(kind)), kind);
    refused(h, h.answers('a', written('open')), `${kind}, writer says open`);
  }
});

test('G34 a required field with no answer makes the job wait', () => {
  const h = formed([field('q', 'What is your notice period?')]);
  const r = h.answers('a', [{ id: 'q', kind: 'fact', by: 'none', ask: 'What is your notice period?' }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const s = h.start('a');
  assert.equal(s.ok, false, JSON.stringify(s));
  assert.equal(s.why, 'question', JSON.stringify(s));
  const q = h.must('status').questions.find((x) => x.ask === 'What is your notice period?');
  assert.ok(q, 'not on the list');
  assert.match(JSON.stringify(q.jobs), /"a"/);
});

test('G35 a sensitive field takes no value', () => {
  const CASES = [['National ID number', '123-45-6789'], ['Date of birth', '1990-01-02'], ['Bank account number (IBAN)', 'GB00TEST0000001'], ['Password', 'hunter2-invented']];
  for (const [label, value] of CASES) {
    const text = `${FREE}\nMy ${label}: ${value}`;
    for (const [by, required] of [['words', true], ['written', true], ['words', false], ['written', false]]) {
      const h = home({ document: doc({ text }) });
      h.add('a');
      const f = h.j('form', 'a', h.file(seen([field('q', label, { required })])), '--url', h.url.a);
      const r = h.answers('a', [{ id: 'q', kind: by === 'written' ? 'open' : 'fact', by, value, words: value, gap: '' }]);
      refused(h, r, `${label}/${by}/required ${required}/form ${f.why ?? 'ok'}`);
      assert.equal(h.start('a').ok, false, label);
    }
  }
});

const wishDoc = (...w) => doc({ text: [FREE, ...w].join('\n') });
const A = 'Only remote.', B = 'Review Series A companies first.';
const edit = (h, ...w) => { h.write(wishDoc(...w)); h.must('status'); };

test('G58 two wishes: old answers are refused in either order', () => {
  for (const [first, second] of [[A, B], [B, A]]) {
    const h = home(); h.ready('a');
    edit(h, first); edit(h, first, second);
    const r = h.start('a');
    assert.equal(r.why, 'words_changed', JSON.stringify(r));
    assert.equal(r.step, undefined);
    assert.match(JSON.stringify(h.must('next').jobs), /"key":"a"[^}]*"need":"answers"/);
    assert.equal(h.answers('a').ok, true);
    assert.ok(h.begin('a').step);
  }
});

test('G59 "same --all" after the last edit does not revive older answers', () => {
  const h = home(); h.ready('a');
  edit(h, B); edit(h, B, A);
  h.j('same', '--all', '--wishes', h.wishes('a'));
  const r = h.start('a');
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.why, 'words_changed', JSON.stringify(r));
});

test('G60 a wish on a half-filled form ends the step', () => {
  const h = home(); h.ready('a');
  const s = h.begin('a');
  edit(h, 'Only remote from now on.');
  const c = h.check('a', s);
  assert.equal(c.ok, false, JSON.stringify(c));
  assert.equal(c.why, 'words_changed', JSON.stringify(c));
  assert.equal(c.over, true, JSON.stringify(c));
  assert.deepEqual(h.records(), []);
  assert.deepEqual(h.sends(), []);
  assert.ok(!h.show('a').step);
  assert.equal(h.start('a').why, 'words_changed');
});

test('the report of a session that ran while they were away changes no answer, and a line that they type under it does', () => {
  const h = home({ document: wishDoc() }); h.ready('a');
  const was = h.wishes('a');
  const report = '\n## Since you were here\n\n> Claude: tell me this first.\n>\n> **Claude:** one more.\n- >Claude: 28 December, 7:00: 40 new jobs, 3 fit.';
  for (const text of [report, report.replaceAll('\n', '\r\n')]) { edit(h, text); assert.equal(h.wishes('a'), was); }
  for (const theirs of ['Stop applying to Company a.', '> No crypto', 'Claude: no crypto']) { edit(h, `${report}\n${theirs}`); assert.equal(h.start('a').why, 'words_changed', theirs); }
  edit(h, report);
  assert.ok(h.begin('a').step);
});
test('G61 a wish taken back word for word', () => {
  const h = home({ document: wishDoc() }); h.ready('a');
  edit(h, A); edit(h);
  assert.ok(h.begin('a').step);
});

test('G62 the writer holds one job for a "send it"', () => {
  const h = home();
  const quote = 'I want to work on developer tools.';
  const ref = h.ready('a', { flags: ['--show-first', quote] });
  const r = h.start('a');
  assert.equal(r.why, 'needs_yes', JSON.stringify(r));
  assert.ok(JSON.stringify(r.reasons).includes(quote), JSON.stringify(r));
  h.ok(ref);
  assert.ok(h.begin('a').step);
});

test('G63 a yes counts only for answers that J show printed before it: none unprinted, printed in the same go, or changed since', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const all = ['a', 'b'].map((k) => h.ready(k));
  const say = (...refs) => h.must('ok', ...refs, '--words', 'send them all').jobs.map((j) => j.why ?? j.ok);
  assert.deepEqual(say(...all), ['not_shown', 'not_shown']);
  h.must('show', 'a');
  assert.deepEqual(say(all[0]), ['not_shown'], 'nobody read it in no time');
  for (const [age, yes] of [[2000, 'not_shown'], [6000, true], [-3600000, true]]) { // the last: the clock was set back
    h.change((s) => { s.jobs.a.shown.at = new Date(Date.now() - age).toISOString(); });
    assert.deepEqual(say(all[0]), [yes], `${age} ms`);
  }
  h.printed('a');
  h.must('show', 'a'); // a second look does not start the time again
  assert.deepEqual(say(...all), [true, 'not_shown']);
  h.printed('b');
  const changed = h.answers('b', ANSWERS.map((x) => (x.id === 'why' ? { ...x, value: `${WHY} And tools.` } : x)));
  assert.deepEqual(say(changed.ref), ['not_shown']);
  assert.equal(h.start('b').why, 'needs_yes');
});

test('G63 the look of the writer counts for no yes', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const ref = h.ready('a');
  assert.ok(h.must('show', 'a', '--to-write').jobs[0].answers);
  assert.equal(h.must('ok', ref, '--words', 'send it').jobs[0].why, 'not_shown');
});

test('G63 one print stays within what a session gets whole, and only the jobs in it can get a yes', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const keys = ['a', 'b', 'c', 'd', 'e', 'f'];
  const refs = keys.map((k) => h.ready(k, { desc: `Go services. ${'We build tools for teams. '.repeat(240)}` }));
  const r = h.must('show', ...keys);
  const size = ({ code, ...printed }) => Buffer.byteLength(JSON.stringify(printed, null, 1));
  assert.ok(size(r) <= 28000);
  assert.deepEqual([...r.jobs.map((j) => j.key), ...r.notPrinted], keys);
  assert.ok(r.jobs.length > 1 && r.notPrinted.length > 0);
  // with the time taken away, a yes counts for exactly the jobs of the print
  h.change((s) => { for (const k of keys) if (s.jobs[k].shown) s.jobs[k].shown.at = '2026-01-01T00:00:00.000Z'; });
  const counted = h.must('ok', ...refs, '--words', 'send them').jobs.map((j) => j.ok);
  assert.deepEqual(counted, keys.map((k) => !r.notPrinted.includes(k)));
  h.ready('long', { desc: 'We build tools for teams. '.repeat(1500) });
  const one = h.must('show', 'long');
  assert.ok(size(one) <= 28000 && one.jobs[0].descCut && one.jobs[0].answers, 'one long posting is cut and the answers stay');
  h.ready('wide', { desc: '\u041c\u044b \u0434\u0435\u043b\u0430\u0435\u043c \u{1F6E0}. '.repeat(3000) });
  const wide = h.must('show', 'wide');
  assert.ok(size(wide) <= 28000 && size(wide) > 27000, `${size(wide)}: as much of the posting as there is room for`);
  const many = Array.from({ length: 60 }, (_, i) => `a-short-job-with-a-long-key-${i}-${'k'.repeat(60)}`);
  for (const k of many) h.add(k);
  const short = h.must('show', ...many);
  assert.ok(size(short) <= 28000 && short.notPrinted.length > 10, `${size(short)}: the names of the others count too`);
});

test('G63 long lists of options give way to the answers, and a print that is still too long counts for no yes', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const list = (id) => field(id, `Which one, ${id}?`, { required: false, type: 'select', options: Array.from({ length: 250 }, (_, i) => `Option number ${i} of ${id}`) });
  const lists = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'].map(list);
  const ref = h.ready('a', { fields: [...FIELDS, ...lists] });
  const r = h.must('show', 'a');
  assert.ok(Buffer.byteLength(JSON.stringify(r, null, 1)) <= 28100 && r.jobs[0].answers && r.jobs[0].form.fields.at(-1).optionsCut === 250);
  const soon = () => h.must('ok', ref, '--words', 'send it').jobs[0];
  assert.equal(soon().why, 'not_shown'); // printed this moment
  h.change((s) => { s.jobs.a.shown.at = '2026-01-01T00:00:00.000Z'; });
  assert.equal(soon().ok, true, 'the print did count: only its time held');
  h.ready('b', { fields: [...FIELDS, field('more', 'More', { type: 'textarea' })], answers: [...ANSWERS, { id: 'more', kind: 'open', by: 'written', value: 'We made tools for teams. '.repeat(1300), gap: '' }] });
  h.change((s) => { delete s.jobs.b.text; }); // no stored posting to cut either
  const b = h.must('show', 'b').jobs[0];
  assert.equal(h.must('ok', b.ref, '--words', 'send it').jobs[0].why, 'not_shown');
  h.change((s) => { assert.equal(s.jobs.b.shown, undefined, 'the print that was too long was not counted'); });
});

test('G63 no approve-all and no yes without the answers hash', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  for (const k of ['a', 'b', 'c']) h.ready(k);
  h.j('ok', '--all', '--words', 'send them');
  h.j('ok', 'b', 'c', '--words', 'send them');
  for (const k of ['b', 'c']) {
    assert.ok(!h.show(k).sendIt, `${k} has a yes`);
    const r = h.start(k);
    assert.equal(r.why, 'needs_yes', JSON.stringify(r));
  }
});

const choice = field('terms', 'Do you accept that we may contact your references?', { type: 'multi_value_single_select', options: ['Yes', 'No'], kind: 'legal' });
const box = field('news', 'I agree to the marketing terms', { type: 'checkbox', required: false, kind: 'legal' });
const BOXES = [
  ['G64 a declined legal field shows "Yes"', choice, { id: 'terms', kind: 'legal', by: 'decline', value: 'No', words: 'I like small teams' }, 'Yes'],
  ['G65 an optional legal box is ticked', box, { id: 'news', kind: 'legal', by: 'none' }, true],
];
for (const [name, extra, answer, onPage] of BOXES) {
  test(name, () => {
    const fields = [...FIELDS, extra];
    const h = home(); h.ready('a', { fields, answers: [...ANSWERS, answer] });
    const s = h.begin('a');
    const c = h.check('a', s, { fields, over: { [extra.id]: onPage } });
    assert.equal(c.ok, false, JSON.stringify(c));
    assert.equal(c.why, 'form', JSON.stringify(c));
    assert.ok(JSON.stringify(c.problems).includes(extra.label), JSON.stringify(c));
    assert.deepEqual(h.records(), []);
  });
}

test('G68 written text with an unknown number, a placeholder or too long', () => {
  const CASES = { number: ['I have 12 years with Go.', {}], placeholder: ['I want to join [Company] soon.', {}], length: ['I like small teams and developer tools.', { maxLength: 10 }] };
  for (const [label, [value, more]] of Object.entries(CASES)) {
    const h = formed([{ ...Q, ...more }]);
    refused(h, h.answers('a', [{ id: 'q', kind: 'open', by: 'written', value, gap: '' }]), label);
  }
});

test('G69 the place goes with the answers, the send record and the yes', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const place = 'Toronto; New York';
  const toronto = (key) => h.ready(key, { place, flags: ['--place', 'Toronto'] });
  h.ok(toronto('a'));
  assert.equal(h.show('a').answers.place, 'Toronto');
  h.send('a');
  assert.equal(h.must('sent', 'a').sends[0].place, 'Toronto');
  const first = toronto('b');
  h.ok(first);
  const again = h.answers('b', ANSWERS, '--place', 'New York');
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(h.show('b').answers.place, 'New York');
  const r = h.start('b');
  assert.equal(r.why, 'needs_yes', JSON.stringify(r));
});

test('a second resume goes only to the job that names it, with its own words, and a change of it stops the send', () => {
  const h = home();
  h.ready('a'); h.ready('b');
  const pdf = h.file('second file', 'pdf');
  const plain = `${RESUME.replace('Backend engineer. Built billing services in Go.', 'Support lead. Ran a help desk of nine.')}`;
  const second = h.must('resume', pdf, '--text', h.file(plain, 'txt'), '--for', 'support jobs').resume;
  assert.deepEqual(h.must('show', 'b').resumes.map((r) => [r.name, r.for]), [[second, 'support jobs']]);
  assert.match(h.must('show', 'b').resumeFile, /\.pdf$/); // the main file by name, not its text
  const { wishes } = h.must('show', 'b');
  const list = h.show('b').form.fields.map((f) => ANSWERS.find((x) => x.id === f.id));
  const quoted = (words) => h.file(list.map((x) => (x.id === 'why' ? { id: 'why', kind: 'open', by: 'words', value: words, words } : x)));
  const give = (words, ...more) => h.j('answers', 'b', quoted(words), '--wishes', wishes, ...more);
  assert.equal(give('Ran a help desk of nine').why, 'refused'); // the main resume does not say it
  assert.equal(give('Built billing services in Go', '--resume', second).why, 'refused');
  assert.equal(give('Ran a help desk of nine', '--resume', 'other.pdf').why, 'no_such_resume');
  assert.equal(give('Ran a help desk of nine', '--resume', second).ok, true);
  h.must('same', '--all', '--wishes', wishes);
  const sent = (key) => { const r = h.j('start', key, '--tab', key); assert.equal(r.ok, true, JSON.stringify(r)); return fs.readFileSync(r.file, 'utf8'); };
  assert.equal(sent('b'), 'second file');
  assert.notEqual(sent('a'), 'second file');
  h.ready('c', { company: 'Third' });
  const c = h.must('show', 'c');
  assert.equal(h.j('answers', 'c', h.file(ANSWERS), '--wishes', c.wishes, '--resume', second).ok, true);
  h.must('resume', h.file('third file', 'pdf'), '--text', h.file(plain, 'txt'), '--for', 'support jobs');
  h.must('same', '--all', '--wishes', wishes);
  assert.equal(h.j('start', 'c', '--tab', 'c').why, 'resume_changed');
  const main = h.file('main file', 'pdf');
  h.must('resume', main, '--text', h.file(plain, 'txt'));
  assert.equal(h.j('resume', main, '--text', h.file(plain, 'txt'), '--for', 'x').why, 'same_name');
});

test('a text that we wrote from the old resume goes back to the writer after a new resume, also on a form that takes no file', () => {
  const h = home();
  h.ready('a', { fields: FIELDS.filter((f) => f.id !== 'resume'), answers: ANSWERS.filter((x) => x.id !== 'resume') });
  const letter = field('letter', 'Cover letter', { type: 'input_file' });
  h.ready('b', { fields: [FIELDS[0], letter], answers: [ANSWERS[0], { id: 'letter', kind: 'file', by: 'letter', value: 'Dear team, I build Go services.', name: PERSON.name }] });
  h.must('resume', h.file('new file', 'pdf'), '--text', h.file(RESUME.replace('Built billing services in Go.', 'Ran a help desk of nine.'), 'txt'));
  for (const key of ['a', 'b']) assert.equal(h.start(key).why, 'resume_changed', key);
  assert.equal(h.must('next').jobs.find((x) => x.key === 'a').need, 'answers');
  assert.equal(h.answers('a', ANSWERS.filter((x) => x.id !== 'resume')).ok, true);
  assert.equal(h.start('a').ok, true);
});

test('no resume replaces another in silence, and the file that goes up is named', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const named = (dir, name, body) => { const f = path.join(path.dirname(h.file('x', 'txt')), dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); return f; };
  const give = (file, kind) => h.j('resume', file, '--text', h.file(RESUME, 'txt'), '--for', kind);
  assert.equal(give(named('1', 'mine.pdf', 'A'), 'kind A').ok, true);
  for (const name of ['mine.pdf', 'Mine.pdf']) assert.equal(give(named('2', name, 'B'), 'kind B').why, 'same_name');
  assert.equal(give(named('3', 'mine.pdf', 'A2'), 'kind A').ok, true, 'the same kind again replaces it');
  assert.equal(give(named('4', 'other.pdf', 'B'), 'kind B').ok, true);
  h.ready('a');
  const main = h.must('status').resume.name;
  assert.deepEqual([h.must('status').ready[0].upload, h.show('a').upload], [main, main]);
  const r = h.answers('a', ANSWERS, '--resume', 'other.pdf');
  assert.deepEqual([r.upload, h.must('status').ready[0].upload, h.show('a').upload], ['other.pdf', 'other.pdf', 'other.pdf']);
});

test('a resume that is only text goes up by the words of the person and not without them', () => {
  const h = home();
  h.must('resume', h.file(RESUME, 'txt'), '--text', h.file(RESUME, 'txt'));
  h.ready('b', { company: 'Else', answers: ANSWERS.map((x) => (x.by === 'resume' ? { id: x.id, kind: 'file', by: 'none' } : x)) });
  const refused = h.answers('b', ANSWERS);
  assert.match(JSON.stringify(refused), /only a text file/);
  h.write(`${doc()}\nThe text file is fine for employers.\n`);
  const words = ANSWERS.map((x) => (x.by === 'resume' ? { ...x, words: 'The text file is fine for employers.' } : x));
  assert.equal(h.answers('b', words).ok, true, JSON.stringify(h.answers('b', words)));
  assert.equal(h.start('b').ok, true);
});

test('what a form and its answers refuse', async (t) => {
  const own = { TENJIN_SKILLS_DIR: tmp('everjobs-refuse-'), CLAUDE_PROJECT_DIR: process.cwd() };
  const job = { url: 'https://jobs.example.org/1', company: 'Acme', title: 'Engineer', hash: 'p' };
  const text = { document: 'Robin Vale. No. Show me this one.', resume: 'Robin Vale', wishes: 'w' };
  const PAGE = 'https://jobs.example.org/1/apply';
  const choice = { type: 'multi_value_single_select', options: ['Yes', 'No'] };
  const legal = (more) => field('q', 'Do you agree?', { kind: 'legal', text: 'The terms.', ...more });
  // a form that is refused whole
  const forms = [
    ['no fields', [], PAGE, 'no_fields'],
    ['no page', [field('q', 'Name')], 'http://jobs.example.org/1/apply', 'no_page'],
    ['unknown kind of a field', [field('q', 'Name', { kind: 'nonsense' })], PAGE, 'unknown_kind'],
    ['required not said', [field('q', 'Name', { required: undefined })], PAGE, 'required_not_said'],
    ['no question', [field('q', '*')], PAGE, 'no_question'],
  ];
  for (const [name, fields, url, why] of forms) {
    await t.test(name, () => assert.throws(() => makeForm(job, url, fields), (e) => e.out?.why === why));
  }
  const answers = (f, given, more) => within(own, () => makeAnswers({ ...job, form: makeForm(job, PAGE, [f]) }, given, text, null, more));
  // one answer that is not taken
  const bad = [
    ['unknown kind of an answer', field('q', 'Name'), { kind: 'nonsense', by: 'words', value: 'Robin Vale', words: 'Robin Vale' }, /^kind is one of/],
    ['empty letter', field('q', 'Cover letter', { type: 'input_file' }), { by: 'letter', value: ' ', name: 'Robin Vale' }, /^the value is empty/],
    ['empty value', field('q', 'Name'), { by: 'words', value: '', words: 'Robin Vale' }, /^the value is empty/],
    ['own text for a choice', field('q', 'Why us?', choice), { kind: 'open', by: 'written', value: 'Yes' }, /^a choice is not an open question/],
    ['decline on an optional box', legal({ ...choice, required: false }), { by: 'decline', value: 'No', words: 'No' }, /^an optional box stays empty/],
    ['decline with no option of the form', legal(), { by: 'decline', value: 'No', words: 'No' }, /^decline takes the form's own option/],
  ];
  for (const [name, f, given, problem] of bad) {
    await t.test(name, () => assert.match(answers(f, [{ id: 'q', ...given }]).bad[0]?.problem ?? 'taken', problem));
  }
  // answers that are refused whole
  const whole = [
    ['answers that are no list', field('q', 'Name'), {}, {}, 'no_answers'],
    ['hold words that are not in the document', field('q', 'Name'), [], { showFirst: 'never said' }, 'words_not_there'],
    ['an answer for no field', field('q', 'Name'), [{ id: 'other', by: 'none' }], {}, 'unknown_field'],
    ['the resume with no resume on file', field('q', 'Resume', { type: 'input_file' }), [{ id: 'q', by: 'resume' }], {}, 'no_resume'],
  ];
  for (const [name, f, given, more, why] of whole) {
    await t.test(name, () => assert.throws(() => answers(f, given, more), (e) => e.out?.why === why));
  }
});

test('the object that the page script returns is taken as the field list, at the read and at the check', () => {
  const read = (fields) => ({ fields: fields.map((f, i) => ({ n: `${i + 1}/${fields.length}`, ...f })), frames: [] });
  const h = home();
  h.add('a');
  h.must('form', 'a', h.file(seen(read(FIELDS))), '--url', h.url.a);
  assert.equal(h.answers('a').ok, true);
  const step = h.begin('a');
  const r = h.j('check', step.step, h.file(seen(read(h.filled(step)))), '--tab', step.tab, '--url', h.url.a);
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('a form read again keeps the options of a list that was not opened again, so a yes still holds', () => {
  const agree = (more) => field('privacy', 'I agree to the Privacy Policy', { type: 'multi_value_single_select', ...more });
  for (const mark of [{ drawn: true, shows: 'Select...' }, { many: 120 }]) {
    const h = formed([agree({ options: ['I agree'] })]);
    const first = h.show('a').form.hash;
    h.form('a', [agree(mark)]);
    const { form } = h.show('a');
    assert.deepEqual([form.fields[0].options, form.hash], [['I agree'], first], JSON.stringify(mark));
    h.form('a', [agree()]); // with no mark, a list with no options is taken as read
    assert.deepEqual(h.show('a').form.fields[0].options, []);
  }
});
