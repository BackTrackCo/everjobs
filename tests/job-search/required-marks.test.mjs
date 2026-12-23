import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
import { checkReadBack } from '../../skills/everjobs-start/scripts/lib/sheet.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const J = (...a) => runJobs(home, a);
const pf = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
const file = (v) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'marks-')), 'q.json'); fs.writeFileSync(f, JSON.stringify(v)); return f; };
const VISA = 'Will you now or in the future require sponsorship?';
const TERMS = 'I agree to the arbitration agreement';
const F = (label, extra = {}) => ({ label, type: 'input_text', options: [], maxLength: null, ...extra });
const job = (profile = {}) => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  fs.mkdirSync(path.dirname(pf()), { recursive: true });
  fs.writeFileSync(pf(), JSON.stringify({ facts: { first_name: 'Ada', email: 'ada@example.test' }, ...profile }));
  const j = mkJob({ key: 'https://jobs.ashbyhq.com/acme/1', ats: 'ashby', status: 'prepared', company: 'Acme' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  return j;
};
const saved = (j) => store.loadState().jobs[j.key];
const open = (j) => saved(j).sheet.unanswered.map((u) => u.label);

test('a field read with no mark, or null, counts as required, so a blank one is asked and never silently left out', () => {
  for (const mark of [{}, { required: null }]) {
    const j = job();
    assert.equal(J('sheet', 'build', j.key, '--questions', file([F('First name', mark), F(VISA, mark)])).code, 0);
    assert.deepEqual(open(j), [VISA]);
  }
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([F('First name', { required: true })]));
  const r = J('sheet', 'check', j.key, '--live', file([F('First name'), F(VISA)]));
  assert.equal(r.json.held, 'needs_facts', r.stdout);
  assert.deepEqual(open(j), [VISA]);
});

test('a saved sheet with every field not required is corrected by the next live read: the job holds and asks', () => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([F('First name', { required: false }), F('Email', { required: false }), F(VISA, { required: false })]));
  assert.deepEqual(open(j), []);
  assert.equal(J('sheet', 'check', j.key).json.ok, true, 'the saved sheet alone passes');
  const r = J('sheet', 'check', j.key, '--live', file([F('First name', { required: true }), F('Email', { required: true }), F(VISA, { required: true })]));
  assert.equal(r.json.held, 'needs_facts', r.stdout);
  assert.ok(r.json.ask, r.stdout);
  assert.deepEqual(open(j), [VISA]);
  assert.deepEqual(saved(j).parked.reasons, ['needs_facts']);
});

test('the terms setting never ticks a box whose mark nobody saw: it is asked', () => {
  const auto = { applyMode: 'auto_no_new', autoAllow: ['terms'] };
  const box = F(TERMS, { type: 'checkbox' });
  let j = job(auto);
  J('sheet', 'build', j.key, '--questions', file([box]));
  assert.deepEqual(open(j), [TERMS]);
  assert.equal(saved(j).sheet.fields.length, 0);
  j = job(auto);
  J('sheet', 'build', j.key, '--questions', file([F('First name', { required: true })]));
  J('sheet', 'check', j.key, '--live', file([F('First name', { required: true }), { ...box, kind: 'legal' }]));
  assert.deepEqual(open(j), [TERMS]);
});

test('the pay target goes only where a mark was seen: with none, the pay is asked for this job', () => {
  const profile = { facts: { first_name: 'Ada', salary_expectation: '150000 USD' } };
  const PAY = 'Expected salary';
  const j = job(profile);
  store.updateState((s) => { s.jobs[j.key].fieldMap = { [store.normLabel(PAY)]: { source: 'salary_expectation' } }; });
  J('sheet', 'build', j.key, '--questions', file([F(PAY)]));
  assert.deepEqual(open(j), [PAY]);
  assert.equal(saved(j).sheet.fields.length, 0);
  J('sheet', 'build', j.key, '--questions', file([F(PAY, { required: true })]));
  assert.deepEqual(saved(j).sheet.fields.map((f) => f.value), ['150000 USD']);
});

test('an AI use box with no seen mark and a "never" still holds the job, and no text says the form requires it', () => {
  const AI = 'I confirm I did not use AI';
  const j = job();
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never tick it').code, 0);
  J('sheet', 'build', j.key, '--questions', file([F(AI, { type: 'checkbox', kind: 'ai_use' })]));
  assert.deepEqual(saved(j).sheet.aiUseNever, [AI]);
  assert.equal(saved(j).sheet.fields.length, 0);
  assert.match(J('sheet', 'check', j.key).json.problems.join(' '), /may require/);
});

