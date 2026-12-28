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
  store.updateState((s) => { Object.assign(s, store.emptyState()); delete s.factGroups; delete s.factPlan; });
  J('profile', 'set', JSON.stringify({ eeoText: EEO, applyMode: 'attended', facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test' } }));
};

// A prepared job with one open form question. The sheet is rebuilt from `questions` when the questions are asked.
function openJob(n, company, label, extra = {}) {
  const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'prepared', company, title: 'Engineer', verifiedAt: new Date().toISOString(), questions: [q('First Name'), q('Last Name'), q('Email'), q(label, extra)] });
  j.sheet = { job: j.key, fields: [], unanswered: [{ label, why: 'no fact, earlier answer or checked draft', ask: true }], forbidden: [], unmapped: [], hash: `h${n}`, passed: false };
  store.updateState((s) => { s.jobs[j.key] = j; });
  return j;
}

test('a page the question tool cannot show is set aside and the others are asked', () => {
  const page = (id, options) => ({ id, question: { header: 'Question', question: `${id}?`, multiSelect: false, options }, plan: { jobs: [{ key: `${id}-job` }] } });
  const good = [{ label: 'Yes', description: 'a' }, { label: 'No', description: 'b' }];
  const { shown, setAside } = facts.splitShowable([page('a', good), page('b', [{ label: 'Only', description: 'one' }]), page('c', good)], (p) => qs.validateAsk({ questions: [p.question] }, { marker: false, own: false }));
  assert.deepEqual(shown.map((p) => p.id), ['a', 'c']);
  assert.deepEqual(setAside.map((x) => [x.id, x.jobs]), [['b', ['b-job']]]);
});

test('"Have you ever worked at X?" for 40 companies is one question that names them, and an exception is asked on its own', () => {
  reset();
  for (let n = 1; n <= 40; n++) openJob(n, `Company ${n} Placeholder`, `Have you ever worked at Company ${n} Placeholder?`);
  const odd = openJob(0, 'Odd Placeholder', 'Who sent you to us, a friend, an agency or other?');
  const first = J('ask', 'facts');
  assert.equal(first.json.count, 41);
  const ids = first.json.group.map((g) => g[0]).filter((id) => /have you ever worked at/.test(id));
  assert.equal(ids.length, 40);
  assert.equal(J('facts', 'merge', '--json', JSON.stringify([{ label: 'Have you ever worked at this company?', ids: ids.slice(0, 1) }])).code, 2, 'a group needs 2 ids');
  assert.equal(J('facts', 'merge', '--json', JSON.stringify([{ label: 'Have you ever worked at this company?', ids: ['q:not asked'] }, ])).code, 2, 'an id that is not open is refused');
  const merged = J('facts', 'merge', '--json', JSON.stringify([{ label: 'Have you ever worked at this company?', ids }]));
  assert.equal(merged.code, 0, merged.stdout);
  const r = J('ask', 'facts');
  assert.equal(r.json.count, 2, 'the grouped question and the odd one');
  const page = r.json.cards[0].questions.find((x) => /Have you ever worked/.test(x.question));
  assert.match(page.question, /Company 1 Placeholder, .* and 32 more ask\./, 'it names the companies it covers');
  const id = r.json.cards[0].ids[r.json.cards[0].questions.indexOf(page)];
  assert.equal(r.json.cards[0].covers.flat().filter(Boolean).length, 40, 'the full list of companies is on the card');
  const done = J('facts', 'answer', id, 'No', '--except', 'Company 7 Placeholder');
  assert.equal(done.code, 0, done.stdout);
  assert.equal(done.json.recorded, 39);
  assert.deepEqual(done.json.except, [`https://boards.greenhouse.io/co7/jobs/7`]);
  const st = store.loadState();
  const left = Object.values(st.jobs).filter((j) => j.sheet.unanswered.length).map((j) => j.company).sort();
  assert.deepEqual(left, ['Company 7 Placeholder', 'Odd Placeholder'], 'each other job has its own question answered, the exception and the odd one wait');
  assert.equal(st.jobs['https://boards.greenhouse.io/co8/jobs/8'].sheet.fields.find((f) => /Have you ever/.test(f.label)).value, 'No');
  const again = J('ask', 'facts');
  assert.equal(again.json.count, 2, 'the exception is asked on its own');
  assert.ok(odd.key);
});

test('a held job always shows in J work with its next step', () => {
  reset();
  const held = openJob(1, 'Held Placeholder', 'Pick one?');
  store.updateState((s) => { s.jobs[held.key].parked = { key: `${held.key}@x`, reasons: ['eeo_missing'] }; });
  const w = J('work');
  assert.equal(w.code, 0, w.stdout.slice(0, 300));
  const entry = w.json.inventory.find((i) => i.key === held.key);
  assert.ok(entry, 'listed');
  assert.match(entry.next, /J eeo question --key /);
  assert.match(entry.next, /--skip/);
});

// ---- the free search runs the scored round, and no country is dropped before the review --------------------------------------------
const work = await import(`${S}work.mjs`);

// ---- review round: each finding has its behaviour test --------------------------------------------------------------------------

test('a job held for a required demographic field stays listed in J work after the person saves their words', () => {
  reset();
  J('profile', 'set', JSON.stringify({ eeoText: '' }));
  const j = openJob(1, 'Required Placeholder', 'Pick one?');
  store.updateState((s) => {
    s.jobs[j.key].questions = [q('First Name'), q('Email'), q('Gender', { type: 'multi_value_single_select', options: ['Woman', 'Man'] })];
    s.jobs[j.key].sheet = { ...s.jobs[j.key].sheet, unanswered: [], eeoMissing: true };
    s.jobs[j.key].parked = { key: `${j.key}@x`, reasons: ['eeo_missing'] };
  });
  assert.equal(J('eeo', 'set', 'Gender: woman').code, 0);
  const st = store.loadState();
  assert.deepEqual(st.jobs[j.key].parked.reasons, ['eeo_missing'], 'the hold stays until a field is mapped');
  const w = J('work').json;
  assert.ok([...(w.items || []), ...(w.inventory || [])].some((i) => i.key === j.key), 'listed with its next step');
});
