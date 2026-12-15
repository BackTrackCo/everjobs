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

test('410 held jobs and one question that ends in "an agency or other?": the other 409 are asked', () => {
  reset();
  openJob(0, 'Odd Placeholder', 'Who sent you to us, a friend, an agency or other?');
  for (let n = 1; n <= 409; n++) openJob(n, `Company ${n} Placeholder`, `Pick the best fit number ${n}?`);
  const grouping = J('ask', 'facts');
  assert.equal(grouping.code, 0, grouping.stdout.slice(0, 300));
  assert.equal(grouping.json.error, undefined);
  assert.equal(grouping.json.count, 410, 'every question comes to the model, the odd one too');
  assert.equal(J('facts', 'merge', '--json', '[]').code, 0, 'none of them ask the same thing');
  const r = J('ask', 'facts');
  assert.equal(r.code, 0, r.stdout.slice(0, 300));
  assert.equal(r.json.error, undefined);
  assert.equal(r.json.count, 410, 'the odd question is asked too, in its own words');
  assert.equal(r.json.cards.flatMap((c) => c.questions).length, 410);
});

test('"Have you ever worked at X?" for 409 companies is one question that names them, and an exception is asked on its own', () => {
  reset();
  for (let n = 1; n <= 409; n++) openJob(n, `Company ${n} Placeholder`, `Have you ever worked at Company ${n} Placeholder?`);
  const odd = openJob(0, 'Odd Placeholder', 'Who sent you to us, a friend, an agency or other?');
  const first = J('ask', 'facts');
  assert.equal(first.json.count, 410);
  const ids = first.json.group.map((g) => g[0]).filter((id) => /have you ever worked at/.test(id));
  assert.equal(ids.length, 409);
  assert.equal(J('facts', 'merge', '--json', JSON.stringify([{ label: 'Have you ever worked at this company?', ids: ids.slice(0, 1) }])).code, 2, 'a group needs 2 ids');
  assert.equal(J('facts', 'merge', '--json', JSON.stringify([{ label: 'Have you ever worked at this company?', ids: ['q:not asked'] }, ])).code, 2, 'an id that is not open is refused');
  const merged = J('facts', 'merge', '--json', JSON.stringify([{ label: 'Have you ever worked at this company?', ids }]));
  assert.equal(merged.code, 0, merged.stdout);
  const r = J('ask', 'facts');
  assert.equal(r.json.count, 2, 'the grouped question and the odd one');
  const page = r.json.cards[0].questions.find((x) => /Have you ever worked/.test(x.question));
  assert.match(page.question, /Company 1 Placeholder, .* and 401 more ask\./, 'it names the companies it covers');
  const id = r.json.cards[0].ids[r.json.cards[0].questions.indexOf(page)];
  assert.equal(r.json.cards[0].covers.flat().filter(Boolean).length, 409, 'the full list of companies is on the card');
  const done = J('facts', 'answer', id, 'No', '--except', 'Company 7 Placeholder');
  assert.equal(done.code, 0, done.stdout);
  assert.equal(done.json.recorded, 408);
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

test('J retry writes a job again that the writer stopped, and says so', () => {
  reset();
  const j = openJob(1, 'Stopped Placeholder', 'Pick one?');
  store.updateState((s) => { s.jobs[j.key].status = 'stopped'; s.held.push({ reason: 'stopped', detail: 'Stopped Placeholder: writing failed for "Why us?"' }); });
  const listed = J('work').json.inventory.find((i) => i.key === j.key);
  assert.equal(listed.stopped, true);
  assert.match(listed.next, /J retry /);
  const r = J('retry', j.key);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.written_again, [j.key]);
  const st = store.loadState();
  assert.equal(st.jobs[j.key].status, 'shortlisted');
  assert.equal(st.jobs[j.key].needsWriting, true);
  assert.equal(st.held.length, 0, 'the stop line is gone');
  assert.deepEqual(J('retry', 'https://boards.greenhouse.io/nope/jobs/1').json.unknown, ['https://boards.greenhouse.io/nope/jobs/1']);
});

// ---- the free search runs the scored round, and no country is dropped before the review --------------------------------------------
const work = await import(`${S}work.mjs`);
const ss = await import(`${S}searchstate.mjs`);
const bs = await import(`${S}boardsearch.mjs`);
const boardsLib = await import(`${S}boards.mjs`);
const NOW = Date.parse('2026-12-01T10:00:00Z');
const empty = { rules: [], lessons: [] };
const person = { places: ['Toronto'], includeOld: true, hn: false, yc: false, sweepHour: 0, search: { role: 'software engineer', place: 'Toronto' } };
const freeState = () => ({ ...store.emptyState(), held: [{ reason: 'tenjin_missing', detail: 'missing' }] });

test('50 Berlin and 10 Toronto jobs with room for 10 reviews: the scored free search sends the Toronto jobs to the review', () => {
  const st = freeState();
  st.search.history.push({ id: 's1', kind: 'sweep', input: {}, at: new Date(NOW - 3600000).toISOString(), found: 60, new: 60 });
  const marks = [];
  for (let k = 0; k < 60; k++) {
    const toronto = k >= 50;
    const j = mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${k + 100}`, status: 'new', foundBy: 's1', slice: true, city: toronto ? 'Toronto' : 'Berlin' });
    st.jobs[j.key] = j;
    marks.push({ key: j.key, fit: toronto ? 90 : 20, why: toronto ? 'place and role fit' : 'another city' });
  }
  // stored order, no scores: the first jobs come, which are Berlin
  const unscored = work.buildWorkList(st, empty, NOW, person, { check: 10 }).items.filter((i) => i.reason === 'new_job');
  assert.ok(unscored.every((i) => st.jobs[i.key].city === 'Berlin'));
  const r = ss.markFinder(st, marks, NOW);
  assert.equal(r.stored, 60);
  const scored = work.buildWorkList(st, empty, NOW, person, { check: 10 }).items.filter((i) => i.reason === 'new_job');
  assert.equal(scored.length, 10);
  assert.ok(scored.every((i) => st.jobs[i.key].city === 'Toronto'), 'the 10 Toronto jobs reach the review');
});

test('J search round --done closes the free search for the period', () => {
  reset();
  J('profile', 'set', JSON.stringify({ ...person, applyMode: 'attended' }));
  store.updateState((s) => { s.held.push({ reason: 'tenjin_missing', detail: 'missing' }); });
  const due = () => (J('work').json.items || []).some((i) => i.reason === 'search_due');
  assert.equal(due(), true);
  const done = J('search', 'round', '--done');
  assert.equal(done.code, 0, done.stdout);
  assert.equal(due(), false, 'closed');
});

test('"Remote (India)" and "Remote - North America" reach the review: the sweep judges no country', () => {
  const box = bs.parseWords({ title: ['engineer'], remote: true, countries: ['IN'] });
  for (const loc of ['Remote (India)', 'Remote - North America', 'Remote, Ontario, Canada']) {
    const [j] = boardsLib.normalizeBoard('greenhouse', { jobs: [{ id: 1, title: 'Software Engineer', company_name: 'Co', location: { name: loc } }] }, { token: 'x', region: 'us', name: 'Co' });
    assert.equal(bs.jobMatches(j, box), true, loc);
  }
});

// ---- review round: each finding has its behaviour test --------------------------------------------------------------------------
test('a merged page says where the full list of companies is, and after-pick asks for the same call again', () => {
  reset();
  for (let n = 1; n <= 6; n++) openJob(n, `Company ${n} Placeholder`, `Have you ever worked at Company ${n} Placeholder?`);
  for (const kind of ['facts', 'after-pick']) {
    const g = J('ask', kind);
    assert.equal(g.code, 0, g.stdout.slice(0, 300));
    assert.ok(Array.isArray(g.json.group), `${kind} returns the group step`);
    assert.match(g.json.next, new RegExp(`J ask ${kind} again`), 'the same call again, not another kind');
  }
  const ids = J('ask', 'facts').json.group.map((x) => x[0]);
  J('facts', 'merge', '--json', JSON.stringify([{ label: 'Have you ever worked at this company?', ids }]));
  const r = J('ask', 'facts');
  assert.ok(r.json.cards[0].covers, 'the card carries the full list');
  assert.match(r.json.next, /covers/, 'the model is told to say every company of covers');
});

test('an employer question that names "other" never stops an approval', () => {
  reset();
  const j = openJob(1, 'Odd Placeholder', 'Who sent you to us, a friend, an agency or other?', { type: 'multi_value_single_select', options: ['A friend', 'An agency'] });
  const r = J('ask', 'approval', '--key', j.key);
  assert.notEqual(r.code, 2, r.stdout.slice(0, 300));
  assert.equal(r.json.error, undefined);
});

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

test('saved demographic words are offered for an optional field and hold nothing', () => {
  reset();
  J('profile', 'set', JSON.stringify({ eeoText: 'Gender: woman' }));
  const j = openJob(1, 'Optional Placeholder', 'Pick one?');
  const questions = [q('First Name'), q('Email'), q('Gender', { required: false, type: 'multi_value_single_select', options: ['Woman', 'Man'] })];
  const file = path.join(process.env.TENJIN_SKILLS_DIR, 'qs.json');
  fs.writeFileSync(file, JSON.stringify(questions));
  const b = J('sheet', 'build', j.key, '--questions', file);
  assert.equal(b.code, 0, b.stdout.slice(0, 300));
  assert.deepEqual(b.json.eeoToMap, ['Gender']);
  assert.equal(b.json.eeoMissing, false, 'it holds nothing');
});

test('the free round is not due while the person has all the jobs they need waiting', () => {
  const st = freeState();
  for (let k = 0; k < 25; k++) {
    const j = mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${k + 500}`, status: 'reviewed', fit: 90, verifiedAt: new Date(NOW).toISOString() });
    st.jobs[j.key] = j;
  }
  assert.equal(ss.needOf(st, person, empty, NOW).need, 0);
  assert.equal(work.buildWorkList(st, empty, NOW, person).items.some((i) => i.reason === 'search_due'), false);
  assert.equal(work.buildWorkList(freeState(), empty, NOW, person).items.some((i) => i.reason === 'search_due'), true, 'with none waiting it is due');
});

test('J retry clears only the held line of its own job, also when two stopped jobs share a company', () => {
  reset();
  const a = openJob(1, 'Same Placeholder', 'Pick one?');
  const b = openJob(2, 'Same Placeholder', 'Pick another?');
  store.updateState((s) => {
    for (const j of [a, b]) { s.jobs[j.key].status = 'stopped'; s.held.push({ reason: 'stopped', key: j.key, detail: 'Same Placeholder: writing failed' }); }
  });
  J('retry', a.key);
  const st = store.loadState();
  assert.deepEqual(st.held.map((h) => h.key), [b.key]);
  assert.equal(st.jobs[b.key].status, 'stopped');
});
