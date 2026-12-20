import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldMapOf, fixture, mkJob, tmpHome } from './helpers/env.mjs';

tmpHome();
const s = await import('../../skills/everjobs-start/scripts/lib/sheet.mjs');
const { answersWith, writingAnswers } = await import('../../skills/everjobs-start/scripts/lib/answers.mjs');
const profile = { resumePath: '/r.pdf', places: ['San Francisco'], facts: { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com', phone: '+4915112345678', location: 'Berlin' }, eeoText: 'Decline every voluntary demographic question (test placeholder).' };
// the skill's per-job match of the person's own text to this form's own options (judgment in the skill, recorded by J eeo answer)
const matched = { gender: 'Female', 'veteran status': 'I am not a protected veteran' };
const mkJobM = (over = {}) => mkJob({ eeoAnswers: matched, ...over });
const questions = () => s.parseGreenhouseQuestions(fixture('greenhouse-questions.json'));
// The fixture's right-to-work question is a work field: the writer answers it for the job's place.
const WORK = 'Are you legally authorized to work in the US?';
const d = (why) => ({ 'Why do you want to work here?': why, [WORK]: 'Yes' });

test('a sheet comes from a Greenhouse questions=true response', () => {
  const qs = questions();
  assert.deepEqual(qs.map((q) => q.label), ['First Name', 'Last Name', 'Email', 'Resume/CV', 'Why do you want to work here?', 'Are you legally authorized to work in the US?', 'Location (City)', 'Gender', 'Veteran Status']);
  assert.equal(qs.find((q) => q.label.startsWith('Why')).maxLength, 400);
  const sheet = s.buildSheet({ job: mkJobM(), questions: qs, profile, drafts: d('I like building tools that people use every day.') });
  assert.deepEqual(sheet.unanswered, []);
  assert.deepEqual(sheet.fields.find((f) => f.label === WORK), { label: WORK, value: 'Yes', tag: 'new_writing', required: true }, 'the writer\'s answer for this job is a new answer the person sees');
  assert.equal(sheet.fields.find((f) => f.label === 'Email').value, 'ada@example.com');
  assert.equal(sheet.fields.find((f) => f.label === 'Gender').value, 'Female');
  assert.equal(sheet.fields.find((f) => f.label === 'Why do you want to work here?').tag, 'new_writing');
  assert.equal(s.checkSheet(sheet).ok, true);
  assert.match(sheet.hash, /^[0-9a-f]{16}$/);
});

test('an unknown required field stops the job; no fact is invented', () => {
  const sheet = s.buildSheet({ job: mkJobM(), questions: questions(), profile, drafts: {} });
  assert.deepEqual(sheet.unanswered.map((u) => u.label), ['Why do you want to work here?', WORK]);
  const c = s.checkSheet(sheet);
  assert.equal(c.ok, false);
  assert.match(c.problems[0], /Why do you want/);
});

test('a draft that fails the checks never enters the sheet', () => {
  const bad = ['see https://example.com', 'mail me at x@y.com', 'call 555 123 4567 89', 'I am [YOUR COMPANY] fan', 'x'.repeat(401)];
  for (const bad1 of bad) {
    const sheet = s.buildSheet({ job: mkJobM(), questions: questions(), profile, drafts: d(bad1) });
    assert.equal(sheet.unanswered.length, 1, bad1);
  }
  assert.deepEqual(s.checkDraft('Ada here, ada@example.com', { profile }), []);
  assert.ok(s.checkDraft('', {}).includes('empty'));
});

test('a required label asking for an ID, birth date or bank detail stops', () => {
  for (const label of ['Date of birth', 'Social Security Number', 'Passport number', 'Bank account number', 'Government ID', 'Password']) {
    const sheet = s.buildSheet({ job: mkJobM(), questions: [{ label, required: true, type: 'input_text' }], profile });
    assert.deepEqual(sheet.forbidden, [label]);
    assert.equal(s.checkSheet(sheet).ok, false);
  }
});

test('EEO is the person\'s own text: a required form field needs it, the match to the form\'s options is recorded per job, and nothing is guessed', () => {
  const drafts = d('Fine.');
  const required = () => questions().map((q) => (/^(Gender|Veteran Status)$/.test(q.label) ? { ...q, required: true } : q));
  const none = s.buildSheet({ job: mkJob(), questions: required(), profile: { ...profile, eeoText: undefined }, drafts });
  assert.equal(none.eeoMissing, true);
  assert.equal(none.eeoFields[0].noText, true, 'no saved text yet: the one plain question comes first');
  assert.match(s.checkSheet(none).problems.join(' '), /voluntary demographic/);
  const saved = { ...profile, eeoText: 'Gender: Female (test placeholder)' };
  const unmatched = s.buildSheet({ job: mkJob(), questions: required(), profile: saved, drafts });
  assert.equal(unmatched.eeoMissing, true, 'text saved, but this form\'s field is not matched to its options yet: never guessed');
  assert.equal(unmatched.fields.some((f) => f.label === 'Gender'), false);
  assert.equal(unmatched.eeoFields[0].noText, false);
  const matched = s.buildSheet({ job: mkJob({ eeoAnswers: { gender: 'Female' } }), questions: required(), profile: saved, drafts });
  assert.equal(matched.fields.find((f) => f.label === 'Gender').value, 'Female');
  assert.equal(matched.fields.find((f) => f.label === 'Gender').tag, 'fact');
});

test('an optional demographic field never holds a job: with or without saved text it stays empty', () => {
  const drafts = d('Fine.');
  const optional = questions().map((q) => (/^(Gender|Veteran Status)$/.test(q.label) ? { ...q, required: false } : q));
  for (const eeoText of [undefined, 'Gender: Female (test placeholder)']) {
    const sheet = s.buildSheet({ job: mkJob(), questions: optional, profile: { ...profile, eeoText }, drafts });
    assert.equal(sheet.eeoMissing, false);
    assert.equal(sheet.fields.some((f) => f.label === 'Gender'), false, 'nothing is filled that the person did not match');
    assert.deepEqual(sheet.unanswered.map((u) => u.label), []);
    assert.equal(s.checkSheet(sheet).ok, true);
  }
});

test('a changed live form stops on a new required field or a required forbidden one; a new optional field stays empty', () => {
  const sheet = s.buildSheet({ job: mkJobM(), questions: questions(), profile, drafts: d('Fine.') });
  const live = questions().map((q) => ({ label: q.label, required: q.required }));
  assert.equal(s.checkSheet(sheet, live).ok, true);
  assert.match(s.checkSheet(sheet, [...live, { label: 'Expected salary in euros', required: true }]).problems[0], /required field the sheet lacks/);
  assert.equal(s.checkSheet(sheet, [...live, { label: 'Favourite colour', required: false }]).ok, true);
  assert.match(s.checkSheet(sheet, [...live, { label: 'Date of birth', required: true }]).problems[0], /asks for Date of birth/);
  assert.equal(s.checkSheet(sheet, [...live, { label: 'Date of birth', required: false }]).ok, true);
});

test('a read-back that does not match the sheet stops before submit', () => {
  const sheet = s.buildSheet({ job: mkJobM(), questions: questions(), profile, drafts: d('Fine.') });
  const read = sheet.fields.map((f) => ({ label: f.label, value: f.value }));
  assert.equal(s.checkReadBack(sheet, read).ok, true);
  const changed = read.map((r) => (r.label === 'Email' ? { ...r, value: 'other@example.com' } : r));
  assert.deepEqual(s.checkReadBack(sheet, changed).problems, ['read-back differs: Email']);
  assert.equal(s.checkReadBack(sheet, read.filter((r) => r.label !== 'Last Name')).ok, false);
});

test('a saved answer is reused for the same question; an answer to a work question only on its own job', async () => {
  const entries = [{ q: 'when can you start', answer: 'In May', how: 'typed', type: 'input_text', options: null, source: 'other' }];
  const start = [{ label: 'When can you start?', required: true, type: 'input_text' }];
  assert.equal(s.buildSheet({ job: mkJobM(), questions: start, profile: { ...profile, facts: {} }, answers: entries }).fields[0].tag, 'answer');
  // "No" to sponsorship, given for a job in Toronto, never fills the same question for a job in New York, and no draft fills it there
  const SPONSOR = 'Will you now or in the future require sponsorship?';
  const toronto = mkJobM({ key: 'toronto', status: 'prepared', city: 'Toronto', country: 'CA' });
  const newYork = mkJobM({ key: 'new-york', status: 'prepared', city: 'New York', country: 'US' });
  const said = [{ q: 'will you now or in the future require sponsorship', answer: 'No', how: 'typed', type: 'input_text', options: null, source: 'toronto', perJob: true }];
  const q = [{ label: SPONSOR, required: true, type: 'input_text' }];
  assert.deepEqual(s.buildSheet({ job: toronto, questions: q, profile, answers: said }).fields.map((f) => [f.value, f.tag]), [['No', 'answer']]);
  const ny = s.buildSheet({ job: newYork, questions: q, profile, answers: said });
  assert.deepEqual(ny.fields, []);
  assert.deepEqual(ny.unanswered.map((u) => [u.label, u.ask]), [[SPONSOR, true]], 'asked of the person for this job');
  assert.deepEqual(s.buildSheet({ job: newYork, questions: q, profile, answers: said, drafts: { [SPONSOR]: 'Yes' } }).fields.map((f) => [f.value, f.tag]), [['Yes', 'new_writing']], 'the writer\'s answer for New York');
  // the writer's answer the person approved on Toronto is kept for Toronto only: a new job's same question still waits for the writer
  const approved = { ...toronto, questions: q, sheet: { fields: [{ label: SPONSOR, value: 'No', tag: 'new_writing' }] } };
  const kept = answersWith(writingAnswers(approved, profile)).entries;
  assert.deepEqual(s.buildSheet({ job: toronto, questions: q, profile, answers: kept }).fields.map((f) => [f.value, f.tag]), [['No', 'answer']]);
  const fresh = s.buildSheet({ job: mkJobM({ key: 'fresh', fieldMap: {} }), questions: q, profile, answers: kept });
  assert.deepEqual([fresh.fields, fresh.unmapped], [[], [SPONSOR]]);
  // an answer saved for every job (an import, or `J answer add` with no job) waits for the writer's map too: it never fills a work field
  const imported = [{ q: 'will you now or in the future require sponsorship', answer: 'No', how: 'typed', type: 'input_text', options: null, source: null }];
  const unmappedJob = s.buildSheet({ job: mkJobM({ key: 'fresh', fieldMap: {} }), questions: q, profile, answers: imported });
  assert.deepEqual([unmappedJob.fields, unmappedJob.unmapped], [[], [SPONSOR]]);
  assert.deepEqual(s.buildSheet({ job: newYork, questions: q, profile, answers: imported }).fields, [], 'mapped as work: not from storage');
  // a choice takes only one of the form's own options
  const pick = [{ label: SPONSOR, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] }];
  assert.deepEqual(s.buildSheet({ job: newYork, questions: pick, profile, drafts: { [SPONSOR]: 'yes' } }).fields.map((f) => f.value), ['Yes']);
  assert.deepEqual(s.buildSheet({ job: newYork, questions: pick, profile, drafts: { [SPONSOR]: 'Maybe later' } }).fields, []);
});

test('the sheet hash changes when a value changes', () => {
  const a = s.buildSheet({ job: mkJob({ key: 'k' }), questions: questions(), profile, drafts: { 'Why do you want to work here?': 'One.' } });
  const b = s.buildSheet({ job: mkJob({ key: 'k' }), questions: questions(), profile, drafts: { 'Why do you want to work here?': 'Two.' } });
  assert.notEqual(a.hash, b.hash);
});

// The audited forms: Twilio 8258581 asks the applicant to confirm they read its AI policy; Nextdoor 2080930 and Datadog 8053714 ask for a
// statement that the application is true.
const TWILIO_AI = 'By checking this box, I confirm I have read, reviewed and understood the guidelines outlined in the Candidate AI Responsible Use Policy. I affirm that all the information and materials I submit throughout my application and candidacy will reflect my own work and experience.';
const NEXTDOOR = 'I certify that all information provided in this application is true and accurate.';
const DATADOG = 'I certify that the information provided in this application is true and correct to the best of my knowledge. I understand that any false statements or omissions may result in disqualification from employment consideration or, if employed, in termination.';
const kinds = async (map) => { const { normLabel } = await import('../../skills/everjobs-start/scripts/lib/store.mjs'); return { ...fieldMapOf(), ...Object.fromEntries(Object.entries(map).map(([l, v]) => [normLabel(l), { source: v }])) }; };
test('the writer says what kind each box is: an attestation is covered by the approval, legal terms and a box it did not name wait for the person, unless the person let it agree to legal terms', async () => {
  const twilio = { label: TWILIO_AI, required: true, type: 'multi_value_multi_select', options: ['Acknowledge'] };
  const yesNo = (label) => ({ label, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] });
  const auto = { ...profile, applyMode: 'auto_no_new' };
  const job = mkJobM({ status: 'prepared', fieldMap: await kinds({ [TWILIO_AI]: 'legal', [NEXTDOOR]: 'attest' }) });
  const sheet = s.buildSheet({ job, questions: [twilio, yesNo(NEXTDOOR), yesNo(DATADOG)], profile: auto });
  assert.equal(sheet.fields.some((f) => f.label === TWILIO_AI), false, 'auto apply with approved new answers never ticks the policy confirmation');
  assert.deepEqual(sheet.unanswered.map((u) => [u.label, u.ack]), [[TWILIO_AI, 'legal'], [DATADOG, 'legal']], 'a box the writer did not call an attestation is legal');
  assert.deepEqual(sheet.fields.map((f) => [f.label, f.value, f.src]), [[NEXTDOOR, 'Yes', 'attest']], 'the accuracy statement is covered by the approval');
  // while the job is prepared, a box that reads as an agreement waits for the writer's word, never filled from storage before it
  const fresh = s.buildSheet({ job: mkJobM({ fieldMap: fieldMapOf() }), questions: [yesNo(DATADOG)], profile: auto });
  assert.deepEqual([fresh.unmapped, fresh.fields], [[DATADOG], []]);
  // the live form adds the same field: it is asked, never ticked
  const live = mkJobM({ status: 'prepared', sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: auto }) });
  assert.deepEqual(s.completeFromLive(live, [twilio], auto), [TWILIO_AI]);
  // with the terms permission (all fully auto did, for an older profile), it agrees to legal terms the writer named, for the person
  const full = { ...auto, autoAllow: ['terms'] };
  const agreed = s.buildSheet({ job, questions: [twilio, yesNo(NEXTDOOR), yesNo(DATADOG)], profile: full });
  assert.deepEqual([agreed.unanswered.map((u) => u.label), agreed.fields.map((f) => [f.label, f.value, f.src])], [[DATADOG], [[TWILIO_AI, 'Acknowledge', 'legal'], [NEXTDOOR, 'Yes', 'attest']]], 'a box the writer did not name is asked by its words, never ticked by the setting');
  const liveFull = mkJobM({ status: 'prepared', sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: full }) });
  // a required agreement only the live form shows is ticked with the terms setting on
  assert.deepEqual(s.completeFromLive(mkJobM({ status: 'prepared', sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: full }) }), [twilio], full), [TWILIO_AI], 'with no kind from the model the words only ask');
  assert.deepEqual([s.completeFromLive(liveFull, [{ ...twilio, kind: 'legal' }], full), liveFull.sheet.fields.map((f) => [f.label, f.src])], [[], [[TWILIO_AI, 'legal']]]);
  // and a box the writer read as an ordinary question is never a legal box because of its words
  const consentWords = 'Do you consent to a background check?';
  const ordinary = mkJobM({ status: 'prepared', fieldMap: await kinds({ [consentWords]: 'none' }) });
  const plain = s.buildSheet({ job: ordinary, questions: [yesNo(consentWords)], profile: full });
  assert.deepEqual(plain.fields.map((f) => f.src), [], 'not filled as a legal term');
  assert.deepEqual(plain.unanswered.map((u) => u.ack), [undefined], 'asked as an ordinary question');
});

