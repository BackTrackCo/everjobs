import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldMapOf, fixture, mkJob, tmpHome, byLabelSheet } from './helpers/env.mjs';
tmpHome();
const { normLabel } = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const { labelKey } = await import('../../skills/everjobs-start/scripts/lib/fields.mjs');
const s = byLabelSheet(await import('../../skills/everjobs-start/scripts/lib/sheet.mjs'));
const { approveWriting, loadAnswers } = await import('../../skills/everjobs-start/scripts/lib/answers.mjs');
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
  assert.deepEqual(sheet.fields.find((f) => f.label === WORK), { id: normLabel(WORK), label: WORK, value: 'Yes', tag: 'new_writing', required: true }, 'the writer\'s answer for this job is a new answer the person sees');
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

test('a changed live form stops on a new required field or a required forbidden one; a new optional field stays empty', () => {
  const sheet = s.buildSheet({ job: mkJobM(), questions: questions(), profile, drafts: d('Fine.') });
  const live = questions().map((q) => ({ label: q.label, required: q.required }));
  assert.equal(s.checkSheet(sheet, live).ok, true);
  assert.match(s.checkSheet(sheet, [...live, { label: 'Expected salary in euros', required: true }]).problems[0], /required field the sheet lacks/);
  assert.equal(s.checkSheet(sheet, [...live, { label: 'Favourite colour', required: false }]).ok, true);
  assert.match(s.checkSheet(sheet, [...live, { label: 'Date of birth', required: true }]).problems[0], /asks for Date of birth/);
  assert.equal(s.checkSheet(sheet, [...live, { label: 'Date of birth', required: false }]).ok, true);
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
  approveWriting(approved, profile);
  const kept = loadAnswers().entries;
  assert.deepEqual(s.buildSheet({ job: toronto, questions: q, profile, answers: kept }).fields.map((f) => [f.value, f.tag]), [['No', 'answer']]);
  const fresh = s.buildSheet({ job: mkJobM({ key: 'fresh', fieldMap: {} }), questions: q, profile, answers: kept });
  assert.deepEqual([fresh.fields, fresh.unmapped.map((u) => u.label)], [[], [SPONSOR]]);
  // an answer saved for every job (an import, or `J answer add` with no job) waits for the writer's map too: it never fills a work field
  const imported = [{ q: 'will you now or in the future require sponsorship', answer: 'No', how: 'typed', type: 'input_text', options: null, source: null }];
  const unmappedJob = s.buildSheet({ job: mkJobM({ key: 'fresh', fieldMap: {} }), questions: q, profile, answers: imported });
  assert.deepEqual([unmappedJob.fields, unmappedJob.unmapped.map((u) => u.label)], [[], [SPONSOR]]);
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

// The audited forms: Airbnb 8485054 asks the applicant to acknowledge its privacy policy; Nextdoor 2080930 and Datadog 8053714 ask for a
// statement that the application is true. A box that says the person did not use AI is no legal term (ai-use.test.mjs).
const PRIVACY = 'Airbnb Candidate Privacy Policy';
const PRIVACY_YES = 'I acknowledge that I have read and understood the Airbnb Candidate Privacy Policy.';
const NEXTDOOR = 'I certify that all information provided in this application is true and accurate.';
const DATADOG = 'I certify that the information provided in this application is true and correct to the best of my knowledge. I understand that any false statements or omissions may result in disqualification from employment consideration or, if employed, in termination.';
const kinds = async (map) => { const { normLabel } = await import('../../skills/everjobs-start/scripts/lib/store.mjs'); return { ...fieldMapOf(), ...Object.fromEntries(Object.entries(map).map(([l, v]) => [normLabel(l), { source: v }])) }; };

test('the writer says what kind each box is: an attestation is covered by the approval, legal terms and a box it did not name wait for the person, unless the person let it agree to legal terms', async () => {
  const privacy = { label: PRIVACY, required: true, type: 'multi_value_single_select', options: [PRIVACY_YES] };
  const yesNo = (label) => ({ label, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] });
  const auto = { ...profile, applyMode: 'auto_no_new' };
  const job = mkJobM({ status: 'prepared', fieldMap: await kinds({ [PRIVACY]: 'legal', [NEXTDOOR]: 'attest' }) });
  const sheet = s.buildSheet({ job, questions: [privacy, yesNo(NEXTDOOR), yesNo(DATADOG)], profile: auto });
  assert.equal(sheet.fields.some((f) => f.label === PRIVACY), false, 'auto apply with approved new answers never ticks the policy acknowledgment');
  assert.deepEqual(sheet.unanswered.map((u) => [u.label, u.ack]), [[PRIVACY, 'legal'], [DATADOG, 'legal']], 'a box the writer did not call an attestation is legal');
  assert.deepEqual(sheet.fields.map((f) => [f.label, f.value, f.src]), [[NEXTDOOR, 'Yes', 'attest']], 'the accuracy statement is covered by the approval');
  // while the job is prepared, a box that reads as an agreement waits for the writer's word, never filled from storage before it
  const fresh = s.buildSheet({ job: mkJobM({ fieldMap: fieldMapOf() }), questions: [yesNo(DATADOG)], profile: auto });
  assert.deepEqual([fresh.unmapped.map((u) => u.label), fresh.fields], [[DATADOG], []]);
  // the live form adds the same field: it is asked, never ticked
  const live = mkJobM({ status: 'prepared', sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: auto }) });
  assert.deepEqual(s.completeFromLive(live, [privacy], auto), [PRIVACY]);
  // with the terms permission (all fully auto did, for an older profile), it agrees to legal terms the writer named, for the person
  const full = { ...auto, autoAllow: ['terms'] };
  const agreed = s.buildSheet({ job, questions: [privacy, yesNo(NEXTDOOR), yesNo(DATADOG)], profile: full });
  assert.deepEqual([agreed.unanswered.map((u) => u.label), agreed.fields.map((f) => [f.label, f.value, f.src])], [[DATADOG], [[PRIVACY, PRIVACY_YES, 'legal'], [NEXTDOOR, 'Yes', 'attest']]], 'a box the writer did not name is asked by its words, never ticked by the setting');
  const liveFull = mkJobM({ status: 'prepared', sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: full }) });
  // a required agreement only the live form shows is ticked with the terms setting on
  assert.deepEqual(s.completeFromLive(mkJobM({ status: 'prepared', sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: full }) }), [privacy], full), [PRIVACY], 'with no kind from the model the words only ask');
  assert.deepEqual([s.completeFromLive(liveFull, [{ ...privacy, kind: 'legal' }], full), liveFull.sheet.fields.map((f) => [f.label, f.src])], [[], [[PRIVACY, 'legal']]]);
  // and a box the writer read as an ordinary question is never a legal box because of its words
  const consentWords = 'Do you consent to a background check?';
  const ordinary = mkJobM({ status: 'prepared', fieldMap: await kinds({ [consentWords]: 'none' }) });
  const plain = s.buildSheet({ job: ordinary, questions: [yesNo(consentWords)], profile: full });
  assert.deepEqual(plain.fields.map((f) => f.src), [], 'not filled as a legal term');
  assert.deepEqual(plain.unanswered.map((u) => u.ack), [undefined], 'asked as an ordinary question');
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
  assert.deepEqual(s.completeFromLive(j, [{ id: norm(LABEL), label: LABEL, required: true, type: 'checkbox', kind: 'legal' }], on), [LABEL], 'found only live: asked, not ticked');
  assert.equal(j.sheet.fields.length, 0);
});

// ---- an answer given for one job never fills another job's form with wrong data ----------------------------------------------
const typedFor = (label, answer, source, extra = {}) => ({ q: labelKey(label), answer, how: 'typed', type: 'input_text', options: null, source, ...extra });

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
