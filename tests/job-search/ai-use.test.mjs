// A form box that says the person did not use AI, or that the application is all their own work. A Yes on a form an AI filled can be
// false, and these forms say it can cost the job. Only the person's own "always" ticks it; with "never" or no answer it stays blank, and a
// form that requires it is not sent. The live forms, read 2026-12-19: Peloton 8399937 and Airbnb 8485054 (Greenhouse), Sierra (Ashby),
// Twilio 8258581. Sierra's never says "AI", so no word list finds it: the writer's reading names the box.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fieldMapOf, mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const s = await import(`${S}sheet.mjs`);
const store = await import(`${S}store.mjs`);
const J = (...a) => runJobs(home, a);
const { plainReason } = await import(`${S}work.mjs`);
const { checkJobSheet } = await import(`${S}prepare.mjs`);

const PELOTON = "Please indicate 'Yes' if you have read and agree to the following statement:\n\nAs an applicant for employment at Peloton, I acknowledge and agree that I have not, and I will not, use AI tools during the application and interview process for Peloton employment unless specifically asked or approved by Peloton to do so. My violation of this rule on AI tools is grounds for disqualification of my candidacy and/or disciplinary action if discovered after I have been hired.";
const AIRBNB = 'Candidate AI Usage Attestation:\n';
const SIERRA = 'Trust is one of Sierra’s values. I confirm that the information I provide is true, complete, and reflects my own experience and thinking, and I understand that an offer may be withdrawn, or employment ended, if Sierra learns otherwise.';
const TWILIO = 'By checking this box, I confirm I have read, reviewed and understood the guidelines outlined in the Candidate AI Responsible Use Policy. I affirm that all the information and materials I submit throughout my application and candidacy will reflect my own work and experience.';
const peloton = { label: PELOTON, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] };
const airbnb = { label: AIRBNB, required: true, type: 'multi_value_single_select', options: ['I agree'] };
const sierra = { label: SIERRA, required: true, type: 'checkbox' };
const twilio = { label: TWILIO, required: false, type: 'multi_value_multi_select', options: ['Acknowledge'] };
const FORM = [peloton, airbnb, sierra, twilio];
// The writer's reading of each box: ai_use.
const aiMap = (qs = FORM) => ({ ...fieldMapOf(), ...Object.fromEntries(qs.map((q) => [store.normLabel(q.label), { source: 'ai_use' }])) });
const profile = { resumePath: '/r.pdf', places: ['Berlin'], facts: { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' } };
const terms = { ...profile, applyMode: 'auto_no_new', autoAllow: ['terms'] };
const attended = { ...profile, applyMode: 'attended' };
const said = (value) => ({ rules: [{ id: 'r1', effect: 'ai_use', value, words: `${value} tick it`, date: '2026-12-19' }] });
const NONE = { rules: [] };
const rows = (fields) => fields.map((f) => [f.label, f.value, f.src]);

test('with no answer yet the box is never ticked, by the terms setting, the approval or an earlier yes: a required one asks the person, an optional one stays blank', () => {
  // an earlier per-job yes to the Peloton box (J agree) is not the person's "always"
  const job = mkJob({ status: 'prepared', fieldMap: aiMap(), acks: { [store.normLabel(PELOTON)]: 'at' } });
  for (const p of [terms, attended, { ...profile, applyMode: 'fill_only' }]) {
    const sheet = s.buildSheet({ job, questions: FORM, profile: p, overlay: NONE });
    assert.deepEqual(sheet.fields, [], p.applyMode);
    assert.deepEqual(sheet.unanswered.map((u) => [u.label, u.ack]), [[PELOTON, 'ai_use'], [AIRBNB, 'ai_use'], [SIERRA, 'ai_use']], p.applyMode);
    assert.equal(s.checkSheet(sheet).ok, false);
  }
});

test('"always" ticks the form\'s own agreeing option; "never" leaves an optional box blank and stops a form that requires one', () => {
  const job = mkJob({ status: 'prepared', fieldMap: aiMap() });
  const yes = s.buildSheet({ job, questions: FORM, profile: attended, overlay: said('always') });
  assert.deepEqual(rows(yes.fields), [[PELOTON, 'Yes', 'ai_use'], [AIRBNB, 'I agree', 'ai_use'], [SIERRA, 'checked', 'ai_use'], [TWILIO, 'Acknowledge', 'ai_use']]);
  assert.equal(s.checkSheet(yes).ok, true);
  // "never", also under the terms setting and with an earlier yes: nothing is ticked and nothing claims no AI was used ("No" is never picked)
  const never = s.buildSheet({ job: { ...job, acks: { [store.normLabel(PELOTON)]: 'at' } }, questions: FORM, profile: terms, overlay: said('never') });
  assert.deepEqual([never.fields, never.unanswered, never.forbidden, never.aiUseNever], [[], [], [], [PELOTON, AIRBNB, SIERRA]]);
  assert.equal(s.checkSheet(never).ok, false);
  // a missing answer as well: the job waits for the box, because no answer lets that form go out, so the person is not asked for it first
  const mixed = { ...job, sheet: s.buildSheet({ job, questions: [peloton, { label: 'Phone', required: true, type: 'input_text' }], profile: attended, overlay: said('never') }) };
  checkJobSheet(mixed, null, attended);
  assert.deepEqual([mixed.sheet.unanswered.map((u) => u.label), mixed.parked && mixed.parked.reasons], [['Phone'], ['ai_use_never']]);
});

test('a box only the live form shows, read as ai_use: asked with no answer, ticked with "always", the form stopped with "never", never ticked by the terms setting', () => {
  const fresh = () => mkJob({ status: 'prepared', sheet: s.buildSheet({ job: mkJob(), questions: [], profile: terms, overlay: NONE }) });
  const live = [{ ...peloton, kind: 'ai_use' }, { ...twilio, kind: 'ai_use' }];
  const asked = fresh();
  assert.deepEqual(s.completeFromLive(asked, live, terms, NONE), [PELOTON]);
  assert.deepEqual([asked.sheet.fields, asked.sheet.unanswered.map((u) => [u.label, u.ack])], [[], [[PELOTON, 'ai_use']]]);
  const always = fresh();
  assert.deepEqual(s.completeFromLive(always, live, terms, said('always')), []);
  assert.deepEqual(rows(always.sheet.fields), [[PELOTON, 'Yes', 'ai_use']], 'the optional live box is not on the sheet: it stays blank');
  const never = fresh();
  assert.deepEqual(s.completeFromLive(never, live, terms, said('never')), []);
  assert.deepEqual([never.sheet.fields, never.sheet.forbidden, never.sheet.aiUseNever], [[], [], [PELOTON]]);
  // a sheet built again from the live file keeps the reading: still asked, never asked as a legal term
  const rebuilt = s.buildSheet({ job: mkJob({ status: 'prepared' }), questions: live, profile: terms, overlay: NONE });
  assert.deepEqual([rebuilt.fields, rebuilt.unanswered.map((u) => [u.label, u.ack])], [[], [[PELOTON, 'ai_use']]]);
});

test('the first form that requires it asks once whether to tick such boxes; the answer is kept in the person\'s words, takes effect on ready sheets and can change', () => {
  const questions = [{ label: 'Email', required: true, type: 'input_text' }, peloton];
  const job = mkJob({ key: 'https://boards.greenhouse.io/peloton/jobs/8399937', company: 'Peloton', status: 'prepared', questions, fieldMap: aiMap([peloton]) });
  store.updateState((st) => { Object.assign(st, store.emptyState()); st.jobs[job.key] = { ...job, sheet: { ...s.buildSheet({ job, questions, profile: attended, overlay: NONE }), passed: false } }; });
  fs.writeFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), JSON.stringify(attended));
  const card = J('ask', 'approval', '--key', job.key).json;
  assert.equal(card.step, 'facts first');
  const page = card.questions.find((x) => x.header === 'AI use');
  assert.ok(page, JSON.stringify(card.questions));
  assert.deepEqual(page.options.map((o) => o.label), ['Never tick it', 'Always tick it', 'Skip this job']);
  assert.ok(page.question.includes(PELOTON.trim()), 'the person reads the form\'s own words');
  const sheetNow = () => store.loadState().jobs[job.key].sheet;
  // "Always tick it": kept with the person's words, and the ready sheet ticks the form's own yes
  const always = J('rules', 'add', '--effect', 'ai_use', '--value', 'always', '--from-choice', 'Always tick it');
  assert.equal(always.code, 0, always.stdout);
  assert.deepEqual(rows(sheetNow().fields.filter((f) => f.label === PELOTON)), [[PELOTON, 'Yes', 'ai_use']]);
  // a change by talking replaces it, keeps the old words, and takes the tick off the ready sheet: the form is not sent
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never tick that box').code, 0);
  const rules = J('rules').json.filter((r) => r.effect === 'ai_use');
  assert.deepEqual(rules.map((r) => [r.value, r.words, r.history.map((h) => h.words)]), [['never', 'never tick that box', ['Always tick it']]]);
  assert.deepEqual([sheetNow().fields.some((f) => f.label === PELOTON), sheetNow().forbidden, sheetNow().aiUseNever], [false, [], [PELOTON]]);
  // the job waits for the person, who can apply there themselves, and the reason they read names their own choice, not a field never filled
  const held = store.loadState().jobs[job.key].parked.reasons;
  assert.deepEqual(held, ['ai_use_never']);
  assert.ok(![plainReason('forbidden_field'), 'ai use never'].includes(plainReason(held[0])), 'its own phrase, not the one for a field never filled');
  // the choice taken back: a ready sheet that ticked the box asks again
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'always', '--words', 'tick it after all').code, 0);
  assert.equal(sheetNow().fields.some((f) => f.label === PELOTON), true);
  assert.deepEqual((store.loadState().jobs[job.key].parked || { reasons: [] }).reasons, [], 'the hold lifts once the person says always');
  assert.equal(J('rules', 'remove', J('rules').json.find((r) => r.effect === 'ai_use').id).code, 0);
  assert.deepEqual([sheetNow().fields.some((f) => f.label === PELOTON), sheetNow().unanswered.map((u) => u.ack)], [false, ['ai_use']]);
  // only the two choices are kept
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'yes', '--words', 'yes').code, 2);
});