// Anthropic's arbitration list and Airbnb's privacy notices (live forms, 2026-12-08): one option, so choosing it is the only answer. On
// 271 live Greenhouse forms, 36 of 97 agreement fields were such lists.
const ARBITRATION = 'Please read the arbitration agreement below';
test('a one-option agreement list is asked as a legal term and takes its option after the person\'s own yes', async () => {
  const { normLabel } = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const q = { label: ARBITRATION, required: true, type: 'multi_value_single_select', options: ['I will read the arbitration agreement below.'] };
  const fieldMap = await kinds({ [ARBITRATION]: 'legal' });
  const before = s.buildSheet({ job: mkJobM({ status: 'prepared', fieldMap }), questions: [q], profile });
  assert.deepEqual(before.unanswered.map((u) => [u.label, u.ack]), [[ARBITRATION, 'legal']]);
  const { approvalQuestions } = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
  const asked = approvalQuestions(mkJobM({ status: 'prepared', fieldMap, questions: [q], sheet: before }), 'employer').questions.find((x) => x.ack === ARBITRATION);
  assert.match(asked.question, /Your yes picks the form's answer "I will read the arbitration agreement below\."/, 'the person sees the answer the yes ticks');
  const after = s.buildSheet({ job: mkJobM({ status: 'prepared', fieldMap, acks: { [normLabel(ARBITRATION)]: true } }), questions: [q], profile });
  assert.deepEqual(after.fields.map((f) => [f.label, f.value, f.tag]), [[ARBITRATION, 'I will read the arbitration agreement below.', 'ack']]);
});

// A required Yes/No that names an eligibility, or says "complete" about something other than the application, is no attestation: the
// approval never answers it.
const CERTIFY = 'I certify the information in this application is true and complete';
const yesNoQ = (label) => ({ label, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] });
test('a box the writer calls a work question is answered for the job, never ticked by the approval', async () => {
  const SPONSOR = 'I confirm I can complete the internship without employer sponsorship';
  const WEEKS = 'I confirm I can complete the full 12-week internship';
  const auto = { ...profile, applyMode: 'auto_no_new' };
  const job = mkJobM({ status: 'prepared', fieldMap: await kinds({ [SPONSOR]: 'work', [WEEKS]: 'legal', [CERTIFY]: 'attest' }) });
  const sheet = s.buildSheet({ job, questions: [yesNoQ(SPONSOR), yesNoQ(WEEKS), yesNoQ(CERTIFY)], profile: auto });
  assert.deepEqual(sheet.fields.map((f) => [f.label, f.value]), [[CERTIFY, 'Yes']]);
  assert.deepEqual(sheet.unanswered.map((u) => [u.label, u.ack, u.ask]), [[SPONSOR, undefined, true], [WEEKS, 'legal', undefined]], 'the sponsorship box is asked for this job; the other confirmation waits for the person\'s yes');
  const drafted = s.buildSheet({ job, questions: [yesNoQ(SPONSOR)], profile: auto, drafts: { [SPONSOR]: 'No' } });
  assert.deepEqual(drafted.fields.map((f) => [f.value, f.tag]), [['No', 'new_writing']], 'the writer\'s answer for this job\'s place');
});

