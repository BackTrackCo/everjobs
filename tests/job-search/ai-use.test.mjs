// A form box that says the person did not use AI. A Yes on a form an AI filled can be false, and these forms say it can cost the job.
// Only the person's own "always" ticks it. "never" gives a required field the form's own "No" where it has one; a required box with no
// such answer is not sent. An optional one stays blank. The live forms, read 2026-12-19: Peloton 8399937 and Airbnb 8485054
// (Greenhouse), Sierra (Ashby), Twilio 8258581. Sierra's statement that the information "reflects my own experience and thinking" and
// Twilio's acknowledgment of its AI use policy never say the person did not use AI: they are an attestation and a legal term.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formRead, mkJob, runJobs, tmpHome, byLabelSheet } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const s = byLabelSheet(await import(`${S}sheet.mjs`));
const store = await import(`${S}store.mjs`);
const J = (...a) => runJobs(home, a);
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
const writerMap = (qs = FORM) => ({ ...formRead(), ...Object.fromEntries(qs.map((q) => [store.normLabel(q.label), { is: READING[q.label], ...(q.options?.includes('Yes') ? { agree: 'Yes' } : {}) }])) });
const profile = { resumePath: '/r.pdf', places: ['Berlin'], facts: { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' } };
const terms = { ...profile, applyMode: 'auto_no_new', autoAllow: ['terms'] };
const attended = { ...profile, applyMode: 'attended' };
const said = (value) => ({ rules: [{ id: 'r1', effect: 'ai_use', value, words: `${value} tick it`, date: '2026-12-19' }] });
const NONE = { rules: [] };
const rows = (fields) => fields.map((f) => [f.label, f.value, f.src]);

test('with no answer yet the box is never ticked, by the terms setting, the approval or an earlier yes: it asks the person; a truth statement or a policy acknowledgment is not asked as AI use', () => {
  // an earlier per-job yes to the Peloton box (J agree) is not the person's "always"
  const job = mkJob({ status: 'prepared', form: writerMap(), acks: { [store.normLabel(PELOTON)]: 'at' } });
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
  const job = mkJob({ status: 'prepared', form: writerMap() });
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
    const j = mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i + 10}`, company: ['Peloton', 'Airbnb'][i], status: 'prepared', questions: [q], form: writerMap([q]) });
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

test('the live read\'s ai_use reading outlasts a rebuild: the pick, a rule for another company, and a later read that names no kind or calls the box legal keep the form\'s own "No"', () => {
  const key = 'https://boards.greenhouse.io/peloton/jobs/8399937';
  // a sheet prepared before ai_use, which read Peloton's box as a legal term: the terms setting ticked it "Yes"
  const old = mkJob({ key, company: 'Peloton', status: 'apply_ready', questions: [peloton], form: { ...formRead(), [store.normLabel(PELOTON)]: { is: 'legal', agree: 'Yes' } } });
  const seed = () => reset([{ ...old, sheet: { ...s.buildSheet({ job: old, questions: [peloton], profile: terms, overlay: NONE }), passed: true } }], terms);
  const asAi = file('live-peloton-ai.json', [{ ...peloton, kind: 'ai_use' }]);
  const box = () => rows(store.loadState().jobs[key].sheet.fields);
  // the live read calls the box ai_use and asks; the person picks the form's "No", and the pick rebuilds every ready sheet
  seed();
  const card = J('sheet', 'check', key, '--live', asAi);
  assert.deepEqual(card.json.ask.questions.map((x) => x.header), ['AI use'], card.stdout);
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--from-choice', 'Answer "No"').code, 0);
  const picked = box();
  // the next read names no kind for a field the posting lists (fill.md, "Read the form")
  const plain = J('sheet', 'check', key, '--live', file('live-peloton-plain.json', [peloton]));
  const nextRead = [plain.code, box()];
  // "never" said in chat and the live read corrects the sheet; then a fill_only rule for another company rebuilds every ready sheet
  seed();
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I did not use AI').code, 0);
  assert.equal(J('sheet', 'check', key, '--live', asAi).code, 0);
  assert.equal(J('rules', 'add', '--effect', 'fill_only', '--value', 'Globex', '--words', 'I submit Globex myself').code, 0);
  const otherRule = box();
  // a box the posting does not list: the first read calls it legal, the next ai_use; the Globex rule rebuilds the sheet, which keeps the
  // box, and the read after calls it legal again, or names no kind
  const bare = mkJob({ key, company: 'Peloton', status: 'apply_ready', questions: [] });
  const named = { ...peloton, kind: 'legal', agree: 'Yes' };
  const laterRead = [named, peloton].map((again) => {
    reset([{ ...bare, sheet: { ...s.buildSheet({ job: bare, questions: [], profile: terms, overlay: NONE }), passed: true } }], terms);
    assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I did not use AI').code, 0);
    assert.equal(J('sheet', 'check', key, '--live', file('live-peloton-legal.json', [named])).code, 0);
    assert.equal(J('sheet', 'check', key, '--live', asAi).code, 0);
    assert.equal(J('rules', 'add', '--effect', 'fill_only', '--value', 'Globex', '--words', 'I submit Globex myself').code, 0);
    const r = J('sheet', 'check', key, '--live', file('live-peloton-again.json', [again]));
    return [r.code, box()];
  });
  const no = [[PELOTON, 'No', 'ai_use']];
  assert.deepEqual({ picked, nextRead, otherRule, laterRead }, { picked: no, nextRead: [0, no], otherRule: no, laterRead: [[0, no], [0, no]] });
});