test('the live check asks the AI use question in the person\'s turn, and holds the job with no question in a turn the watcher woke', () => {
  const job = mkJob({ key: 'https://jobs.ashbyhq.com/sierra/abc-1', ats: 'ashby', company: 'Sierra', status: 'prepared', questions: [], fieldMap: fieldMapOf() });
  const seed = () => store.updateState((st) => { Object.assign(st, store.emptyState()); st.jobs[job.key] = { ...job, sheet: { ...s.buildSheet({ job, questions: [], profile: attended, overlay: NONE }), passed: false } }; });
  fs.writeFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), JSON.stringify(attended));
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  const live = path.join(home, 'live-sierra.json');
  fs.writeFileSync(live, JSON.stringify([{ ...sierra, kind: 'ai_use' }]));
  seed();
  const here = J('sheet', 'check', job.key, '--live', live);
  assert.equal(here.json.held, 'needs_facts', here.stdout);
  assert.deepEqual(here.json.ask.questions.map((x) => x.header), ['AI use']);
  seed();
  const woken = J('sheet', 'check', job.key, '--live', live, '--unattended');
  assert.deepEqual([woken.json.held, woken.json.ask], ['needs_facts', undefined]);
  assert.equal(store.loadState().jobs[job.key].sheet.fields.length, 0, 'nothing is ticked');
  // the held job's next step asks it with J ask approval: in a woken turn that asks nothing either
  const later = J('ask', 'approval', '--key', job.key, '--unattended');
  assert.deepEqual([later.code, later.json.questions], [4, undefined], later.stdout);
});