test('fill-only for this job or for its company makes the attestation wait for the person\'s own yes', async () => {
  const { addRule, removeRule, loadOverlay } = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
  const auto = { ...profile, applyMode: 'auto_no_new', autoAllow: ['terms'] };
  const rule = addRule({ effect: 'fill_only', value: 'Globex', words: 'I submit Globex myself' });
  try {
    const fieldMap = await kinds({ [CERTIFY]: 'attest' });
    for (const job of [mkJobM({ status: 'prepared', fillOnly: true, fieldMap }), mkJobM({ status: 'prepared', company: 'Globex', fieldMap })]) {
      const sheet = s.buildSheet({ job, questions: [yesNoQ(CERTIFY)], profile: auto });
      assert.deepEqual(sheet.unanswered.map((u) => [u.label, u.ack]), [[CERTIFY, 'attest']]);
      const live = { ...job, sheet: s.buildSheet({ job, questions: [], profile: auto }) };
      assert.deepEqual(s.completeFromLive(live, [yesNoQ(CERTIFY)], auto, loadOverlay()), [CERTIFY], 'the live form\'s attestation waits too, also when it may agree to legal terms');
    }
  } finally {
    removeRule(rule.id);
  }
  // any other company in the same mode: covered by the approval
  assert.deepEqual(s.buildSheet({ job: mkJobM({ status: 'prepared', fieldMap: await kinds({ [CERTIFY]: 'attest' }) }), questions: [yesNoQ(CERTIFY)], profile: auto }).fields.map((f) => f.value), ['Yes']);
});