const GROUPS = ['Gender', 'Do you identify as transgender?', 'Sexual orientation', 'Which ethnicity do you identify with?', 'Veteran status', 'Disability status'];
const GROUP = (label, extra = {}) => F(label, { type: 'multi_value_multi_select', options: ['Yes', 'No'], ...extra });
const NAME = F('First name', { required: true });
const notAsked = (j) => [open(j), Boolean(saved(j).sheet.eeoMissing), saved(j).sheet.fields.map((f) => f.label)];

test('a demographic group with no seen mark and no answer stays blank: not asked, no hold, on the sheet or only on the live form', () => {
  const groups = GROUPS.map((l) => GROUP(l));
  for (const known of [[NAME, ...groups], [NAME]]) {
    const j = job();
    J('sheet', 'build', j.key, '--questions', file(known));
    const r = J('sheet', 'check', j.key, '--live', file([NAME, ...groups]));
    assert.equal(r.json.ok, true, r.stdout);
    assert.deepEqual(notAsked(j), [[], false, ['First name']]);
  }
});

test('a demographic group with no seen mark takes a standing skip, which then wins over the saved words', () => {
  const j = job({ eeoText: 'woman' });
  const groups = GROUPS.map((l) => GROUP(l));
  J('sheet', 'build', j.key, '--questions', file([NAME, ...groups]));
  for (const label of GROUPS) assert.equal(J('eeo', 'skip', j.key, label).code, 0, label);
  assert.equal(J('eeo', 'answer', j.key, GROUPS[0], 'Yes').code, 0);
  for (const known of [[NAME, ...groups], [NAME]]) {
    J('sheet', 'build', j.key, '--questions', file(known));
    const r = J('sheet', 'check', j.key, '--live', file([NAME, ...groups]));
    assert.equal(r.json.ok, true, r.stdout);
    assert.deepEqual(notAsked(j), [[], false, ['First name']]);
  }
});

test('a demographic group with a seen mark is still asked and cannot be skipped', () => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([NAME, GROUP('Gender', { required: true })]));
  assert.equal(saved(j).sheet.eeoMissing, true);
  assert.equal(J('sheet', 'check', j.key).json.ok, false);
  assert.equal(J('eeo', 'skip', j.key, 'Gender').code, 4);
});

test('a group with no seen mark that is not demographic is still asked and cannot be skipped', () => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([NAME, GROUP('Which days can you work?')]));
  assert.deepEqual(open(j), ['Which days can you work?']);
  assert.equal(J('eeo', 'skip', j.key, 'Which days can you work?').code, 4);
});

test('a demographic group with no seen mark is filled from a saved answer', () => {
  const j = job({ eeoText: 'woman' });
  J('sheet', 'build', j.key, '--questions', file([NAME, GROUP('Gender')]));
  assert.equal(J('eeo', 'answer', j.key, 'Gender', 'Yes').code, 0);
  J('sheet', 'build', j.key, '--questions', file([NAME, GROUP('Gender')]));
  assert.deepEqual(saved(j).sheet.fields.map((f) => [f.label, f.value]), [['First name', 'Ada'], ['Gender', 'Yes']]);
  assert.equal(J('sheet', 'check', j.key).json.ok, true);
});

test('a never-filled field with no seen mark waits for the person: it is never filled and never passed over', () => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([F('Date of birth')]));
  assert.deepEqual(saved(j).sheet.forbidden, ['Date of birth']);
  assert.equal(saved(j).sheet.fields.length, 0);
});

const LONG = 'Describe a system or product you owned end to end. What problem did it solve, who used it, and what tradeoffs did you make?';
const CUT = LONG.slice(0, 100);

const ID = 'For identity verification, please provide the following information as shown on your official record: date of birth.';
const ID_CUT = ID.slice(0, 100);
const REQ = (label) => F(label, { required: true });
// A job prepared from a read that cut the question, with an answer saved under the cut text.
const savedCut = (cut, value) => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([REQ(cut)]));
  assert.equal(J('answer', 'add', '--key', j.key, '--label', cut, '--value', value).code, 0);
  J('sheet', 'build', j.key, '--questions', file([REQ(cut)]));
  assert.deepEqual(saved(j).sheet.fields.map((f) => f.value), [value]);
  return j;
};
const sheetNow = (j) => [saved(j).sheet.fields.map((f) => f.value), saved(j).sheet.forbidden];

test('a saved cut question never hides the end of the live one from the never-filled rule', () => {
  const fresh = job();
  J('sheet', 'build', fresh.key, '--questions', file([REQ(ID)]));
  assert.deepEqual(sheetNow(fresh), [[], [ID]]);
  assert.equal(J('sheet', 'check', fresh.key, '--live', file([REQ(ID)])).code, 4);
  const j = savedCut(ID_CUT, 'Ada');
  assert.equal(J('sheet', 'check', j.key, '--live', file([REQ(ID)])).code, 4);
  assert.equal(J('sheet', 'readback', j.key, '--read', file([{ label: ID, value: 'Ada' }])).code, 4);
  J('sheet', 'build', j.key, '--questions', file([REQ(ID)]));
  assert.deepEqual(sheetNow(j), [[], [ID]]);
});

