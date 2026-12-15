import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FIX, mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const facts = await import(`${S}facts.mjs`);
const sheet = await import(`${S}sheet.mjs`);
const parts = await import(`${S}parts.mjs`);
const J = (...a) => runJobs(home, a);
const LIVE = JSON.parse(fs.readFileSync(path.join(FIX, 'live-date-parts.json'), 'utf8'));
const file = (v) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-')), 'x.json'); fs.writeFileSync(f, JSON.stringify(v)); return f; };
const DATE = LIVE[1];
const reset = () => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'answers.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  J('profile', 'set', JSON.stringify({ facts: { email: 'ada@example.test' } }));
};
const job = (n, extra = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'prepared', company: `Acme Placeholder ${n}`, ...extra });

test('a live read with a month and a year dropdown builds one date field with its parts; a summary of a list is refused, never rewritten', () => {
  reset();
  const j = job(1);
  store.updateState((s) => { s.jobs[j.key] = j; });
  const ok = J('sheet', 'build', j.key, '--questions', file(LIVE));
  assert.equal(ok.code, 0, ok.stdout);
  const bad = [LIVE[0], { ...DATE, type: 'multi_value_single_select', parts: undefined, options: ['Month: January..December', 'Year: 2027..1908'] }];
  const b = J('sheet', 'build', j.key, '--questions', file(bad));
  assert.equal(b.code, 2);
  assert.match(b.json.error, /field "When can you start a new role\?" has an option that summarizes a list \("Month: January\.\.December"\)/);
  assert.match(b.json.error, /"parts"/);
  const c = J('sheet', 'check', j.key, '--live', file(bad));
  assert.equal(c.code, 2);
  assert.match(c.json.error, /summarizes a list/);
  assert.equal(store.loadState().jobs[j.key].sheet.unanswered.length, 1, 'the sheet is untouched by a refused read');
  const inPart = [{ ...DATE, parts: [{ name: 'Month', options: ['January..December'] }, { name: 'Year', options: ['2027'] }] }];
  assert.match(J('sheet', 'check', j.key, '--live', file(inPart)).json.error, /part "Month".*summarizes a list/);
  assert.match(J('sheet', 'check', j.key, '--live', file([{ ...DATE, parts: [{ options: [] }] }])).json.error, /parts that are not/);
  assert.deepEqual(parts.partsProblems(LIVE), [], 'real labels pass');
});

test('a start date offers likely dates that fill each part; a date with no likely answer asks for its parts by name; a form\'s own choice stays', () => {
  reset();
  const j = job(2);
  store.updateState((s) => { s.jobs[j.key] = j; });
  J('sheet', 'build', j.key, '--questions', file(LIVE));
  const asked = J('ask', 'facts').json;
  const [page] = asked.cards[0].questions;
  assert.equal(page.header, 'Start date');
  assert.deepEqual(page.options.map((o) => o.label), ['Right away', 'In 2 weeks', 'In a month']);
  const monthYear = (m, y) => JSON.stringify([{ name: 'Month', value: m }, { name: 'Year', value: y }]);
  assert.deepEqual(J('facts', 'answer', 'fact:start_date', 'In 2 weeks').json.needsMapping.length, 1, 'with no parts the job goes to its form\'s own mapping: code never reads a date');
  J('ask', 'facts');
  const done = J('facts', 'answer', 'fact:start_date', 'In 2 weeks', '--parts', monthYear(DATE.parts[0].options[0], DATE.parts[1].options[0]));
  assert.deepEqual(done.json.needsMapping, [], 'the model gave each part as one of the form\'s own options');
  const entry = loadAnswers()[0];
  assert.deepEqual(entry.parts.map((x) => x.name), ['Month', 'Year']);
  assert.ok(DATE.parts[0].options.includes(entry.parts[0].value) && DATE.parts[1].options.includes(entry.parts[1].value), JSON.stringify(entry.parts));
  const dateOnly = facts.factPages([{ id: 'q:x', label: 'Available from', factKey: null, jobs: [{ key: 'k', company: 'C', title: 't', label: 'Available from', type: 'date', options: [], required: true, parts: DATE.parts }] }]);
  assert.match(dateOnly[0].question.question, /^Available from\? C asks\. Give a month and a year\.$/);
  const choice = facts.factPages([{ id: 'fact:start_date', label: 'When can you start?', factKey: 'start_date', jobs: [{ key: 'k', company: 'C', title: 't', label: 'When can you start?', type: 'multi_value_single_select', options: ['Immediately', 'In 2 weeks'], required: true }] }]);
  assert.deepEqual(choice[0].question.options.map((o) => o.label), ['Immediately', 'In 2 weeks', 'Skip C'], 'the form\'s own options, word for word, then the skip');
});