test('a required agreement found only on the live form: ticked with the terms setting on, an optional one blank, a fact question waits, the setting off ticks nothing', () => {
  const box = (label, extra = {}) => ({ label, required: true, type: 'checkbox', ...extra });
  const BG = 'I consent to a background check';
  const CONVICTION = 'Have you ever been convicted of a crime?';
  const on = { ...profile, applyMode: 'auto_no_new', autoAllow: ['terms'] };
  const off = { ...profile, applyMode: 'auto_no_new' };
  const fresh = (p) => mkJobM({ status: 'prepared', sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: p }) });
  const live = [box(BG, { kind: 'legal' }), box(TWILIO_AI, { kind: 'attest' }), box('I agree to the privacy notice', { required: false }), { label: CONVICTION, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'], kind: 'fact' }];
  const j = fresh(on);
  const added = s.completeFromLive(j, live, on);
  assert.deepEqual(j.sheet.fields.map((f) => [f.label, f.src]), [[BG, 'legal'], [TWILIO_AI, 'legal']], 'required agreements are ticked, a background check included');
  assert.deepEqual(added, [CONVICTION], 'the optional box stays blank and the fact question waits for the person');
  // the model's reading decides: a box it read as a fact is never ticked by its words
  const k = fresh(on);
  assert.deepEqual(s.completeFromLive(k, [box(BG, { kind: 'fact' })], on), [BG]);
  assert.equal(k.sheet.fields.length, 0);
  // a box the model read as an agreement is ticked though its words do not look like one
  const m = fresh(on);
  assert.deepEqual(s.completeFromLive(m, [box('Please confirm you have read the handbook', { kind: 'legal' })], on), []);
  assert.equal(m.sheet.fields.length, 1);
  // with no kind from the model, agreement words in the label never let the setting tick: the person is asked
  const n = fresh(on);
  assert.deepEqual(s.completeFromLive(n, [box(BG)], on), [BG]);
  assert.equal(n.sheet.fields.length, 0);
  // the setting off: nothing is ticked
  const o = fresh(off);
  assert.deepEqual(s.completeFromLive(o, live.slice(0, 2), off).sort(), [BG, TWILIO_AI].sort());
  assert.equal(o.sheet.fields.length, 0);
});

