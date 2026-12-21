// A form box that says the person did not use AI. A Yes on a form an AI filled can be false, and these forms say it can cost the job.
// Only the person's own "always" ticks it. "never" gives a required field the form's own "No" where it has one; a required box with no
// such answer is not sent. An optional one stays blank. The live forms, read 2026-12-19: Peloton 8399937 and Airbnb 8485054
// (Greenhouse), Sierra (Ashby), Twilio 8258581. Sierra's statement that the information "reflects my own experience and thinking" and
// Twilio's acknowledgment of its AI use policy never say the person did not use AI: they are an attestation and a legal term.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fieldMapOf, mkJob, runJobs, tmpHome, byLabelSheet } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const s = byLabelSheet(await import(`${S}sheet.mjs`));
const store = await import(`${S}store.mjs`);
const sends = await import('../../skills/everjobs-start/scripts/lib/sends.mjs');
const J = (...a) => runJobs(home, a);
const { plainReason } = await import(`${S}work.mjs`);
const { checkJobSheet } = await import(`${S}prepare.mjs`);
const { approvalPage } = await import(`${S}questions.mjs`);

const PELOTON = "Please indicate 'Yes' if you have read and agree to the following statement:\n\nAs an applicant for employment at Peloton, I acknowledge and agree that I have not, and I will not, use AI tools during the application and interview process for Peloton employment unless specifically asked or approved by Peloton to do so. My violation of this rule on AI tools is grounds for disqualification of my candidacy and/or disciplinary action if discovered after I have been hired.";
const AIRBNB = 'Candidate AI Usage Attestation:\n';
const SIERRA = 'Trust is one of Sierra’s values. I confirm that the information I provide is true, complete, and reflects my own experience and thinking, and I understand that an offer may be withdrawn, or employment ended, if Sierra learns otherwise.';
const TWILIO = 'By checking this box, I confirm I have read, reviewed and understood the guidelines outlined in the Candidate AI Responsible Use Policy. I affirm that all the information and materials I submit throughout my application and candidacy will reflect my own work and experience.';
const peloton = { label: PELOTON, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] };
const airbnb = { label: AIRBNB, required: true, type: 'multi_value_single_select', options: ['I agree'] };
const sierra = { label: SIERRA, required: true, type: 'checkbox' };
const twilio = { label: TWILIO, required: false, type: 'multi_value_multi_select', options: ['Acknowledge'] };
const FORM = [peloton, airbnb, sierra, twilio];
// The writer's reading of each box: Peloton's and Airbnb's say the person did not use AI; Sierra's is an attestation, Twilio's a legal term.
const READING = { [PELOTON]: 'ai_use', [AIRBNB]: 'ai_use', [SIERRA]: 'attest', [TWILIO]: 'legal' };
const writerMap = (qs = FORM) => ({ ...fieldMapOf(), ...Object.fromEntries(qs.map((q) => [store.normLabel(q.label), { source: READING[q.label] }])) });
const profile = { resumePath: '/r.pdf', places: ['Berlin'], facts: { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' } };
const terms = { ...profile, applyMode: 'auto_no_new', autoAllow: ['terms'] };
const attended = { ...profile, applyMode: 'attended' };
const said = (value) => ({ rules: [{ id: 'r1', effect: 'ai_use', value, words: `${value} tick it`, date: '2026-12-19' }] });
const NONE = { rules: [] };
const rows = (fields) => fields.map((f) => [f.label, f.value, f.src]);
const pairs = (fields) => fields.map((f) => [f.label, f.value]);

test('with no answer yet the box is never ticked, by the terms setting, the approval or an earlier yes: it asks the person; a truth statement or a policy acknowledgment is not asked as AI use', () => {
  // an earlier per-job yes to the Peloton box (J agree) is not the person's "always"
  const job = mkJob({ status: 'prepared', fieldMap: writerMap(), acks: { [store.normLabel(PELOTON)]: 'at' } });
  // Sierra's attestation is covered by the approval and asked in fill-only; Twilio's optional legal term is left blank by the terms
  // setting and asked without it
  const ai = [[PELOTON, 'ai_use'], [AIRBNB, 'ai_use']];
  for (const [p, fields, asked] of [[terms, [[SIERRA, 'checked', 'attest']], ai], [attended, [[SIERRA, 'checked', 'attest']], [...ai, [TWILIO, 'legal']]], [{ ...profile, applyMode: 'fill_only' }, [], [...ai, [SIERRA, 'attest'], [TWILIO, 'legal']]]]) {
    const sheet = s.buildSheet({ job, questions: FORM, profile: p, overlay: NONE });
    assert.deepEqual([rows(sheet.fields), sheet.unanswered.map((u) => [u.label, u.ack])], [fields, asked], p.applyMode);
    assert.equal(s.checkSheet(sheet).ok, false);
  }
});

test('"always" picks the form\'s own agreeing option; "never" picks its own decline and stops a required box that has no decline; a truth statement or a policy acknowledgment follows neither', () => {
  const job = mkJob({ status: 'prepared', fieldMap: writerMap() });
  // Sierra's attestation is ticked by the approval, as any attestation; Twilio's policy acknowledgment is asked as a legal term
  const yes = s.buildSheet({ job, questions: FORM, profile: attended, overlay: said('always') });
  assert.deepEqual([rows(yes.fields), yes.unanswered.map((u) => [u.label, u.ack])], [[[PELOTON, 'Yes', 'ai_use'], [AIRBNB, 'I agree', 'ai_use'], [SIERRA, 'checked', 'attest']], [[TWILIO, 'legal']]]);
  // "never", also under the terms setting and with an earlier yes: Peloton's list gets its own "No", and Airbnb's one "I agree", with
  // no such answer, stops the form; Sierra's attestation is ticked as before, and Twilio's optional legal term stays blank
  const never = s.buildSheet({ job: { ...job, acks: { [store.normLabel(PELOTON)]: 'at' } }, questions: FORM, profile: terms, overlay: said('never') });
  assert.deepEqual([rows(never.fields), never.unanswered, never.forbidden, never.aiUseNever], [[[PELOTON, 'No', 'ai_use'], [SIERRA, 'checked', 'attest']], [], [], [AIRBNB]]);
  assert.equal(s.checkSheet(never).ok, false);
  // without Airbnb's box the job is not held: only Peloton's box follows "never"
  const near = { ...job, sheet: s.buildSheet({ job, questions: [peloton, sierra, twilio], profile: terms, overlay: said('never') }) };
  checkJobSheet(near, null, terms);
  assert.deepEqual([rows(near.sheet.fields), near.sheet.aiUseNever, near.parked], [[[PELOTON, 'No', 'ai_use'], [SIERRA, 'checked', 'attest']], [], null]);
  // Peloton's form alone goes out with "No", and the approval page names that answer: it never says the box is ticked
  const alone = s.buildSheet({ job, questions: [peloton], profile: attended, overlay: said('never') });
  assert.equal(s.checkSheet(alone).ok, true);
  const shown = approvalPage({ ...job, company: 'Peloton', sheet: alone }).question;
  assert.ok(shown.includes('"No"') && !/tick/i.test(shown), shown);
  // a missing answer as well: the job waits for the box, because no answer lets that form go out, so the person is not asked for it first
  const mixed = { ...job, sheet: s.buildSheet({ job, questions: [airbnb, { label: 'Phone', required: true, type: 'input_text' }], profile: attended, overlay: said('never') }) };
  checkJobSheet(mixed, null, attended);
  assert.deepEqual([mixed.sheet.unanswered.map((u) => u.label), mixed.parked && mixed.parked.reasons], [['Phone'], ['ai_use_never']]);
});

test('a box only the live form shows, read as ai_use: asked with no answer, ticked with "always", declined or stopped with "never", never ticked by the terms setting', () => {
  const fresh = () => mkJob({ status: 'prepared', sheet: s.buildSheet({ job: mkJob(), questions: [], profile: terms, overlay: NONE }) });
  const live = [{ ...peloton, kind: 'ai_use' }, { ...twilio, kind: 'legal' }];
  const asked = fresh();
  assert.deepEqual(s.completeFromLive(asked, live, terms, NONE), [PELOTON]);
  assert.deepEqual([asked.sheet.fields, asked.sheet.unanswered.map((u) => [u.label, u.ack])], [[], [[PELOTON, 'ai_use']]]);
  const always = fresh();
  assert.deepEqual(s.completeFromLive(always, live, terms, said('always')), []);
  assert.deepEqual(rows(always.sheet.fields), [[PELOTON, 'Yes', 'ai_use']], 'Twilio\'s optional live box is not on the sheet: it stays blank');
  const never = fresh();
  assert.deepEqual(s.completeFromLive(never, [...live, { ...airbnb, kind: 'ai_use' }], terms, said('never')), []);
  assert.deepEqual([rows(never.sheet.fields), never.sheet.forbidden, never.sheet.aiUseNever], [[[PELOTON, 'No', 'ai_use']], [], [AIRBNB]]);
  // a sheet built again from the live file keeps Peloton's reading: still asked, never asked as a legal term (Twilio's box is one)
  const rebuilt = s.buildSheet({ job: mkJob({ status: 'prepared' }), questions: live, profile: terms, overlay: NONE });
  assert.deepEqual([rebuilt.fields, rebuilt.unanswered.map((u) => [u.label, u.ack])], [[], [[PELOTON, 'ai_use'], [TWILIO, 'legal']]]);
});

test('the first form that requires it asks once, in the form\'s own answers; the answer is kept in the person\'s words for every form, takes effect on ready sheets and can change', () => {
  const questions = [{ label: 'Email', required: true, type: 'input_text' }, peloton];
  const job = mkJob({ key: 'https://boards.greenhouse.io/peloton/jobs/8399937', company: 'Peloton', status: 'prepared', questions, fieldMap: writerMap([peloton]) });
  const other = mkJob({ key: 'https://boards.greenhouse.io/airbnb/jobs/8485054', company: 'Airbnb', status: 'prepared', questions: [airbnb], fieldMap: writerMap([airbnb]) });
  store.updateState((st) => { Object.assign(st, store.emptyState()); for (const j of [job, other]) st.jobs[j.key] = { ...j, sheet: { ...s.buildSheet({ job: j, questions: j.questions, profile: attended, overlay: NONE }), passed: false } }; });
  fs.writeFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), JSON.stringify(attended));
  const aiPage = (j) => {
    const card = J('ask', 'approval', '--key', j.key).json;
    assert.equal(card.step, 'facts first');
    return card.questions.find((x) => x.header === 'AI use');
  };
  // a Yes/No list offers the form's own two answers; a box with one answer offers to tick it or leave it blank
  const page = aiPage(job);
  assert.deepEqual(page.options.map((o) => o.label), ['Answer "Yes"', 'Answer "No"', 'Skip this job']);
  assert.ok(page.question.includes(PELOTON.trim()), 'the person reads the form\'s own words');
  assert.deepEqual(aiPage(other).options.map((o) => o.label), ['Tick it', 'Leave it blank', 'Skip this job']);
  const sheetNow = (j) => store.loadState().jobs[j.key].sheet;
  const ai = (j) => rows(sheetNow(j).fields.filter((f) => f.src === 'ai_use'));
  const held = (j) => (store.loadState().jobs[j.key].parked || { reasons: [] }).reasons;
  // 'Answer "Yes"' is "always": kept with the person's words, and every ready sheet takes the form's own yes
  const always = J('rules', 'add', '--effect', 'ai_use', '--value', 'always', '--from-choice', 'Answer "Yes"');
  assert.equal(always.code, 0, always.stdout);
  assert.deepEqual([ai(job), ai(other)], [[[PELOTON, 'Yes', 'ai_use']], [[AIRBNB, 'I agree', 'ai_use']]]);
  // a change by talking replaces it and keeps the old words: Peloton's form answers its own "No" and goes on; Airbnb's box has no
  // such answer, so that job waits for the person, who can apply there themselves
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I did not use AI').code, 0);
  const rules = J('rules').json.filter((r) => r.effect === 'ai_use');
  assert.deepEqual(rules.map((r) => [r.value, r.words, r.history.map((h) => h.words)]), [['never', 'never say I did not use AI', ['Answer "Yes"']]]);
  assert.deepEqual([ai(job), held(job)], [[[PELOTON, 'No', 'ai_use']], []]);
  assert.deepEqual([ai(other), sheetNow(other).forbidden, sheetNow(other).aiUseNever, held(other)], [[], [], [AIRBNB], ['ai_use_never']]);
  // the reason the person reads names their own choice, not a field never filled
  assert.ok(![plainReason('forbidden_field'), 'ai use never'].includes(plainReason('ai_use_never')), 'its own phrase, not the one for a field never filled');
  // "always" again lifts the hold
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'always', '--words', 'tick it after all').code, 0);
  assert.deepEqual([ai(other), held(other)], [[[AIRBNB, 'I agree', 'ai_use']], []]);
  // the choice taken back: both ready sheets ask again
  assert.equal(J('rules', 'remove', J('rules').json.find((r) => r.effect === 'ai_use').id).code, 0);
  assert.deepEqual([job, other].map((j) => [ai(j), sheetNow(j).unanswered.map((u) => u.ack)]), [[[], ['ai_use']], [[], ['ai_use']]]);
  // only the two choices are kept
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'yes', '--words', 'yes').code, 2);
});