test('the answer is checked part by part against the form\'s own options: code never reads a date out of the words', () => {
  const c = (p, g) => parts.checkParts(p, g);
  const MY = DATE.parts;
  assert.deepEqual(c(MY, [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }]), [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }]);
  assert.deepEqual(c(MY, [{ name: 'year', value: '2027' }, { name: 'MONTH', value: 'march' }]).map((x) => x.value), ['March', '2027'], 'any order, the form\'s own spelling comes back');
  assert.equal(c(MY, [{ name: 'Month', value: 'March' }, { name: 'Year', value: '1999' }]), null, 'a year the form does not offer');
  assert.equal(c(MY, [{ name: 'Month', value: 'March' }]), null, 'a part with no value');
  assert.equal(c(MY, [{ name: 'Month', value: 'Mar' }, { name: 'Year', value: '2027' }]), null, 'not one of the options: never guessed');
  assert.equal(c(MY, null), null);
  assert.equal(c(MY, 'March 2027'), null, 'words are not parts');
  const DMY = [{ name: 'Day', options: ['1', '2', '15', '31'] }, { name: 'Month', options: ['01', '02', '03'] }, { name: 'Year', options: ['2027'] }];
  assert.deepEqual(c(DMY, [{ name: 'Day', value: '15' }, { name: 'Month', value: '03' }, { name: 'Year', value: '2027' }]).map((x) => x.value), ['15', '03', '2027']);
  assert.equal(c(DMY, [{ name: 'Day', value: '16' }, { name: 'Month', value: '03' }, { name: 'Year', value: '2027' }]), null, 'a day the form does not offer');
  assert.equal(parts.partsPhrase(DMY), 'a day, a month and a year');
  assert.equal(parts.partsPhrase([{ name: 'Year' }]), 'a year');
  assert.equal(parts.matchParts, undefined, 'the date parser is gone');
});

test('J facts answer records each part as the form spells it, the sheet field carries the parts, and an unmatched answer goes to needsMapping', () => {
  reset();
  const j = job(3);
  store.updateState((s) => { s.jobs[j.key] = j; });
  J('sheet', 'build', j.key, '--questions', file(LIVE));
  J('ask', 'facts');
  const id = Object.keys(store.loadState().factPlan)[0];
  assert.equal(id, 'fact:start_date');
  const bad = J('facts', 'answer', id, 'sometime next year');
  assert.deepEqual(bad.json.needsMapping, [j.key]);
  assert.equal(loadAnswers().length, 0, 'nothing is guessed');
  J('ask', 'facts');
  assert.equal(J('facts', 'answer', id, 'March 2027', '--parts', 'not json').code, 2);
  const ok = J('facts', 'answer', id, 'March 2027', '--parts', JSON.stringify([{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }]));
  assert.deepEqual(ok.json.needsMapping, []);
  const entry = loadAnswers()[0];
  assert.deepEqual(entry.parts, [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }]);
  const f = store.loadState().jobs[j.key].sheet.fields.find((x) => x.label === 'When can you start a new role?');
  assert.deepEqual(f.parts, entry.parts);
  assert.equal(f.value, 'March 2027');
  assert.equal(store.loadState().jobs[j.key].sheet.unanswered.length, 0);
});

function loadAnswers() {
  const f = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'answers.json');
  try { return JSON.parse(fs.readFileSync(f, 'utf8')).entries; } catch { return []; }
}

test('the read-back compares each part: a part that differs names the control, and a whole-field read still compares', () => {
  const pv = [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }];
  const sh = { fields: [{ label: 'When can you start a new role?', value: 'March 2027', tag: 'fact', parts: pv }], unanswered: [] };
  const label = 'When can you start a new role?';
  assert.equal(sheet.checkReadBack(sh, [{ label, parts: [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }] }]).ok, true);
  const wrong = sheet.checkReadBack(sh, [{ label, parts: [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2026' }] }]);
  assert.equal(wrong.ok, false);
  assert.deepEqual(wrong.problems, [`read-back differs: ${label} (Year)`]);
  assert.equal(sheet.checkReadBack(sh, [{ label, parts: [{ name: 'Month', value: 'March' }] }]).ok, false, 'a missing part');
  assert.equal(sheet.checkReadBack(sh, [{ label, value: 'March 2027' }]).ok, true);
  assert.equal(sheet.checkReadBack(sh, [{ label, value: 'March 2026' }]).ok, false);
});

test('a required date field read live with parts is asked as a date, carrying its parts to the question', () => {
  reset();
  const j = job(4);
  store.updateState((s) => { s.jobs[j.key] = j; });
  J('sheet', 'build', j.key, '--questions', file([LIVE[0]]));
  const r = J('sheet', 'check', j.key, '--live', file(LIVE));
  assert.equal(r.code, 4, r.stdout);
  const u = store.loadState().jobs[j.key].sheet.unanswered.find((x) => /start a new role/.test(x.label));
  assert.equal(u.type, 'date');
  assert.deepEqual(u.parts.map((p) => p.name), ['Month', 'Year']);
  const [page] = facts.factPages(facts.collectFacts(store.loadState()));
  assert.deepEqual(page.plan.jobs[0].parts.map((p) => p.name), ['Month', 'Year'], 'the answer is matched part by part');
});