test('a legal box the person declined is never ticked by the terms setting, on a prepared form or one found only live', () => {
  const on = { ...profile, applyMode: 'auto_no_new', autoAllow: ['terms'] };
  const LABEL = 'I consent to a background check';
  const norm = (l) => String(l).toLowerCase().replace(/\s+/g, ' ').trim();
  const q = { label: LABEL, required: true, type: 'multi_value_single_select', options: ['I agree', 'I do not agree'] };
  const map = { [norm(LABEL)]: { source: 'legal' } };
  const declined = mkJobM({ declined: { [norm(LABEL)]: 'at' }, fieldMap: map });
  const sheet = s.buildSheet({ job: declined, questions: [q], profile: on });
  assert.deepEqual(sheet.fields.map((f) => [f.label, f.value]), [[LABEL, 'I do not agree']], 'the form\'s own decline option, not a tick');
  const ticked = s.buildSheet({ job: mkJobM({ fieldMap: map }), questions: [q], profile: on });
  assert.deepEqual(ticked.fields.map((f) => f.value), ['I agree'], 'with no decline the setting ticks it');
  const j = mkJobM({ status: 'prepared', declined: { [norm(LABEL)]: 'at' }, sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: on }) });
  assert.deepEqual(s.completeFromLive(j, [{ label: LABEL, required: true, type: 'checkbox', kind: 'legal' }], on), [LABEL], 'found only live: asked, not ticked');
  assert.equal(j.sheet.fields.length, 0);
});

