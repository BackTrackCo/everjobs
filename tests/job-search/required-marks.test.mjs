import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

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

test('a demographic field with no seen mark is not skipped, and the refusal does not say the form requires it', () => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([F('Gender')]));
  const r = J('eeo', 'skip', j.key, 'Gender');
  assert.equal(r.code, 4);
  assert.match(r.json.error, /may be required/);
});

test('a never-filled field with no seen mark waits for the person: it is never filled and never passed over', () => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([F('Date of birth')]));
  assert.deepEqual(saved(j).sheet.forbidden, ['Date of birth']);
  assert.equal(saved(j).sheet.fields.length, 0);
});

const LONG = 'Describe a system or product you owned end to end. What problem did it solve, who used it, and what tradeoffs did you make?';
const CUT = LONG.slice(0, 100);

test('a job saved with a label cut at 100 characters is not asked again when the whole label comes in', () => {
  for (const kept of [CUT, `${CUT}...`]) {
    const j = job();
    J('sheet', 'build', j.key, '--questions', file([F(kept, { required: true })]));
    assert.equal(J('answer', 'add', '--key', j.key, '--label', kept, '--value', 'A queue.').code, 0);
    J('sheet', 'build', j.key, '--questions', file([F(kept, { required: true })]));
    assert.equal(J('sheet', 'check', j.key, '--live', file([F(LONG, { required: true })])).json.ok, true);
    J('sheet', 'build', j.key, '--questions', file([F(LONG, { required: true })]));
    assert.deepEqual(saved(j).sheet.fields.map((f) => f.value), ['A queue.']);
  }
});

test('two questions that start the same are not matched to a cut label: they are asked', () => {
  const j = job();
  J('sheet', 'build', j.key, '--questions', file([F(CUT, { required: true })]));
  const other = `${CUT} and why?`;
  const r = J('sheet', 'check', j.key, '--live', file([F(LONG, { required: true }), F(other, { required: true })]));
  assert.equal(r.json.held, 'needs_facts', r.stdout);
  assert.ok(open(j).includes(LONG) && open(j).includes(other));
});