test('a question with the same start and another end is not answered by the old approval', () => {
  const j = savedCut(CUT, 'A queue.');
  const changed = `${CUT} of last year only?`;
  const r = J('sheet', 'check', j.key, '--live', file([REQ(changed)]));
  assert.equal(r.json.held, 'needs_facts', r.stdout);
  assert.deepEqual(open(j), [changed]);
  assert.equal(J('sheet', 'readback', j.key, '--read', file([{ label: changed, value: 'A queue.' }])).code, 4);
  J('sheet', 'build', j.key, '--questions', file([REQ(changed)]));
  assert.deepEqual([sheetNow(j)[0], open(j)], [[], [changed]]);
});

test('an answer saved under a cut question is asked once for the whole one, and then kept', () => {
  const j = savedCut(CUT, 'A queue.');
  J('sheet', 'build', j.key, '--questions', file([REQ(LONG)]));
  assert.deepEqual(open(j), [LONG]);
  assert.equal(J('answer', 'add', '--key', j.key, '--label', LONG, '--value', 'A queue.').code, 0);
  J('sheet', 'build', j.key, '--questions', file([REQ(LONG)]));
  assert.deepEqual([sheetNow(j)[0], open(j)], [['A queue.'], []]);
  assert.equal(J('sheet', 'check', j.key, '--live', file([REQ(LONG)])).json.ok, true);
});

test('two questions that start the same are not matched to a cut label: they are asked', () => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([F(CUT, { required: true })]));
  const other = `${CUT} and why?`;
  const r = J('sheet', 'check', j.key, '--live', file([F(LONG, { required: true }), F(other, { required: true })]));
  assert.equal(r.json.held, 'needs_facts', r.stdout);
  assert.ok(open(j).includes(LONG) && open(j).includes(other));
});

test('a last read that cuts a question does not pass: it holds until the question is read whole', () => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([REQ(LONG)]));
  assert.equal(J('answer', 'add', '--key', j.key, '--label', LONG, '--value', 'A queue.').code, 0);
  J('sheet', 'build', j.key, '--questions', file([REQ(LONG)]));
  assert.equal(J('sheet', 'readback', j.key, '--read', file([{ label: LONG, value: 'A queue.' }])).code, 0);
  for (const read of [CUT, `${CUT}...`]) assert.equal(J('sheet', 'readback', j.key, '--read', file([{ label: read, value: 'A queue.' }])).code, 4);
  assert.deepEqual(saved(j).parked.reasons, ['fill_problem']);
});

test('the last check joins a long text given in pieces, and keeps several picked options apart', () => {
  const sheet = (value) => ({ fields: [{ label: 'Q', value }] });
  const ok = (value, read) => checkReadBack(sheet(value), [{ label: 'Q', value: read }]).ok;
  const long = 'word '.repeat(500).trim();
  assert.equal(ok(long, long.match(/[\s\S]{1,1000}/g)), true);
  assert.equal(ok(long, long.slice(0, -1).match(/[\s\S]{1,1000}/g)), false);
  assert.equal(ok('Tuesday', ['Tuesday']), true);
  assert.equal(ok('Monday, Tuesday', ['Monday', 'Tuesday']), true);
  assert.equal(ok('Tuesday', ['Monday', 'Tuesday']), false);
  assert.equal(ok('MondayTuesday', ['Monday', 'Tuesday']), false);
});

test('a field whose question could not be read holds the form and is never put to the person', () => {
  for (const extra of [{ label: '', required: true, type: 'checkbox', kind: 'attest' }, { label: ' * ', type: 'textarea' }]) {
    const j = job();
    J('sheet', 'build', j.key, '--questions', file([F('Why us?', { required: false })]));
    const r = J('sheet', 'check', j.key, '--live', file([extra]));
    assert.equal(r.code, 4, r.stdout);
    assert.match(r.json.problems.join(' '), /could not be read/);
    assert.ok(!r.json.ask);
    assert.deepEqual(saved(j).sheet.unanswered, []);
    assert.deepEqual(saved(j).parked.reasons, ['forbidden_field']);
    J('sheet', 'build', j.key, '--questions', file([extra]));
    assert.deepEqual([saved(j).sheet.unanswered, saved(j).sheet.fields], [[], []]);
    assert.match(J('sheet', 'check', j.key).json.problems.join(' '), /could not be read/);
  }
});