// ---- an answer given for one job never fills another job's form with wrong data ----------------------------------------------
const { normalizeQuestion } = await import('../../skills/everjobs-start/scripts/lib/answers.mjs');
const typedFor = (label, answer, source, extra = {}) => ({ q: normalizeQuestion(label), answer, how: 'typed', type: 'input_text', options: null, source, ...extra });

test('a saved fact beats an answer saved from an earlier form', async () => {
  // the person answered Toronto and 150000 CAD on Acme's form; then they moved and raised their target
  const PAY = 'What are your salary expectations?';
  const fieldMap = await kinds({ Location: 'location', [PAY]: 'salary_expectation' });
  const qs = [{ label: 'Location', required: true, type: 'input_text' }, { label: PAY, required: true, type: 'input_text' }];
  const acme = [typedFor('Location', 'Toronto, ON', 'acme'), typedFor(PAY, '150000 CAD', 'acme')];
  const moved = { ...profile, facts: { ...profile.facts, location: 'New York, NY', salary_expectation: '180000 USD' } };
  const beta = s.buildSheet({ job: mkJobM({ key: 'beta', status: 'prepared', fieldMap }), questions: qs, profile: moved, answers: acme });
  assert.deepEqual(beta.fields.map((f) => [f.label, f.value, f.tag]), [['Location', 'New York, NY', 'fact'], [PAY, '180000 USD', 'fact']]);
  // the person's own change for this one job still wins over the fact on that job
  const own = s.buildSheet({ job: mkJobM({ key: 'beta', status: 'prepared', fieldMap }), questions: qs, profile: moved, answers: [typedFor('Location', 'Remote', 'beta', { perJob: true })] });
  assert.deepEqual(own.fields.map((f) => [f.label, f.value, f.tag]), [['Location', 'Remote', 'answer'], [PAY, '180000 USD', 'fact']]);
  // a date the form splits into parts: the saved answer gives the parts only while it says what the fact says
  const START = 'When can you start?';
  const date = { label: START, required: true, type: 'date', parts: [{ name: 'Month', options: ['March', 'April'] }, { name: 'Year', options: ['2027'] }] };
  const march = [typedFor(START, 'March 2027', 'acme', { type: 'date', parts: [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }] })];
  const startMap = await kinds({ [START]: 'start_date' });
  const start = (when) => s.buildSheet({ job: mkJobM({ key: 'beta', status: 'prepared', fieldMap: startMap }), questions: [date], profile: { ...profile, facts: { ...profile.facts, start_date: when } }, answers: march });
  assert.deepEqual(start('March 2027').fields.map((f) => f.value), ['March 2027']);
  assert.deepEqual(start('April 2027').fields, [], 'the fact changed: the old parts never fill it');
});

