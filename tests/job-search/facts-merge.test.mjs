import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TEST_SOURCES, formRead, mkJob, partId, readFromNow, runJobs, tmpHome, withFieldIds, writerReads, writerSays } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const { approvalLines } = await import(`${S}questions.mjs`);
const J = (...a) => runJobs(home, a);
const EEO = 'Decline every voluntary demographic question (test placeholder).';
const q = (label, extra = {}) => ({ label, required: true, type: 'input_text', ...extra });
const sel = (label, options, extra = {}) => ({ label, required: true, type: 'multi_value_single_select', options, ...extra });
const reset = (profile = {}) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'answers.json'), { force: true });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  J('profile', 'set', JSON.stringify({ eeoText: EEO, applyMode: 'attended', facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test' }, ...profile }));
};

// A job whose form the writer read and left open: its sheet is built and checked, so the missing facts are on it.
function prepared(n, company, questions, over = {}) {
  const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'prepared', company, title: 'Engineer', verifiedAt: new Date().toISOString(), form: { ...formRead(), ...Object.fromEntries(withFieldIds(questions).filter((x) => !TEST_SOURCES[x.label]).map((x) => [x.id, { from: 'ask' }])) }, ...over });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const file = path.join(home, `q${n}.json`);
  fs.writeFileSync(file, JSON.stringify([q('First Name'), q('Last Name'), q('Email'), ...questions]));
  assert.equal(J('sheet', 'build', j.key, '--questions', file).code, 0);
  J('sheet', 'check', j.key);
  return j;
}
const open = () => J('ask', 'facts').json.forms;
const jobNow = (j) => store.loadState().jobs[j.key];
const value = (j, label) => (jobNow(j).sheet.fields.find((f) => f.label === label) || {}).value;
// One writer round over every form that waits: `says` maps a question to its answer, and what it leaves out it asks for.
const round = (says) => {
  J('work');
  const prompt = writerReads(J('write-prompt', '--round').json);
  const waiting = Object.values(store.loadState().jobs).filter((j) => j.needsWriting);
  const file = path.join(home, 'round.json');
  fs.writeFileSync(file, JSON.stringify(writerSays(Object.fromEntries(waiting.map((j) => [j.key, Object.fromEntries(j.questions.map((x) => [x.id, TEST_SOURCES[x.label] ? [TEST_SOURCES[x.label]] : { from: says[x.label] ? 'said' : 'ask', answer: says[x.label] }]))])))));
  const r = J('write-result', '--round', '--result', file, ...partId(home));
  assert.equal(r.code, 0, r.stdout);
  return prompt;
};

const LONG = `Which of these have you used in production, and not in coursework? ${'Tell us about real systems only. '.repeat(12)}`.trim();
const TOOLS = ['Spark', 'Flink', 'Kafka', 'Airflow', 'Feature store (Feast, Tecton, in-house)', 'Model serving', 'None'];

test('the main session gets each open question whole under its own form: every word, every choice, and whether it takes several', () => {
  reset();
  const a = prepared(30, 'Acme Placeholder', [sel(LONG, TOOLS, { type: 'multi_value_multi_select' })]);
  const b = prepared(31, 'Beta Placeholder', [q('Current employer')]);
  const [first, second] = open();
  assert.deepEqual([first.key, first.open.map((x) => [x.question, x.options, x.several])], [a.key, [[LONG, TOOLS, true]]]);
  assert.deepEqual([second.key, second.open.map((x) => [x.question, x.fact])], [b.key, [['Current employer', 'current_company']]]);
  assert.equal(J('ask', 'facts').json.count, 2);
});

test('what the person says once reaches every form that waits, the ones already read too, and is not asked again', () => {
  reset({ places: ['Toronto', 'New York'], search: { role: 'engineer', remote: true } });
  const SOON = 'Can you start within 3 months?';
  const a = prepared(32, 'Acme Placeholder', [q('When can you start?')]);
  const b = prepared(33, 'Beta Placeholder', [sel(SOON, ['Yes', 'No'])]);
  readFromNow(store, a, b);
  assert.deepEqual(open().map((f) => f.key), [a.key, b.key]);
  assert.deepEqual(J('fact', 'set', 'start_date', 'Two weeks after an offer').json.readAgain, [a.key, b.key], 'both forms go back to the writer');
  const prompt = round({ [SOON]: 'Yes' });
  assert.match(prompt, /Two weeks after an offer/);
  assert.match(prompt, /"looks_for_work_in":\["Toronto","New York"\]/, 'where they look says where they would move');
  assert.deepEqual([value(a, 'When can you start?'), value(b, SOON), open()], ['Two weeks after an offer', 'Yes', []]);
  assert.deepEqual(approvalLines(jobNow(b)).said, [`From what you told me, "${SOON}": Yes`], 'the yes card shows what was worked out');
  // other words later: nothing worked out from the old ones is left
  assert.deepEqual(J('fact', 'set', 'start_date', 'Next year').json.readAgain, [a.key, b.key]);
  assert.equal(value(b, SOON), undefined);
});