test('the live check asks the AI use question in the person\'s turn, and holds the job with no question in a turn the watcher woke', () => {
  const job = mkJob({ key: 'https://boards.greenhouse.io/airbnb/jobs/8485054', company: 'Airbnb', status: 'prepared', questions: [], fieldMap: fieldMapOf() });
  const seed = () => store.updateState((st) => { Object.assign(st, store.emptyState()); st.jobs[job.key] = { ...job, sheet: { ...s.buildSheet({ job, questions: [], profile: attended, overlay: NONE }), passed: false } }; });
  fs.writeFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), JSON.stringify(attended));
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  const live = path.join(home, 'live-airbnb.json');
  fs.writeFileSync(live, JSON.stringify([{ ...airbnb, kind: 'ai_use' }]));
  seed();
  const here = J('sheet', 'check', job.key, '--live', live);
  assert.equal(here.json.held, 'needs_facts', here.stdout);
  assert.deepEqual(here.json.ask.questions.map((x) => [x.header, x.options.map((o) => o.label)]), [['AI use', ['Tick it', 'Leave it blank', 'Skip this job']]]);
  seed();
  const woken = J('sheet', 'check', job.key, '--live', live, '--unattended');
  assert.deepEqual([woken.json.held, woken.json.ask], ['needs_facts', undefined]);
  assert.equal(store.loadState().jobs[job.key].sheet.fields.length, 0, 'nothing is ticked');
  // the held job's next step asks it with J ask approval: in a woken turn that asks nothing either
  const later = J('ask', 'approval', '--key', job.key, '--unattended');
  assert.deepEqual([later.code, later.json.questions], [4, undefined], later.stdout);
});

