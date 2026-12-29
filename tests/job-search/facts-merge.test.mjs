import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TEST_SOURCES, formRead, mkJob, runJobs, tmpHome, writerReads } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const facts = await import(`${S}facts.mjs`);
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

// A job prepared with this form: its sheet is built and checked, so the missing facts are on it.
function prepared(n, company, questions, over = {}) {
  const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'prepared', company, title: 'Engineer', verifiedAt: new Date().toISOString(), ...over });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const file = path.join(home, `q${n}.json`);
  fs.writeFileSync(file, JSON.stringify([q('First Name'), q('Last Name'), q('Email'), ...questions]));
  assert.equal(J('sheet', 'build', j.key, '--questions', file).code, 0);
  J('sheet', 'check', j.key);
  return j;
}
const pagesOf = (r) => r.json.cards.flatMap((c) => c.questions);
const profileNow = () => JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), 'utf8'));

test('the same fact asked by two forms is one page that names both jobs and fills both', () => {
  reset();
  const a = prepared(1, 'Acme Placeholder', [q('Current company')]);
  const b = prepared(2, 'Beta Placeholder', [q('Current employer')]);
  const r = J('ask', 'facts');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.count, 1, 'one merged page');
  const [page] = pagesOf(r);
  assert.match(page.question, /Acme Placeholder and Beta Placeholder ask\./, 'the page names the jobs that ask it');
  assert.equal(r.json.cards[0].ids[0], 'fact:current_company');
  const done = J('facts', 'answer', 'fact:current_company', 'Placeholder Corp');
  assert.equal(done.code, 0, done.stdout);
  assert.deepEqual(done.json.jobs.map((x) => x.missing), [0, 0], 'both sheets are complete');
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), 'utf8')).facts.current_company, 'Placeholder Corp');
  for (const k of [a.key, b.key]) assert.equal(store.loadState().jobs[k].sheet.passed, true);
  assert.equal(J('ask', 'facts').json.count, 0, 'nothing left to ask');
});

test('a fact the profile already gives is never asked, and an answer from one form reaches the writer with the next one', () => {
  reset({ facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test', current_company: 'Placeholder Corp', school: 'Example University' } });
  prepared(3, 'Acme Placeholder', [q('Current company'), q('School')]);
  assert.equal(J('ask', 'facts').json.count, 0);
  reset();
  prepared(4, 'Acme Placeholder', [sel('Are you open to relocation?', ['Yes', 'No'])]);
  const asked = J('ask', 'facts');
  assert.equal(asked.json.count, 1);
  const ans = J('facts', 'answer', asked.json.cards[0].ids[0], 'Yes');
  assert.equal(ans.code, 0, ans.stdout);
  assert.deepEqual([ans.json.jobs[0].missing, J('ask', 'facts').json.count], [0, 0]);
  // another form words it another way: the writer sees what they said, and for which job
  const MOVE = 'Would you move for this job?';
  const b = mkJob({ key: 'https://boards.greenhouse.io/co5/jobs/5', status: 'shortlisted', company: 'Beta Placeholder', questions: [sel(MOVE, ['Yes', 'No'])], form: {} });
  store.updateState((s) => { s.jobs[b.key] = b; });
  J('work');
  assert.match(writerReads(J('write-prompt', '--round').json), /"earlierAnswers":\[\{"question":"are you open to relocation","answer":"Yes","givenFor":"Acme Placeholder/);
});

// ---- an answer given for one job never fills another job's form ---------------------------------------------------------------
const fieldOf = (job, label) => (store.loadState().jobs[job.key].sheet.fields.find((f) => f.label === label) || {}).value;
const askedOn = (job) => store.loadState().jobs[job.key].sheet.unanswered.map((u) => u.label);
const rebuild = (job, n) => assert.equal(J('sheet', 'build', job.key, '--questions', path.join(home, `q${n}.json`)).code, 0);

test('a question about pay that is not the pay they want is asked for each job and fills that job only', () => {
  reset();
  const NOW = 'Current base salary';
  const SUITS = 'Does our salary range suit you?';
  // the writer's map for these two questions
  const form = formRead({ ...TEST_SOURCES, [NOW]: 'other_pay', [SUITS]: 'other_pay' });
  const a = prepared(48, 'Acme Placeholder', [q(NOW), q(SUITS)], { form });
  const b = prepared(49, 'Beta Placeholder', [q(NOW), q(SUITS)], { form });
  assert.deepEqual([fieldOf(a, NOW), fieldOf(a, SUITS)], [undefined, undefined]);
  const ids = J('ask', 'facts').json.cards.flatMap((c) => c.ids);
  assert.equal(ids.length, 4, 'each job asks its own');
  for (const [label, value] of [[NOW, '110000'], [SUITS, 'Yes']]) {
    const id = ids.find((x) => x.endsWith(`@${a.key}`) && x.includes(label.toLowerCase().replace('?', '')));
    assert.ok(id, `${label}: a page for Acme alone`);
    assert.equal(J('facts', 'answer', id, value).code, 0);
  }
  assert.deepEqual([fieldOf(a, NOW), fieldOf(a, SUITS)], ['110000', 'Yes']);
  rebuild(b, 49);
  assert.deepEqual([fieldOf(b, NOW), fieldOf(b, SUITS)], [undefined, undefined], 'Beta never gets Acme\'s pay');
  assert.deepEqual(askedOn(b), [NOW, SUITS]);
  assert.equal(store.loadState().jobs[b.key].sheet.passed, false, 'Beta waits for the person');
});

test('a referrer typed for one company never fills another company\'s "Referred by"', () => {
  reset();
  const a = prepared(44, 'Acme Placeholder', [q('Referred by')]);
  const b = prepared(45, 'Beta Placeholder', [q('Referred by')]);
  const r = J('ask', 'facts');
  assert.equal(r.json.count, 2, 'each company asks its own');
  const id = r.json.cards.flatMap((c) => c.ids).find((x) => x.endsWith(`@${a.key}`));
  assert.equal(J('facts', 'answer', id, 'Jane Doe').code, 0);
  assert.equal(fieldOf(a, 'Referred by'), 'Jane Doe');
  rebuild(b, 45);
  assert.equal(fieldOf(b, 'Referred by'), undefined);
  assert.deepEqual(askedOn(b), ['Referred by']);
});

test('"Not now" saves nothing and the job waits; the page\'s Skip label skips the job', () => {
  reset();
  const a = prepared(24, 'Acme Placeholder', [q('Current company')]);
  const r = J('ask', 'facts');
  assert.deepEqual(pagesOf(r)[0].options.map((o) => o.label), ['Not now', 'Skip Acme Placeholder']);
  const later = J('facts', 'answer', 'fact:current_company', 'Not now');
  assert.equal(later.json.recorded, 0);
  assert.equal(store.loadState().jobs[a.key].status, 'prepared');
  assert.equal(profileNow().facts.current_company, undefined);
  J('ask', 'facts');
  J('facts', 'answer', 'fact:current_company', 'Skip Acme Placeholder');
  assert.equal(store.loadState().jobs[a.key].status, 'skipped');
});