test('pay is the target kept inside the posted range, never a number saved from another form', async () => {
  const PAY = 'Expected salary';
  const PAST = 'What did you earn last year?';
  const NOW_WANT = 'What are your current salary expectations?';
  const NOW_EARN = 'Current base salary';
  const fieldMap = await kinds({ [PAY]: 'salary_expectation', [PAST]: 'salary_expectation', [NOW_WANT]: 'salary_expectation', [NOW_EARN]: 'salary_expectation' });
  const target = { ...profile, facts: { ...profile.facts, salary_expectation: '$150,000' } };
  const build = (salary, p = target, answers = [], label = PAY) => s.buildSheet({ job: mkJobM({ key: 'beta', status: 'prepared', fieldMap, salary }), questions: [{ label, required: true, type: 'input_text' }], profile: p, answers });
  const pay = (...a) => { const sh = build(...a); return sh.fields.length ? [sh.fields[0].value, sh.fields[0].from] : sh.unanswered.map((u) => u.factKey || u.why); };
  assert.deepEqual(pay(null), ['$150,000', 'your target'], 'no posted range: the target');
  assert.deepEqual(pay('$160,000 - $200,000'), ['160000', 'the bottom of the posted range, $160K–$200K'], 'a range over the target: its bottom');
  assert.deepEqual(pay('Annual Salary: 100000-140000 USD'), ['140000', 'the top of the posted range, $100K–$140K'], 'a range under the target: its top');
  assert.deepEqual(pay('$140K – $170K'), ['$150,000', 'your target, inside the posted range $140K–$170K']);
  for (const posted of ['CA$140,000 - CA$170,000', '€140,000 - €170,000', '$70 - $90 per hour', 'Base: $150,000', 'US: 140000-170000 USD; Canada: 150000-180000 CAD']) assert.deepEqual(pay(posted), ['salary_expectation'], `${posted}: asked, never guessed`);
  assert.deepEqual(pay('$140K – $170K', { ...profile, facts: { ...profile.facts, salary_expectation: '150000' } }), ['salary_expectation'], 'a target in no currency code can read is not compared with a range');
  assert.deepEqual(pay(null, profile), ['salary_expectation'], 'no target: asked');
  // another form's pay never fills this one; the person's own answer for this job does
  assert.deepEqual(pay(null, target, [typedFor(PAY, '999999', 'acme')]), ['$150,000', 'your target']);
  assert.deepEqual(pay(null, profile, [typedFor(PAY, '999999', 'acme')]), ['salary_expectation']);
  assert.deepEqual(pay('$160,000 - $200,000', target, [typedFor(PAY, '175000', 'beta', { perJob: true })]), ['175000', undefined]);
  // pay the person earns now or earned before is never the target
  const past = build(null, target, [], PAST);
  assert.deepEqual([past.fields, past.unanswered.map((u) => [u.label, u.ask, u.factKey])], [[], [[PAST, true, undefined]]], 'asked as the form asks it');
  assert.deepEqual(pay(null, target, [typedFor(PAST, '120000', 'beta', { perJob: true })], PAST), ['120000', undefined], 'the person\'s own answer for this job');
  assert.deepEqual(pay(null, target, [], NOW_WANT), ['$150,000', 'your target'], 'pay they expect, asked with "current"');
  assert.equal(build(null, target, [], NOW_EARN).fields.length, 0, 'pay they earn now');
  // the yes card shows the number and where it came from
  const { approvalLines } = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
  const job = mkJobM({ key: 'beta', status: 'prepared', fieldMap, salary: '$160,000 - $200,000' });
  job.sheet = build('$160,000 - $200,000');
  assert.deepEqual(approvalLines(job).said, ['Pay: 160000 (the bottom of the posted range, $160K–$200K)']);
});

test('a posted pay by another period, or two amounts that are not one range, is never read as a yearly range', async () => {
  const { greenhousePay, normalizeGreenhouse, normalizeLever, payOf } = await import('../../skills/everjobs-start/scripts/lib/boards.mjs');
  const PAY = 'Expected annual salary (USD)';
  const fieldMap = await kinds({ [PAY]: 'salary_expectation' });
  const target = { ...profile, facts: { ...profile.facts, salary_expectation: '$150,000' } };
  const pay = (salary) => { const sh = s.buildSheet({ job: mkJobM({ key: 'beta', status: 'prepared', fieldMap, salary }), questions: [{ label: PAY, required: true, type: 'input_text' }], profile: target }); return sh.fields.length ? sh.fields[0].value : sh.unanswered.map((u) => u.factKey); };
  // the pay as the board readers write it
  const gh = (text) => normalizeGreenhouse({ jobs: [{ id: 7, title: 'Engineer', company_name: 'Acme', location: { name: 'Toronto' }, content: `<p>${text}</p>` }] }, { token: 'acme', name: 'Acme', region: 'us' })[0].salary;
  const lever = (salaryRange) => normalizeLever([{ id: 'x', text: 'T', categories: {}, descriptionPlain: 'x', salaryRange }], { token: 'acme', name: 'Acme', region: 'us' })[0].salary;
  const asked = [
    gh('Pay range: $4,000 - $5,000 every two weeks.'),
    gh('Pay range: $4,000 - $5,000 every 2 weeks.'),
    gh('Pay range: $4,000 - $5,000 every other week.'),
    gh('Pay range: $4,000 - $5,000 (paid every 2 weeks).'),
    gh('Base Pay (Monthly) $8,500 \u2014 $16,000 USD'), // DoorDash's fellows (Greenhouse, 2026-12-19)
    lever({ min: 4000, max: 5000, currency: 'USD', interval: 'bi-week-salary' }),
    lever({ min: 5000, max: 9000, currency: 'USD', interval: 'per-month-salary' }),
    lever({ min: 10000, max: 20000, currency: 'USD', interval: 'one-time' }),
    '10000-20000 USD/project', // a posting the model hands in with a period of its own
    greenhousePay([{ title: 'Base Salary', min_cents: 15000000, max_cents: 15000000, currency_type: 'USD' }, { title: 'Signing Bonus', min_cents: 2000000, max_cents: 2000000, currency_type: 'USD' }]),
    payOf('Base salary $150,000 and a $20,000 signing bonus.'),
    '$150,000 base + $20,000 signing bonus',
  ];
  for (const posted of asked) assert.deepEqual(pay(posted), ['salary_expectation'], `${posted}: asked`);
  // one range by the year still keeps the target inside it, with an equity note that has no amount of its own
  assert.equal(pay('$150K to $190K plus equity'), '$150,000');
  assert.equal(pay('347,000-385,000 USD per year plus equity'), '347000');
  assert.equal(pay(lever({ min: 98000, max: 115000, interval: 'per-year-salary', currency: 'USD' })), '115000');
});

