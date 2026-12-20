import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TEST_SOURCES, fieldMapOf, mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const facts = await import(`${S}facts.mjs`);
const work = await import(`${S}work.mjs`);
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

test('a fact the profile or an earlier answer already gives is never asked', () => {
  reset({ facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test', current_company: 'Placeholder Corp', school: 'Example University' } });
  prepared(3, 'Acme Placeholder', [q('Current company'), q('School')]);
  assert.equal(J('ask', 'facts').json.count, 0);
  // an earlier answer fills a later form
  reset();
  const a = prepared(4, 'Acme Placeholder', [sel('Are you open to relocation?', ['Yes', 'No'])]);
  const asked = J('ask', 'facts');
  assert.equal(asked.json.count, 1);
  const ans = J('facts', 'answer', asked.json.cards[0].ids[0], 'Yes');
  assert.equal(ans.code, 0, ans.stdout);
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'answers.json'), 'utf8')).entries.length, 1, ans.stdout);
  const b = prepared(5, 'Beta Placeholder', [sel('Are you open to relocation?', ['Yes', 'No'])]);
  assert.equal(J('ask', 'facts').json.count, 0, 'the same question is answered from the earlier answer');
  assert.equal(store.loadState().jobs[b.key].sheet.passed, true);
  assert.ok(a.key);
});

test('a fixed-option question shows the form\'s own options, and the answer fills every job', () => {
  reset();
  const a = prepared(6, 'Acme Placeholder', [sel('Are you authorized to work in the country?', ['Yes', 'No'])]);
  const b = prepared(7, 'Beta Placeholder', [sel('Are you authorized to work in the country?', ['Yes', 'No'])]);
  const r = J('ask', 'facts');
  const [only] = pagesOf(r);
  assert.equal(r.json.cards.length, 1);
  assert.deepEqual(only.options.slice(0, 2).map((o) => o.label), ['Yes', 'No'], 'word for word');
  assert.match(only.question, /Acme Placeholder and Beta Placeholder ask/);
  const id = r.json.cards[0].ids[0];
  const done = J('facts', 'answer', id, 'No');
  assert.deepEqual(done.json.jobs.map((x) => x.missing), [0, 0]);
  assert.equal(store.loadState().jobs[a.key].sheet.fields.find((f) => /authorized/.test(f.label)).value, 'No');
  assert.equal(store.loadState().jobs[b.key].sheet.fields.find((f) => /authorized/.test(f.label)).value, 'No');
});

test('more than 4 pages give a second card right after the first, and many jobs are named by a count', () => {
  reset();
  const questions = Array.from({ length: 6 }, (_, i) => sel(`Pick option number ${i + 1}?`, ['Alpha', 'Beta']));
  for (let n = 10; n < 15; n++) prepared(n, `Company ${n} Placeholder`, questions);
  assert.equal(J('ask', 'facts').json.count, 6, 'more than one card of open questions: the model groups them by meaning first');
  assert.equal(J('facts', 'merge', '--json', '[]').code, 0);
  const r = J('ask', 'facts');
  assert.deepEqual(r.json.cards.map((c) => c.questions.length), [4, 2]);
  for (const c of r.json.cards) assert.equal(new Set(c.questions.map((x) => x.header)).size, c.questions.length, 'no two tabs of a card share a name');
  assert.match(r.json.cards[0].questions[0].question, /and 2 more ask/);
  assert.ok(r.json.cards[0].questions[0].question.length <= 300);
});

