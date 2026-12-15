import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const qs = await import(`${S}questions.mjs`);
const facts = await import(`${S}facts.mjs`);
const J = (...a) => runJobs(home, a);
const EEO = 'Decline every voluntary demographic question (test placeholder).';
const q = (label, extra = {}) => ({ label, required: true, type: 'input_text', ...extra });
const reset = () => {
  for (const f of ['answers.json', 'profile.json']) fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  J('profile', 'set', JSON.stringify({ eeoText: EEO, applyMode: 'attended', facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test' } }));
};
// A prepared job with one open form question. The sheet is rebuilt from `questions` when the questions are asked.
function openJob(n, company, label, extra = {}) {
  const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'prepared', company, title: 'Engineer', verifiedAt: new Date().toISOString(), questions: [q('First Name'), q('Last Name'), q('Email'), q(label, extra)] });
  j.sheet = { job: j.key, fields: [], unanswered: [{ label, why: 'no fact, earlier answer or checked draft', ask: true }], forbidden: [], unmapped: [], hash: `h${n}`, passed: false };
  store.updateState((s) => { s.jobs[j.key] = j; });
  return j;
}

test('our own question wording never names the free-text option', () => {
  const ours = [qs.startQuestions(), ...['mode', 'frequency', 'positions', 'where'].map((p) => qs.planPartQuestion(p, { chromeOff: false, rc: 'unknown', pushSent: false, settings: {} })), qs.emailModeQuestion(), qs.appliedQuestion(mkJob())].filter(Boolean);
  for (const p of ours) for (const x of p.questions) {
    assert.ok(!qs.NAMES_OTHER.test(x.question), x.question);
    for (const o of x.options) assert.ok(!qs.NAMES_OTHER.test(`${o.label} ${o.description}`), o.label);
  }
  // The check still catches our own wording, and the employer's words are never checked.
  const own = { questions: [{ header: 'T', question: 'Type it under Other.', options: [{ label: 'A (Recommended)', description: 'a' }, { label: 'B', description: 'b' }] }] };
  assert.equal(qs.validateAsk(own).length, 1);
  assert.deepEqual(qs.validateAsk(own, { own: false }), []);
});

test('a page the question tool cannot show is set aside and the others are asked', () => {
  const page = (id, options) => ({ id, question: { header: 'Question', question: `${id}?`, multiSelect: false, options }, plan: { jobs: [{ key: `${id}-job` }] } });
  const good = [{ label: 'Yes', description: 'a' }, { label: 'No', description: 'b' }];
  const { shown, setAside } = facts.splitShowable([page('a', good), page('b', [{ label: 'Only', description: 'one' }]), page('c', good)], (p) => qs.validateAsk({ questions: [p.question] }, { marker: false, own: false }));
  assert.deepEqual(shown.map((p) => p.id), ['a', 'c']);
  assert.deepEqual(setAside.map((x) => [x.id, x.jobs]), [['b', ['b-job']]]);
});

test('410 held jobs and one question that ends in "an agency or other?": every question is asked', () => {
  reset();
  openJob(0, 'Odd Placeholder', 'Who sent you to us, a friend, an agency or other?');
  for (let n = 1; n <= 409; n++) openJob(n, `Company ${n} Placeholder`, `Pick the best fit number ${n}?`);
  const r = J('ask', 'facts');
  assert.equal(r.code, 0, r.stdout.slice(0, 300));
  assert.equal(r.json.error, undefined);
  assert.equal(r.json.count, 410, 'the odd question is asked too, in its own words');
  assert.equal(r.json.cards.flatMap((c) => c.questions).length, 410);
});