// A fresh state holding these jobs, the profile, and no rules: the CLI tests below share one home.
const DIR = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const reset = (jobs, p) => {
  fs.mkdirSync(DIR(), { recursive: true });
  fs.rmSync(path.join(DIR(), 'rules.json'), { force: true });
  fs.writeFileSync(path.join(DIR(), 'profile.json'), JSON.stringify(p));
  store.updateState((st) => { Object.assign(st, store.emptyState()); for (const j of jobs) st.jobs[j.key] = j; });
};
const file = (name, data) => { const f = path.join(home, name); fs.writeFileSync(f, JSON.stringify(data)); return f; };
const aiRules = () => J('rules').json.filter((r) => r.effect === 'ai_use').map((r) => r.value);

test('a pick from the AI use card saves the choice the person picked: a value that reverses it, "Skip this job", or a label no card offers saves nothing', () => {
  const jobs = [peloton, airbnb].map((q, i) => {
    const j = mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i + 10}`, company: ['Peloton', 'Airbnb'][i], status: 'prepared', questions: [q], fieldMap: writerMap([q]) });
    return { ...j, sheet: { ...s.buildSheet({ job: j, questions: [q], profile: attended, overlay: NONE }), passed: false } };
  });
  reset(jobs, attended);
  const pick = (value, label) => J('rules', 'add', '--effect', 'ai_use', '--value', value, '--from-choice', label).code;
  for (const [value, label] of [['always', 'Answer "No"'], ['never', 'Answer "Yes"'], ['never', 'Tick it'], ['always', 'Leave it blank'], ['always', 'Skip this job'], ['never', 'Skip this job'], ['always', 'Answer "Maybe"']]) {
    assert.equal(pick(value, label), 2, `${label} with --value ${value}`);
  }
  assert.deepEqual(aiRules(), [], 'no choice is saved');
  assert.deepEqual(jobs.map((j) => store.loadState().jobs[j.key].sheet.fields), [[], []], 'nothing is ticked');
  // the pick as the person made it is saved
  assert.equal(pick('never', 'Answer "No"'), 0);
  assert.deepEqual([aiRules(), rows(store.loadState().jobs[jobs[0].key].sheet.fields)], [['never'], [[PELOTON, 'No', 'ai_use']]]);
});

test('a box the live read calls ai_use follows the person\'s choice, also when the sheet held it as a legal term with "Yes": the browser gets the new answer and the read-back refuses the old one', () => {
  const key = 'https://boards.greenhouse.io/peloton/jobs/8399937';
  // a sheet prepared before ai_use, which read Peloton's box as a legal term: the terms setting ticked it "Yes"
  const old = mkJob({ key, company: 'Peloton', status: 'apply_ready', questions: [peloton], fieldMap: { ...fieldMapOf(), [store.normLabel(PELOTON)]: { source: 'legal' } } });
  const oldSheet = { ...s.buildSheet({ job: old, questions: [peloton], profile: terms, overlay: NONE }), passed: true };
  assert.deepEqual(rows(oldSheet.fields), [[PELOTON, 'Yes', 'legal']]);
  // a posting that does not list the box: the first live read calls it a legal term, and the terms setting ticks it
  const bare = mkJob({ key, company: 'Peloton', status: 'apply_ready', questions: [] });
  const bareSheet = { ...s.buildSheet({ job: bare, questions: [], profile: terms, overlay: NONE }), passed: true };
  const asAi = file('live-peloton-ai.json', [{ ...peloton, kind: 'ai_use' }]);
  const readBack = (value) => { const { sheet } = store.loadState().jobs[key]; return sends.readBack(sheet, [{ ...sheet.fields[0], value }]).ok; };
  // the same first read with no terms setting asks the box as a legal term: the corrected read no longer waits for that yes
  for (const [seed, p] of [[{ ...old, sheet: oldSheet }, terms], [{ ...bare, sheet: bareSheet }, terms], [{ ...bare, sheet: bareSheet }, attended]]) {
    reset([seed], p);
    assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I did not use AI').code, 0);
    if (!seed.questions.length) {
      const first = J('sheet', 'check', key, '--live', file('live-peloton-legal.json', [{ ...peloton, kind: 'legal' }]));
      if (p === terms) assert.deepEqual([first.code, pairs(first.json.alsoFill)], [0, [[PELOTON, 'Yes']]], first.stdout);
      else assert.deepEqual([first.json.held, first.json.ask.questions.map((x) => x.header)], ['needs_facts', ['Terms']], first.stdout);
    }
    const fixed = J('sheet', 'check', key, '--live', asAi);
    assert.equal(fixed.code, 0, fixed.stdout);
    assert.deepEqual(pairs(fixed.json.alsoFill), [[PELOTON, 'No']], 'the browser fills the form\'s own "No"');
    assert.deepEqual(rows(store.loadState().jobs[key].sheet.fields), [[PELOTON, 'No', 'ai_use']]);
    assert.equal(readBack('Yes'), false, 'the old "Yes" on the page does not pass');
    assert.equal(readBack('No'), true);
  }
});

test('the live read\'s ai_use reading outlasts a rebuild: the pick, a rule for another company, and a later read that names no kind or calls the box legal keep the form\'s own "No"', () => {
  const key = 'https://boards.greenhouse.io/peloton/jobs/8399937';
  // a sheet prepared before ai_use, which read Peloton's box as a legal term: the terms setting ticked it "Yes"
  const old = mkJob({ key, company: 'Peloton', status: 'apply_ready', questions: [peloton], fieldMap: { ...fieldMapOf(), [store.normLabel(PELOTON)]: { source: 'legal' } } });
  const seed = () => reset([{ ...old, sheet: { ...s.buildSheet({ job: old, questions: [peloton], profile: terms, overlay: NONE }), passed: true } }], terms);
  const asAi = file('live-peloton-ai.json', [{ ...peloton, kind: 'ai_use' }]);
  const box = () => rows(store.loadState().jobs[key].sheet.fields);
  const readBack = (value) => { const { sheet } = store.loadState().jobs[key]; return sends.readBack(sheet, [{ ...sheet.fields[0], value }]).ok; };
  // the live read calls the box ai_use and asks; the person picks the form's "No", and the pick rebuilds every ready sheet
  seed();
  const card = J('sheet', 'check', key, '--live', asAi);
  assert.deepEqual(card.json.ask.questions.map((x) => x.header), ['AI use'], card.stdout);
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--from-choice', 'Answer "No"').code, 0);
  const picked = box();
  // the next read names no kind for a field the posting lists (apply.md, Pass 1)
  const plain = J('sheet', 'check', key, '--live', file('live-peloton-plain.json', [peloton]));
  const nextRead = [plain.code, box(), readBack('Yes'), readBack('No')];
  // "never" said in chat and the live read corrects the sheet; then a fill_only rule for another company rebuilds every ready sheet
  seed();
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I did not use AI').code, 0);
  assert.equal(J('sheet', 'check', key, '--live', asAi).code, 0);
  assert.equal(J('rules', 'add', '--effect', 'fill_only', '--value', 'Globex', '--words', 'I submit Globex myself').code, 0);
  const otherRule = [box(), readBack('Yes')];
  // a box the posting does not list: the first read calls it legal, the next ai_use; the Globex rule rebuilds the sheet, which keeps the
  // box, and the read after calls it legal again, or names no kind
  const bare = mkJob({ key, company: 'Peloton', status: 'apply_ready', questions: [] });
  const laterRead = [{ ...peloton, kind: 'legal' }, peloton].map((again) => {
    reset([{ ...bare, sheet: { ...s.buildSheet({ job: bare, questions: [], profile: terms, overlay: NONE }), passed: true } }], terms);
    assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I did not use AI').code, 0);
    assert.equal(J('sheet', 'check', key, '--live', file('live-peloton-legal.json', [{ ...peloton, kind: 'legal' }])).code, 0);
    assert.equal(J('sheet', 'check', key, '--live', asAi).code, 0);
    assert.equal(J('rules', 'add', '--effect', 'fill_only', '--value', 'Globex', '--words', 'I submit Globex myself').code, 0);
    const r = J('sheet', 'check', key, '--live', file('live-peloton-again.json', [again]));
    return [r.code, box(), readBack('Yes')];
  });
  const no = [[PELOTON, 'No', 'ai_use']];
  assert.deepEqual({ picked, nextRead, otherRule, laterRead }, { picked: no, nextRead: [0, no, false, true], otherRule: [no, false], laterRead: [[0, no, false], [0, no, false]] });
});

test('with "never", a required box with no decline holds the live check before any other question: it asks neither a missing answer nor the terms', () => {
  const key = 'https://boards.greenhouse.io/airbnb/jobs/8485054';
  const job = mkJob({ key, company: 'Airbnb', status: 'apply_ready', questions: [] });
  reset([{ ...job, sheet: { ...s.buildSheet({ job, questions: [], profile: attended, overlay: NONE }), passed: true } }], attended);
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I did not use AI').code, 0);
  const live = file('live-airbnb-mixed.json', [{ ...airbnb, kind: 'ai_use' }, { label: 'Phone', required: true, type: 'input_text' }, { label: 'I agree to the Airbnb privacy policy', required: true, type: 'checkbox', kind: 'legal' }]);
  const r = J('sheet', 'check', key, '--live', live);
  assert.equal(r.code, 4, r.stdout);
  assert.deepEqual([r.json.held, r.json.ask], ['ai_use_never', undefined], r.stdout);
  assert.deepEqual(store.loadState().jobs[key].parked.reasons, ['ai_use_never']);
  // the same form read again names the box once
  assert.equal(J('sheet', 'check', key, '--live', live).json.held, 'ai_use_never');
  assert.deepEqual(store.loadState().jobs[key].sheet.aiUseNever, [AIRBNB]);
  // a turn the watcher woke holds it too, and is not told to skip the job or change the person's choice
  const woken = J('sheet', 'check', key, '--live', live, '--unattended');
  assert.deepEqual([woken.json.held, woken.json.ask], ['ai_use_never', undefined], woken.stdout);
  assert.doesNotMatch(woken.json.next, /--skip|rules add/);
});