test('a typed question offers the likely answers first: working now puts two weeks first, else right away', () => {
  reset();
  prepared(20, 'Acme Placeholder', [q('Earliest start date'), q('Notice period')]);
  prepared(21, 'Beta Placeholder', [q('When can you start?'), q('Notice period')]);
  const r = J('ask', 'facts');
  assert.equal(r.json.count, 2, 'one page each, merged across the jobs');
  const start = pagesOf(r).find((x) => x.header === 'Start date');
  assert.match(start.question, /^When can you start\? Acme Placeholder and Beta Placeholder ask\.$/);
  assert.equal(start.options[0].label, 'Right away', 'nothing says they work now');
  assert.equal(pagesOf(r).find((x) => x.header === 'Notice').options[0].label, 'None');
  reset({ facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test', current_company: 'Placeholder Corp' } });
  prepared(22, 'Acme Placeholder', [q('Earliest start date')]);
  const working = J('ask', 'facts');
  assert.equal(pagesOf(working)[0].options[0].label, 'In 2 weeks', 'working now: notice first');
  const done = J('facts', 'answer', 'fact:start_date', 'In 2 weeks');
  assert.deepEqual(done.json.jobs.map((x) => x.missing), [0]);
  assert.equal(profileNow().facts.start_date, 'In 2 weeks', 'saved and used again');
  reset({ resumeText: 'Engineer, Acme Placeholder, 2022 - Present. Engineer, Beta Placeholder, 2019 - 2022.' });
  prepared(25, 'Acme Placeholder', [q('Earliest start date')]);
  assert.equal(pagesOf(J('ask', 'facts'))[0].options[0].label, 'In 2 weeks', 'a role on the resume that runs to the present');
});

// ---- an answer given for one job never fills another job's form ---------------------------------------------------------------
const fieldOf = (job, label) => (store.loadState().jobs[job.key].sheet.fields.find((f) => f.label === label) || {}).value;
const askedOn = (job) => store.loadState().jobs[job.key].sheet.unanswered.map((u) => u.label);
const rebuild = (job, n) => assert.equal(J('sheet', 'build', job.key, '--questions', path.join(home, `q${n}.json`)).code, 0);

test('with no pay target, the person is asked once for every form: the answer is the target, and the next form does not ask', () => {
  reset();
  const PAY = 'Expected salary in euros';
  const a = prepared(23, 'Acme Placeholder', [q(PAY)], { salary: '€70,000 - €90,000 per year' });
  const b = prepared(26, 'Beta Placeholder', [q(PAY)]);
  const optional = prepared(28, 'Delta Placeholder', [q(PAY, { required: false })]);
  const r = J('ask', 'facts');
  assert.deepEqual(r.json.cards.flatMap((c) => c.ids), ['fact:salary_expectation'], 'one general question; the optional field asks nothing');
  const page = pagesOf(r)[0];
  assert.doesNotMatch(page.question, /Acme|Beta|Delta/, 'it names no job');
  assert.ok(page.options.every((o) => !/70/.test(o.label)), 'no job\'s posted range is offered');
  const done = J('facts', 'answer', 'fact:salary_expectation', '€85,000');
  assert.deepEqual(done.json.jobs.map((x) => x.missing), [0, 0]);
  assert.equal(profileNow().facts.salary_expectation, '€85,000', 'saved as the target');
  assert.deepEqual([fieldOf(a, PAY), fieldOf(b, PAY), fieldOf(optional, PAY)], ['€85,000', '€85,000', undefined], 'the optional field stays blank');
  // upkeep keeps the target, and the next form takes it without asking
  J('start', 'status');
  assert.equal(profileNow().facts.salary_expectation, '€85,000');
  const c = prepared(27, 'Gamma Placeholder', [q(PAY)]);
  assert.deepEqual([fieldOf(c, PAY), askedOn(c)], ['€85,000', []]);
  assert.equal(J('ask', 'facts').json.cards.length, 0, 'nothing is asked again');
});

test('a form\'s pay options never become the target: the general question shows none of them, and that form asks on its own', () => {
  reset();
  const BUCKET = 'Desired salary range';
  const options = ['€60K - €80K', '€80K - €100K'];
  const a = prepared(29, 'Acme Placeholder', [sel(BUCKET, options)], { fieldMap: fieldMapOf({ ...TEST_SOURCES, [BUCKET]: 'salary_expectation' }) });
  const r = J('ask', 'facts');
  assert.deepEqual(r.json.cards.flatMap((c) => c.ids), ['fact:salary_expectation']);
  assert.ok(pagesOf(r)[0].options.every((o) => !options.includes(o.label)), 'no option of the form');
  assert.equal(J('facts', 'answer', 'fact:salary_expectation', '€85,000').code, 0);
  assert.equal(profileNow().facts.salary_expectation, '€85,000');
  assert.deepEqual([fieldOf(a, BUCKET), askedOn(a)], [undefined, [BUCKET]], 'the target is no option: the person picks for this form');
  assert.deepEqual(J('ask', 'facts').json.cards.flatMap((c) => c.ids), [`q:${BUCKET.toLowerCase()}@${a.key}`]);
});

test('a pay given for one job fills that job only and never becomes the target; the yes card of another job asks the general question', async () => {
  reset();
  const PAY = 'Expected salary in euros';
  const a = prepared(40, 'Acme Placeholder', [q(PAY)]);
  const b = prepared(41, 'Beta Placeholder', [q(PAY)]);
  assert.equal(J('answer', 'add', '--key', a.key, '--label', PAY, '--value', '90000').code, 0);
  assert.equal(fieldOf(a, PAY), '90000');
  J('start', 'status');
  assert.equal(profileNow().facts.salary_expectation, undefined, 'one form\'s pay is not the target');
  rebuild(b, 41);
  assert.equal(fieldOf(b, PAY), undefined, 'Beta never gets Acme\'s pay');
  assert.deepEqual(J('ask', 'facts').json.cards.flatMap((c) => c.ids), ['fact:salary_expectation'], 'Beta waits for the target, Acme has its own answer');
  const qs = await import(`${S}questions.mjs`);
  const card = qs.approvalQuestions(store.loadState().jobs[b.key]);
  assert.deepEqual(card.plain.map((x) => x.fact), ['salary_expectation'], 'the yes card saves the answer as the target');
  assert.doesNotMatch(card.plain[0].plain, /Acme|Beta/);
  // the answer on Beta's yes card is the target: it fills Beta, and Acme keeps its own answer
  assert.equal(J('approve', b.key, '--facts', '{"salary_expectation":"€80,000"}').code, 0);
  assert.equal(profileNow().facts.salary_expectation, '€80,000');
  assert.equal(fieldOf(b, PAY), '€80,000');
  rebuild(a, 40);
  assert.equal(fieldOf(a, PAY), '90000');
});

test('pay the target does not answer (pay earned now, pay by the hour in another currency) is asked for each job and fills that job only', () => {
  reset({ facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test', salary_expectation: '$150,000' } });
  const NOW = 'Current base salary';
  const HOURLY = 'Expected hourly rate in EUR';
  // the writer's map for these two questions
  const fieldMap = fieldMapOf({ ...TEST_SOURCES, [NOW]: 'other_pay', [HOURLY]: 'other_pay' });
  const a = prepared(48, 'Acme Placeholder', [q(NOW), q(HOURLY)], { fieldMap });
  const b = prepared(49, 'Beta Placeholder', [q(NOW), q(HOURLY)], { fieldMap });
  assert.deepEqual([fieldOf(a, NOW), fieldOf(a, HOURLY)], [undefined, undefined], 'the target never fills them');
  const ids = J('ask', 'facts').json.cards.flatMap((c) => c.ids);
  assert.equal(ids.length, 4, 'each job asks its own');
  for (const [label, value] of [[NOW, '110000'], [HOURLY, '55']]) {
    const id = ids.find((x) => x.endsWith(`@${a.key}`) && x.includes(label.toLowerCase()));
    assert.ok(id, `${label}: a page for Acme alone`);
    assert.equal(J('facts', 'answer', id, value).code, 0);
  }
  assert.deepEqual([fieldOf(a, NOW), fieldOf(a, HOURLY)], ['110000', '55']);
  rebuild(b, 49);
  assert.deepEqual([fieldOf(b, NOW), fieldOf(b, HOURLY)], [undefined, undefined], 'Beta never gets Acme\'s pay');
  assert.deepEqual(askedOn(b), [NOW, HOURLY]);
  assert.equal(store.loadState().jobs[b.key].sheet.passed, false, 'Beta waits for the person');
  assert.equal(profileNow().facts.salary_expectation, '$150,000', 'the target stays as the person set it');
});

test('"Change something" on one job changes that job only', () => {
  reset();
  const a = prepared(42, 'Acme Placeholder', [q('Anything else?')]);
  const b = prepared(43, 'Beta Placeholder', [q('Anything else?')]);
  assert.equal(J('answer', 'add', '--key', a.key, '--label', 'Anything else?', '--value', 'I have used Acme Placeholder for years.').code, 0);
  assert.equal(fieldOf(a, 'Anything else?'), 'I have used Acme Placeholder for years.');
  rebuild(b, 43);
  assert.equal(fieldOf(b, 'Anything else?'), undefined, 'Beta never gets Acme\'s answer');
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

test('a form\'s option picked for a saved fact fills that form; after the fact changes, the next form asks again', () => {
  reset({ facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test', location: 'Toronto, ON' } });
  const city = sel('Location (City)', ['Toronto', 'New York']);
  const a = prepared(46, 'Acme Placeholder', [city]);
  const r = J('ask', 'facts');
  assert.deepEqual(pagesOf(r).map((p) => p.options.map((o) => o.label).slice(0, 2)), [['Toronto', 'New York']]);
  assert.equal(J('facts', 'answer', r.json.cards[0].ids[0], 'Toronto').code, 0);
  assert.equal(fieldOf(a, 'Location (City)'), 'Toronto', 'the pick fills the form it was made for');
  assert.equal(J('fact', 'set', 'location', 'New York, NY').code, 0);
  const c = prepared(47, 'Gamma Placeholder', [city]);
  assert.equal(fieldOf(c, 'Location (City)'), undefined, 'the old pick never fills a form after the move');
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

test('forms with different option lists: one list is shown, a form that does not hold it is asked on its own', () => {
  const job = (key, company, options, required = true) => ({ key, company, title: 'T', label: 'Visa?', type: 'x', options, required });
  const g = { id: 'q:visa', label: 'Visa?', factKey: null, jobs: [job('a', 'A', ['Yes', 'No']), job('b', 'B', ['Yes', 'No']), job('c', 'C', ['Yes', 'No', 'Maybe']), job('d', 'D', ['Agree', 'Disagree'])] };
  const parts = facts.splitByOptions(g);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0].shown, ['Yes', 'No']);
  assert.deepEqual(parts[0].jobs.map((j) => j.key), ['a', 'b', 'c']);
  assert.deepEqual(parts[1].jobs.map((j) => j.key), ['d']);
  assert.deepEqual(parts[1].shown, ['Agree', 'Disagree']);
});

test('nothing is asked in a turn the watcher woke: the jobs hold and the push says how many questions wait', () => {
  reset();
  prepared(30, 'Acme Placeholder', [q('Current company')]);
  prepared(31, 'Beta Placeholder', [sel('Pick option number 1?', ['Alpha', 'Beta'])]);
  const woken = J('ask', 'facts', '--unattended');
  assert.equal(woken.json.asked, false);
  assert.equal(woken.json.waiting, 2);
  J('batch', 'open', '--unattended');
  assert.equal(J('ask', 'facts').json.asked, false, 'a woken batch asks nothing');
  assert.equal(J('facts', 'answer', 'fact:current_company', 'Placeholder Corp').code, 4, 'and records no answer');
  J('batch', 'close');
  const line = work.notifyLine(store.loadState(), { rules: [], lessons: [] }, Date.now()).line;
  assert.match(line, /2 questions wait for your answers/);
});

test('every part of the push line is a plain phrase, never a bare reason code', () => {
  reset();
  const reasons = ['captcha', 'login', 'email_code', 'assessment', 'account', 'upload_blocked', 'needs_facts', 'unknown_field', 'forbidden_field', 'eeo_missing', 'fill_problem', 'injection_suspected', 'new_answer_needs_yes', 'needs_resume_file', 'form_changed'];
  for (const r of reasons) {
    reset();
    const j = mkJob({ key: `https://boards.greenhouse.io/x/jobs/${r}`, status: 'apply_ready', company: 'Acme Placeholder', parked: { key: 'k', reasons: [r] } });
    store.updateState((s) => { s.jobs[j.key] = j; });
    const line = work.notifyLine(store.loadState(), { rules: [], lessons: [] }, Date.now()).line;
    assert.ok(line, r);
    assert.doesNotMatch(line, /[a-z]+_[a-z_]+/, `${r}: ${line}`);
  }
  reset();
  store.updateState((s) => { s.held = ['chrome_disconnected', 'no_chrome_tools', 'stopped'].map((reason) => ({ reason, detail: reason === 'stopped' ? 'Acme Placeholder: writing failed' : '' })); });
  const line = work.notifyLine(store.loadState(), { rules: [], lessons: [] }, Date.now()).line;
  assert.doesNotMatch(line, /[a-z]+_[a-z_]+/, line);
  assert.doesNotMatch(line, /needs you: stopped/);
});

test('a 4-option question shows all 4 and no skip; a long list shows the first three and the decline option, never Other', () => {
  reset();
  prepared(40, 'Acme Placeholder', [sel('Preferred contact time?', ['Morning', 'Noon', 'Afternoon', 'Evening']), sel('Preferred team size?', ['Small', 'Medium', 'Large', 'Very large', 'Prefer not to say', 'Other'])]);
  const r = J('ask', 'facts');
  const qs = pagesOf(r);
  const four = qs.find((x) => /contact time/.test(x.question));
  assert.deepEqual(four.options.map((o) => o.label), ['Morning', 'Noon', 'Afternoon', 'Evening'], 'all 4, no Skip');
  const team = qs.find((x) => /team size/.test(x.question));
  assert.deepEqual(team.options.map((o) => o.label), ['Small', 'Medium', 'Large', 'Prefer not to say']);
  for (const x of qs) assert.ok(x.options.length <= 4);
  assert.equal(facts.toolOptions(['A', 'B', 'C', 'D', 'E']).join(','), 'A,B,C,D', 'no decline option: the 4th');
  assert.equal(facts.toolOptions(['A', 'Other', 'B', 'C', 'D', 'Decline to answer']).join(','), 'A,B,C,Decline to answer');
  assert.equal(facts.toolOptions(['Yes', 'No']).join(','), 'Yes,No');
});

test('a typed answer that matches the form\'s full list fills it, and one that matches nothing is not guessed', () => {
  reset();
  const a = prepared(41, 'Acme Placeholder', [sel('Preferred team size?', ['Small', 'Medium', 'Large', 'Very large', 'Prefer not to say', 'Other'])]);
  const b = prepared(42, 'Beta Placeholder', [sel('Preferred team size?', ['Small', 'Medium', 'Large', 'Very large', 'Prefer not to say', 'Other'])]);
  const id = J('ask', 'facts').json.cards[0].ids[0];
  const done = J('facts', 'answer', id, '  very LARGE ');
  assert.equal(done.code, 0, done.stdout);
  assert.deepEqual(done.json.needsMapping, []);
  assert.equal(store.loadState().jobs[a.key].sheet.fields.find((f) => /team size/.test(f.label)).value, 'Very large', 'the form\'s own text');
  assert.equal(store.loadState().jobs[b.key].sheet.passed, true);
  reset();
  const c = prepared(43, 'Gamma Placeholder', [sel('Preferred team size?', ['Small', 'Medium', 'Large', 'Very large', 'Prefer not to say', 'Other'])]);
  const id2 = J('ask', 'facts').json.cards[0].ids[0];
  const none = J('facts', 'answer', id2, 'Huge');
  assert.deepEqual(none.json.needsMapping, [c.key]);
  assert.equal(store.loadState().jobs[c.key].sheet.passed, false, 'not guessed');
});