test('an answer for one form stays on that form, in the form\'s own choices, also when the writer reads the form again', () => {
  reset();
  const WHO = 'Referred by';
  const NOW = 'Current base salary';
  const [a, b] = [34, 35].map((n) => prepared(n, `Co${n} Placeholder`, [q(WHO), q(NOW), sel(LONG, TOOLS, { type: 'multi_value_multi_select' })]));
  readFromNow(store, a, b);
  const tools = open()[0].open.find((x) => x.several).id;
  const add = (label, v) => J('answer', 'add', '--key', a.key, '--label', label, '--value', v);
  assert.deepEqual(add(tools, '["Kafka","Excel"]').json.takes, TOOLS);
  assert.equal(add(tools, '["Kafka","airflow","Feature store (Feast, Tecton, in-house)"]').code, 0);
  add(WHO, 'Jane Doe');
  add(NOW, '110000');
  const mine = ['Jane Doe', '110000', 'Kafka, Airflow, Feature store (Feast, Tecton, in-house)'];
  const values = (j) => [WHO, NOW, LONG].map((l) => value(j, l));
  assert.deepEqual([values(a), values(b)], [mine, [undefined, undefined, undefined]]);
  J('fact', 'set', 'school', 'Example University');
  round({});
  assert.deepEqual([values(a), values(b)], [mine, [undefined, undefined, undefined]]);
  assert.equal(J('answer', 'add', '--label', WHO, '--value', 'Jane Doe').code, 2, 'what holds for every form is a fact');
});

test('other words on the same control: the reader of the page says whether it still asks the same, and an answer never moves to another question', () => {
  const ASKED = 'Do you need sponsorship? Answer for this country only.';
  const check = (a, field) => {
    const file = path.join(home, 'live.json');
    fs.writeFileSync(file, JSON.stringify([q('First Name'), q('Last Name'), q('Email'), sel(field.label, ['Yes', 'No'], { id: 'card-7', ...field })]));
    return J('sheet', 'check', a.key, '--live', file);
  };
  reset();
  const a = prepared(36, 'Acme Placeholder', [sel(ASKED, ['Yes', 'No'], { id: 'card-7' })]);
  assert.equal(J('answer', 'add', '--key', a.key, '--label', 'card-7', '--value', 'No').code, 0);
  assert.deepEqual(check(a, { label: 'Do you need sponsorship?' }).json.reworded, [{ id: 'card-7', before: ASKED, now: 'Do you need sponsorship?' }]);
  assert.equal(check(a, { label: ASKED }).code, 0, 'the same question: its answer stays');
  assert.equal(value(a, ASKED), 'No');
  const again = (more) => J('sheet', 'build', a.key, '--questions', JSON.stringify([q('First Name'), q('Last Name'), q('Email'), sel('Do you need sponsorship?', ['Yes', 'No'], { id: 'card-7', ...more })]));
  assert.deepEqual([again().json.reworded.length, value(a, ASKED)], [1, 'No'], 'a form that is read again asks the same way, and nothing is lost');
  const other = check(a, { label: 'Are you over 18?', new: true });
  assert.deepEqual([other.code, other.json.readAgain, open()], [4, [a.key], []], 'another question: the writer reads it');
  round({ 'Are you over 18?': 'Yes' });
  assert.deepEqual([value(a, 'Are you over 18?'), value(a, ASKED), check(a, { label: 'Are you over 18?' }).code], ['Yes', undefined, 0]);
});

test('a field that the page gives no id is known by its question only: a field missed in the next read never moves an answer to the one after it', () => {
  reset();
  const [PAY, YEARS] = ['What do you earn now?', 'Years of experience?'];
  const a = prepared(37, 'Acme Placeholder', [q(PAY, { id: 'pos-3' }), q(YEARS, { id: 'pos-4' })]);
  assert.equal(J('answer', 'add', '--key', a.key, '--label', 'pos-3', '--value', '90000').code, 0);
  assert.equal(J('answer', 'add', '--key', a.key, '--label', 'Which team?', '--value', 'Core').code, 2, 'a question that is not on the form');
  store.updateState((s) => { Object.assign(s.jobs[a.key], { questions: [], sheet: null }); });
  const file = path.join(home, 'missed.json');
  fs.writeFileSync(file, JSON.stringify([q(YEARS, { id: 'pos-3' })]));
  assert.equal(J('sheet', 'build', a.key, '--questions', file).code, 0);
  assert.deepEqual([jobNow(a).sheet.fields, jobNow(a).sheet.unanswered.map((u) => u.label)], [[], [YEARS]]);
});

test('a live read that adds something to a field sends nothing round again: an answer stays when the page now shows the question it follows, and a question about AI that is no box keeps what the writer gave', () => {
  reset();
  const HOW = 'Did you use AI for this application?';
  const how = sel(HOW, ['No', 'For edits', 'For all of it'], { id: 'q-ai' });
  const why = q('If yes, please explain', { id: 'q-why' });
  const a = prepared(38, 'Acme Placeholder', [how, why], { form: { ...formRead(), 'q-ai': { from: 'said', answer: 'For all of it' }, 'q-why': { from: 'ask' } } });
  assert.equal(J('answer', 'add', '--key', a.key, '--label', 'q-why', '--value', 'I need a TN.').code, 0);
  const file = path.join(home, 'more.json');
  fs.writeFileSync(file, JSON.stringify([q('First Name'), q('Last Name'), q('Email'), { ...how, kind: 'ai_use' }, { ...why, parent: 'Do you need sponsorship?' }]));
  for (const again of [1, 2]) {
    const r = J('sheet', 'check', a.key, '--live', file);
    assert.deepEqual([r.code, r.json.readAgain, value(a, HOW), value(a, why.label)], [0, undefined, 'For all of it', 'I need a TN.'], `read ${again}: ${r.stdout}`);
  }
  assert.equal(J('sheet', 'build', a.key, '--questions', file).code, 0);
  assert.equal(value(a, why.label), 'I need a TN.');
});
