import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX, byLabelSheet, fixture, idOf, mkJob, partId, runJobs, tmpHome, writerReads } from './helpers/env.mjs';

// Real Greenhouse forms (questions=true, trimmed) through the sheet: what a live form needs the person for, and what it does not.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const sheet = byLabelSheet(await import(`${S}sheet.mjs`));
const prep = await import(`${S}prepare.mjs`);
const J = (...a) => runJobs(home, a);
const FORM = path.join(FIX, 'greenhouse-real-forms.json');
const questions = () => sheet.parseGreenhouseQuestions(fixture('greenhouse-real-forms.json'));
const reset = () => {
  for (const f of ['profile.json', 'answers.json']) fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  J('profile', 'set', JSON.stringify({ places: ['Toronto'], eeoText: 'I am a woman. Decline anything else.', facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test' } }));
};

test('a demographic question keeps its own options, so an answer that is not one of them is refused', () => {
  reset();
  const sex = questions().find((q) => q.label === 'Please identify your sex.');
  assert.deepEqual(sex.options, ['Female', 'Male', 'Other', 'I don\'t wish to answer']);
  const j = mkJob({ key: 'https://boards.greenhouse.io/asana/jobs/1', status: 'prepared', company: 'Asana', city: 'Vancouver', region: 'BC' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  assert.equal(J('sheet', 'build', j.key, '--questions', FORM).code, 0);
  assert.equal(J('eeo', 'answer', j.key, 'Please identify your sex.', 'Woman').code, 2, 'not one of the form\'s options');
  assert.equal(J('eeo', 'answer', j.key, 'Please identify your sex.', 'Female').code, 0);
  { const g = store.loadState().jobs[j.key]; assert.equal(g.eeoAnswers[idOf(g, 'Please identify your sex.')], 'Female'); }
});

// The audit's writer marked every legal and demographic question private; code routes them by group and label before that mark.
const { normLabel } = store;
const PROFILE = { places: ['Toronto'], eeoText: 'I am a woman. Decline anything else.', facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test', location: 'Toronto, Ontario, Canada' } };
const mapAll = (qs, source) => Object.fromEntries(qs.map((q) => [normLabel(q.label), { ...(source === 'none' ? {} : { is: source }), from: 'ask' }]));
const built = (qs, over = {}) => sheet.buildSheet({ job: mkJob({ key: 'https://boards.greenhouse.io/x/jobs/9', status: 'prepared', city: 'Toronto', form: mapAll(qs, 'private'), ...over }), questions: qs, profile: PROFILE });

test('a question that names a bank is not a bank detail; a bank account number still stops', () => {
  const capitalOne = questions().find((q) => /Capital One Bank/.test(q.label));
  const s = built([capitalOne], { form: mapAll([capitalOne], 'none') });
  assert.deepEqual(s.forbidden, []);
  assert.deepEqual(s.unanswered.map((u) => [u.ask, u.options]), [[true, ['Yes', 'No']]], 'asked as a choice');
  assert.deepEqual(built([{ label: 'Bank account number', required: true, type: 'input_text' }]).forbidden, ['Bank account number']);
});

test('at the live check an optional field the sheet leaves empty, or an optional bank or ID field, stays empty; a required one stops', () => {
  const qs = questions().filter((q) => /^(First Name|Last Name|Email)$/.test(q.label) || /reasonable accommodation/.test(q.label));
  const s = built(qs);
  assert.equal(s.fields.some((f) => /reasonable accommodation/.test(f.label)), false, 'left empty');
  const live = [...qs, { label: 'Additional Information', required: false }, { label: 'Passport number', required: false }].map((q) => ({ label: q.label, required: q.required }));
  assert.equal(sheet.checkSheet(s, live).ok, true, sheet.checkSheet(s, live).problems.join());
  const base = live.filter((f) => f.required);
  assert.match(sheet.checkSheet(s, [...base, { label: 'Additional Information', required: true }]).problems.join(), /required field the sheet lacks: Additional Information/);
  assert.match(sheet.checkSheet(s, [...base, { label: 'Passport number', required: true }]).problems.join(), /asks for Passport number/);
});

// The writer returns null for a required field that needs a fact the profile lacks. The person is asked; the job does not stop.
const { readProfile } = await import(`${S}profile.mjs`);
const ZIP = 'What is the zip code of your primary residence?';
function zipJob() {
  reset();
  const form = fixture('greenhouse-real-forms.json');
  const qs = sheet.parseGreenhouseQuestions({ questions: form.questions.filter((q) => /^(First Name|Last Name|Email)$/.test(q.label) || q.label === ZIP) });
  const j = mkJob({ key: 'https://boards.greenhouse.io/samsara/jobs/3', status: 'shortlisted', company: 'Samsara', city: 'Toronto', region: 'ON', questions: qs, form: {}});
  store.updateState((s) => { s.jobs[j.key] = j; });
  return j;
}

test('a required field the writer cannot answer (a zip code) is asked of the person, and the answer fills it; the job never stops', () => {
  const j = zipJob();
  const res = store.updateState((s) => prep.applyForms(s, { [j.key]: { [ZIP]: { from: 'ask' } } }, readProfile(), [{ key: j.key, saw: {}, fields: s.jobs[j.key].questions }]));
  assert.equal(res.written, 1);
  const st = store.loadState();
  assert.equal(st.jobs[j.key].status, 'prepared');
  assert.deepEqual(st.held, []);
  assert.deepEqual(st.jobs[j.key].sheet.unanswered.map((u) => [u.label, u.ask]), [[ZIP, true]]);
  assert.equal(prep.needsWriter(st.jobs[j.key].sheet), false, 'not sent back to the writer');
  const asked = J('ask', 'facts').json;
  assert.equal(asked.count, 1);
  assert.match(asked.cards[0].questions[0].question, /zip code of your primary residence\? Samsara/);
  assert.equal(J('facts', 'answer', asked.cards[0].ids[0], 'M5V 2T6').code, 0);
  const after = store.loadState().jobs[j.key].sheet;
  assert.equal(after.fields.find((f) => f.label === ZIP).value, 'M5V 2T6');
  assert.equal(after.passed, true);
});

test('no phone is saved: a required one is asked of the person, an optional one stays empty, and neither they nor an empty optional website ever send the form to the writer', async () => {
  for (const required of [true, false]) {
    reset();
    const qs = sheet.parseGreenhouseQuestions({ questions: [['First Name', 'first_name'], ['Email', 'email'], ['Phone', 'phone', required]].map(([label, name, must = true]) => ({ label, required: must, fields: [{ name, type: 'input_text' }] })) });
    const j = mkJob({ key: 'https://boards.greenhouse.io/samsara/jobs/4', status: 'shortlisted', company: 'Samsara', mark: 'fit', fit: 90, action: 'send', questions: qs, form: {} });
    // a second form that the writer read before: it said that the optional field asks for a website, which is not saved
    const read = mkJob({ key: 'https://boards.greenhouse.io/samsara/jobs/5', status: 'apply_ready', company: 'Samsara', mark: 'fit', fit: 90, action: 'send', questions: [...qs.filter((q) => q.id !== 'phone'), { id: 'site', label: 'Website', required: false, type: 'input_text' }], form: { site: { is: 'website', from: 'ask' } } });
    read.readFrom = sheet.restsOn(read, readProfile());
    store.updateState((s) => { s.jobs[j.key] = j; s.jobs[read.key] = read; });
    assert.equal(J('sheet', 'build', read.key, '--questions', (() => { const f = path.join(home, 'site.json'); fs.writeFileSync(f, JSON.stringify(read.questions)); return f; })()).code, 0);
    for (let n = 0; n < 2; n++) { await prep.prepareInCode({ fetch: null, profile: readProfile() }); J('work'); }
    const [now, before] = [j, read].map((x) => store.loadState().jobs[x.key]);
    assert.deepEqual([now.status, Boolean(now.needsWriting), now.sheet.unanswered.map((u) => u.label)], required ? ['prepared', false, ['Phone']] : ['apply_ready', false, []]);
    assert.deepEqual([Boolean(before.needsWriting), before.sheet.unanswered, before.sheet.unmapped], [false, [], []]);
    if (required) assert.match(J('ask', 'facts').json.cards[0].questions[0].question, /Phone/i);
  }
});

test('a job whose writer answer never reads is never stopped: it stays due, the next round\'s writer call takes it, and the report says why', async () => {
  const work = await import(`${S}work.mjs`);
  const report = await import(`${S}report.mjs`);
  const j = zipJob();
  await prep.prepareInCode({ fetch: null, profile: readProfile() });
  const qf = path.join(home, 'zip-qs.json');
  const bad = path.join(home, 'zip-bad.txt');
  fs.writeFileSync(qf, JSON.stringify(j.questions));
  fs.writeFileSync(bad, 'I cannot answer this.');
  for (let n = 0; n < 3; n++) {
    assert.notEqual(J('write-result', j.key, '--questions', qf, '--result', bad).code, 0);
    assert.notEqual(J('write-result', '--round', '--result', bad, ...partId(home, { prompt: true })).code, 0);
  }
  const st = store.loadState();
  assert.deepEqual([st.jobs[j.key].status, st.jobs[j.key].needsWriting, st.held], ['shortlisted', true, []], 'still due, nothing held');
  const list = work.buildWorkList(st, { rules: [], lessons: [] }, Date.now(), readProfile());
  assert.equal(list.items.find((i) => i.key === j.key).reason, 'prepare_due');
  assert.equal(list.inventory.some((i) => i.key === j.key && i.stopped), false);
  assert.match(writerReads(J('write-prompt', '--round').json), /samsara\/jobs\/3/, 'the next round\'s writer call takes it');
  assert.match(report.renderReport(st, { rules: [], lessons: [] }, { profile: readProfile(), short: true }), /Samsara.*\| being prepared: its answers are not written yet/);
});
