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