test('"Referred by" fills only from this company\'s referral, and "how did you hear" from where the job was found', async () => {
  const { normLabel } = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const REF = 'Referred by';
  const HEAR = 'How did you hear about this role?';
  const opts = ['LinkedIn', 'Hacker News', 'Other'];
  const hn = mkJobM({ key: 'beta', status: 'prepared', company: 'Beta', via: 'hn' });
  const fieldMap = { ...hn.fieldMap, [normLabel(HEAR)]: { source: 'heard_about', option: 'Hacker News', by: s.mapContext(hn, profile) } };
  const job = { ...hn, fieldMap };
  const ref = (required) => ({ label: REF, required, type: 'input_text' });
  const hear = { label: HEAR, required: true, type: 'multi_value_single_select', options: opts };
  // what the person typed on a LinkedIn job at Acme
  const acme = [typedFor(REF, 'Jane Doe', 'acme'), typedFor(HEAR, 'LinkedIn', 'acme', { type: hear.type, options: opts })];
  const sh = s.buildSheet({ job, questions: [ref(false), hear], profile, answers: acme });
  assert.deepEqual(sh.fields.map((f) => [f.label, f.value]), [[HEAR, 'Hacker News']], 'no referrer on record at Beta: the optional field stays blank');
  assert.deepEqual(s.buildSheet({ job, questions: [ref(true)], profile, answers: acme }).unanswered.map((u) => u.label), [REF], 'a required one is asked');
  assert.deepEqual(s.buildSheet({ job: hn, questions: [{ label: 'How did you hear about this job?', required: true, type: 'input_text' }], profile, answers: [typedFor('How did you hear about this job?', 'LinkedIn', 'acme')] }).fields.map((f) => f.value), ['Hacker News'], 'with no options: the record\'s phrase');
  // Beta's own referral, and the person's own answer for Beta
  const withRef = { ...profile, referrals: { beta: { company: 'Beta', status: 'pending', referrer: 'Sam Lee' } } };
  assert.deepEqual(s.buildSheet({ job, questions: [ref(true)], profile: withRef, answers: acme }).fields.map((f) => f.value), ['Sam Lee']);
  assert.deepEqual(s.buildSheet({ job, questions: [ref(true)], profile, answers: [...acme, typedFor(REF, 'Nobody', 'beta', { perJob: true })] }).fields.map((f) => [f.value, f.tag]), [['Nobody', 'answer']]);
  // "Change something" on Beta's yes card: the person's answer for Beta wins over the record
  assert.deepEqual(s.buildSheet({ job, questions: [hear], profile, answers: [...acme, typedFor(HEAR, 'Other', 'beta', { type: hear.type, options: opts, perJob: true })] }).fields.map((f) => [f.value, f.tag]), [['Other', 'answer']]);
});

test('Brazil\'s CPF and RG are never filled; words that only contain those letters are', () => {
  for (const label of ['CPF', 'Número do CPF', 'RG', 'RG (Registro Geral)', 'Órgão emissor do RG']) {
    const sheet = s.buildSheet({ job: mkJobM(), questions: [{ label, required: true, type: 'input_text' }], profile });
    assert.deepEqual(sheet.forbidden, [label], label);
  }
  for (const label of ['Cargo pretendido', 'Organization', 'Órgão de classe', 'Target start date', 'RGB color experience', 'Hamburg office']) {
    const sheet = s.buildSheet({ job: mkJobM({ status: 'prepared' }), questions: [{ label, required: true, type: 'input_text' }], profile });
    assert.deepEqual(sheet.forbidden, [], label);
  }
});
