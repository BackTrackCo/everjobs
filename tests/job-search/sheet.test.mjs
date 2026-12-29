import test from 'node:test';
import assert from 'node:assert/strict';
import { byLabelSheet, fixture, formRead, mkJob, tmpHome, withFieldIds } from './helpers/env.mjs';
tmpHome();
const { buildRoundRequest, readForm } = await import('../../skills/everjobs-start/scripts/lib/writing.mjs');
const { normLabel } = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const { labelKey } = await import('../../skills/everjobs-start/scripts/lib/fields.mjs');
const s = byLabelSheet(await import('../../skills/everjobs-start/scripts/lib/sheet.mjs'));
const profile = { resumePath: '/r.pdf', places: ['San Francisco'], facts: { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com', phone: '+4915112345678', location: 'Berlin' }, eeoText: 'Decline every voluntary demographic question (test placeholder).' };

// the writer read the whole form, and the voluntary questions from the person's own words
const READ = { ...formRead(), 'are you legally authorized to work in the us': { from: 'ask' }, gender: { from: 'said', answer: 'Female' }, 'veteran status': { from: 'said', answer: 'I am not a protected veteran' } };
const mkJobM = (over = {}) => mkJob({ form: READ, ...over });
const questions = () => s.parseGreenhouseQuestions(fixture('greenhouse-questions.json'));

const WORK = 'Are you legally authorized to work in the US?';
const d = (why) => ({ 'Why do you want to work here?': why, [WORK]: 'Yes' });

test('a sheet comes from a Greenhouse questions=true response', () => {
  const qs = questions();
  assert.deepEqual(qs.map((q) => q.label), ['First Name', 'Last Name', 'Email', 'Resume/CV', 'Why do you want to work here?', 'Are you legally authorized to work in the US?', 'Location (City)', 'Gender', 'Veteran Status']);
  assert.equal(qs.find((q) => q.label.startsWith('Why')).maxLength, 400);
  const sheet = s.buildSheet({ job: mkJobM(), questions: qs, profile, drafts: d('I like building tools that people use every day.') });
  assert.deepEqual(sheet.unanswered, []);
  assert.deepEqual(sheet.fields.find((f) => f.label === WORK), { id: normLabel(WORK), label: WORK, value: 'Yes', tag: 'fact', required: true, src: 'said' }, 'the writer took it from the person\'s own words');
  assert.equal(sheet.fields.find((f) => f.label === 'Email').value, 'ada@example.com');
  assert.equal(sheet.fields.find((f) => f.label === 'Gender').value, 'Female');
  assert.equal(sheet.fields.find((f) => f.label === 'Why do you want to work here?').tag, 'new_writing');
  assert.equal(s.checkSheet(sheet).ok, true);
  assert.match(sheet.hash, /^[0-9a-f]{16}$/);
});

test('an unknown required field stops the job; no fact is invented', () => {
  const sheet = s.buildSheet({ job: mkJobM({ status: 'prepared' }), questions: questions(), profile, drafts: {} });
  assert.deepEqual(sheet.unanswered.map((u) => u.label), ['Why do you want to work here?', WORK]);
  const c = s.checkSheet(sheet);
  assert.equal(c.ok, false);
  assert.match(c.problems[0], /Why do you want/);
});

test('a text longer than the form takes never enters it', () => {
  const why = questions().filter((q) => q.label.startsWith('Why'));
  const { form, refused } = readForm(why, { [why[0].id]: { from: 'wrote', answer: 'x'.repeat(401) } });
  assert.deepEqual([refused.length, form[why[0].id]], [1, { from: 'ask' }]);
});

test('the words of a question or an answer decide nothing: what the writer settled goes on the form, and the rest is an ordinary question', () => {
  const LABELS = ['Tell us about a race condition you fixed', 'Do you have a valid driver\'s license?', 'Passport number', 'Date of birth', 'Do you consent to a phone call?', 'Which bank API did you use?'];
  const qs = withFieldIds(LABELS.map((label) => ({ label, required: true, type: 'textarea' })));
  const build = (job) => s.buildSheet({ job: mkJobM(job), questions: qs, profile });
  assert.deepEqual(build({ form: {} }).unmapped.map((u) => u.label), LABELS, 'the writer reads every one');
  const text = 'See https://example.com/x: 83% faster at 10M requests a day.';
  const { form, refused } = readForm(qs, Object.fromEntries(qs.map((q) => [q.id, { from: 'wrote', answer: text }])));
  assert.deepEqual([refused, build({ status: 'prepared', form }).fields.map((f) => [f.label, f.value, f.tag])], [[], LABELS.map((l) => [l, text, 'new_writing'])]);
  const open = build({ status: 'prepared', form: readForm(qs, {}).form });
  assert.deepEqual([open.fields, open.unanswered.map((u) => [u.label, u.ask])], [[], LABELS.map((l) => [l, true])]);
});

test('a voluntary question is a field like any other: the writer reads what the person said about it, a changed answer sends the form back, and what they never said is asked', () => {
  const required = questions().map((q) => (/^(Gender|Veteran Status)$/.test(q.label) ? { ...q, required: true } : q));
  const said = { ...profile, eeoText: 'Gender: Female (test placeholder)' };
  const job = mkJobM({ status: 'prepared', readFrom: s.restsOn(mkJobM(), said) });
  const prompt = (p) => buildRoundRequest({ sheets: [{ job, fields: required }], profile: p, rulesText: '' }).prompt;
  assert.ok(prompt(said).includes('Gender: Female (test placeholder)'));
  assert.deepEqual([s.formStale(job, said), s.formStale(job, { ...said, eeoText: 'Gender: decline' })], [false, true]);
  const open = s.buildSheet({ job: mkJobM({ status: 'prepared', form: { ...READ, gender: { from: 'ask' } } }), questions: required, profile: said, drafts: d('Fine.') });
  assert.deepEqual([open.unanswered.map((u) => u.label), open.fields.find((f) => f.label === 'Veteran Status').value], [['Gender'], 'I am not a protected veteran']);
});

test('a changed live form stops on a new required field; a new optional field stays empty', () => {
  const sheet = s.buildSheet({ job: mkJobM(), questions: questions(), profile, drafts: d('Fine.') });
  const live = questions().map((q) => ({ label: q.label, required: q.required }));
  assert.equal(s.checkSheet(sheet, live).ok, true);
  assert.match(s.checkSheet(sheet, [...live, { label: 'Expected salary in euros', required: true }]).problems[0], /required field the sheet lacks/);
  assert.equal(s.checkSheet(sheet, [...live, { label: 'Favourite colour', required: false }]).ok, true);
});

test('an answer for one job fills that field of that job; one given for every job or for another job fills nothing by itself: the writer reads it', () => {
  const START = 'When can you start?';
  const SPONSOR = 'Will you now or in the future require sponsorship?';
  const saved = (label, answer, more = {}) => ({ q: labelKey(label), answer, how: 'typed', type: 'input_text', options: null, source: null, ...more });
  const q = [START, SPONSOR].map((label) => ({ label, required: true, type: 'input_text' }));
  const built = (over, answers, drafts) => { const r = s.buildSheet({ job: mkJobM({ key: 'here', ...over }), questions: q, profile: { ...profile, facts: {} }, answers, drafts }); return [r.fields.map((f) => [f.label, f.value, f.tag]), [...r.unmapped, ...r.unanswered].map((u) => u.label)]; };
  const mine = { source: 'here', perJob: true };
  const read = { [normLabel(START)]: { is: 'start_date' }, [normLabel(SPONSOR)]: { from: 'ask' } };
  assert.deepEqual(built({}, [saved(START, 'In May', mine)]), [[[START, 'In May', 'answer']], [SPONSOR]]);
  // brought in at setup, or typed for a job in another country
  for (const more of [{}, { source: 'toronto' }, { source: 'toronto', perJob: true }]) {
    const answers = [saved(START, 'In May', more), saved(SPONSOR, 'No', more)];
    assert.deepEqual(built({ form: {} }, answers), [[], [START, SPONSOR]], 'not read yet: the writer');
    assert.deepEqual(built({ status: 'prepared', form: read }, answers), [[], [START, SPONSOR]], 'read, and left open: the person');
    assert.deepEqual(built({ status: 'prepared', form: read }, answers, { [SPONSOR]: 'Yes' }), [[[SPONSOR, 'Yes', 'new_writing']], [START]], 'the writer\'s answer for this place');
  }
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
const kinds = async (map) => { const { normLabel } = await import('../../skills/everjobs-start/scripts/lib/store.mjs'); return { ...formRead(), ...Object.fromEntries(Object.entries(map).map(([l, v]) => [normLabel(l), v === 'none' ? { from: 'ask' } : { is: v, agree: 'Yes' }])) }; };

test('the writer says what kind each box is: an attestation is covered by the approval, legal terms wait for the person\'s yes unless they let it agree to them, and a box it did not name is an ordinary question', async () => {
  const privacy = { label: PRIVACY, required: true, type: 'multi_value_single_select', options: [PRIVACY_YES] };
  const yesNo = (label) => ({ label, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] });
  const auto = { ...profile, applyMode: 'auto_no_new' };
  const job = mkJobM({ status: 'prepared', form: await kinds({ [PRIVACY]: 'legal', [NEXTDOOR]: 'attest', [DATADOG]: 'none' }) });
  const sheet = s.buildSheet({ job, questions: [privacy, yesNo(NEXTDOOR), yesNo(DATADOG)], profile: auto });
  assert.equal(sheet.fields.some((f) => f.label === PRIVACY), false, 'auto apply with approved new answers never ticks the policy acknowledgment');
  assert.deepEqual(sheet.unanswered.map((u) => [u.label, u.ack]), [[PRIVACY, 'legal'], [DATADOG, undefined]]);
  assert.deepEqual(sheet.fields.map((f) => [f.label, f.value, f.src]), [[NEXTDOOR, 'Yes', 'attest']], 'the accuracy statement is covered by the approval');
  // while the job is prepared, a box waits for the writer's word
  const fresh = s.buildSheet({ job: mkJobM({ form: formRead() }), questions: [yesNo(DATADOG)], profile: auto });
  assert.deepEqual([fresh.unmapped.map((u) => u.label), fresh.fields], [[DATADOG], []]);
  // a box that only the live form has: the writer reads it, or the one who read the page named it; then it is asked, never ticked
  const onPage = (field, p, over = {}) => { const j = mkJobM({ status: 'prepared', sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: p }), ...over }); s.completeFromLive(j, [field], p, [], { rules: [] }); return j.sheet; };
  assert.deepEqual([onPage(privacy, auto).unmapped.map((u) => u.label), onPage({ ...privacy, kind: 'legal' }, auto).unanswered.map((u) => u.ack)], [[PRIVACY], ['legal']]);
  // with the terms permission (all fully auto did, for an older profile), it agrees to legal terms the writer named, for the person
  const full = { ...auto, autoAllow: ['terms'] };
  const agreed = s.buildSheet({ job, questions: [privacy, yesNo(NEXTDOOR), yesNo(DATADOG)], profile: full });
  assert.deepEqual([agreed.unanswered.map((u) => u.label), agreed.fields.map((f) => [f.label, f.value, f.src])], [[DATADOG], [[PRIVACY, PRIVACY_YES, 'legal'], [NEXTDOOR, 'Yes', 'attest']]], 'a box the writer did not name is never ticked by the setting');
  // a required agreement only the live form shows is ticked with the terms setting on
  assert.deepEqual([onPage(privacy, full).fields, onPage({ ...privacy, kind: 'legal' }, full).fields.map((f) => [f.label, f.src])], [[], [[PRIVACY, 'legal']]], 'with no word from a reader nothing is ticked');
  // and a box the writer read as an ordinary question is never a legal box because of its words
  const consentWords = 'Do you consent to a background check?';
  const ordinary = mkJobM({ status: 'prepared', form: await kinds({ [consentWords]: 'none' }) });
  const plain = s.buildSheet({ job: ordinary, questions: [yesNo(consentWords)], profile: full });
  assert.deepEqual(plain.fields.map((f) => f.src), [], 'not filled as a legal term');
  assert.deepEqual(plain.unanswered.map((u) => u.ack), [undefined], 'asked as an ordinary question');
});

test('a legal box the person declined is never ticked by the terms setting, on a prepared form or one found only live', () => {
  const on = { ...profile, applyMode: 'auto_no_new', autoAllow: ['terms'] };
  const LABEL = 'I consent to a background check';
  const norm = (l) => String(l).toLowerCase().replace(/\s+/g, ' ').trim();
  const q = { label: LABEL, required: true, type: 'multi_value_single_select', options: ['I agree', 'I do not agree'] };
  const map = { [norm(LABEL)]: { is: 'legal', agree: 'I agree' } };
  const declined = mkJobM({ declined: { [norm(LABEL)]: 'at' }, form: map });
  const sheet = s.buildSheet({ job: declined, questions: [q], profile: on });
  assert.deepEqual(sheet.fields.map((f) => [f.label, f.value]), [[LABEL, 'I do not agree']], 'the form\'s own decline option, not a tick');
  const ticked = s.buildSheet({ job: mkJobM({ form: map }), questions: [q], profile: on });
  assert.deepEqual(ticked.fields.map((f) => f.value), ['I agree'], 'with no decline the setting ticks it');
  const j = mkJobM({ status: 'prepared', declined: { [norm(LABEL)]: 'at' }, sheet: s.buildSheet({ job: mkJobM(), questions: [], profile: on }) });
  s.completeFromLive(j, [{ id: norm(LABEL), label: LABEL, required: true, type: 'checkbox', kind: 'legal' }], on, [], { rules: [] });
  assert.deepEqual([j.sheet.fields, j.sheet.unanswered.map((u) => u.label)], [[], [LABEL]], 'found only live: asked, not ticked');
});

// ---- an answer given for one job never fills another job's form with wrong data ----------------------------------------------
const typedFor = (label, answer, source, extra = {}) => ({ q: labelKey(label), answer, how: 'typed', type: 'input_text', options: null, source, ...extra });

test('"Referred by" fills only from this company\'s referral, and "how did you hear" from where the job was found', async () => {
  const REF = 'Referred by';
  const HEAR = 'How did you hear about this role?';
  const opts = ['LinkedIn', 'Hacker News', 'Other'];
  // the writer read both fields; it is given who refers the person and where the job was found
  const job = mkJobM({ key: 'beta', status: 'prepared', company: 'Beta', via: 'hn', form: formRead({ [REF]: 'referral', [HEAR]: 'heard_about', 'How did you hear about this job?': 'heard_about' }) });
  const ref = (required) => ({ label: REF, required, type: 'input_text' });
  const hear = { label: HEAR, required: true, type: 'multi_value_single_select', options: opts };
  // what the person typed on a LinkedIn job at Acme
  const acme = [typedFor(REF, 'Jane Doe', 'acme'), typedFor(HEAR, 'LinkedIn', 'acme', { type: hear.type, options: opts })];
  const sh = s.buildSheet({ job, questions: [ref(false), hear], profile, answers: acme });
  assert.deepEqual(sh.fields.map((f) => [f.label, f.value]), [[HEAR, 'Hacker News']], 'no referrer on record at Beta: the optional field stays blank');
  assert.deepEqual(s.buildSheet({ job, questions: [ref(true)], profile, answers: acme }).unanswered.map((u) => u.label), [REF], 'a required one is asked');
  assert.deepEqual(s.buildSheet({ job, questions: [{ label: 'How did you hear about this job?', required: true, type: 'input_text' }], profile, answers: [typedFor('How did you hear about this job?', 'LinkedIn', 'acme')] }).fields.map((f) => f.value), ['Hacker News'], 'with no options: the record\'s phrase');
  // Beta's own referral, and the person's own answer for Beta
  const withRef = { ...profile, referrals: { beta: { company: 'Beta', status: 'pending', referrer: 'Sam Lee' } } };
  assert.deepEqual(s.buildSheet({ job, questions: [ref(true)], profile: withRef, answers: acme }).fields.map((f) => f.value), ['Sam Lee']);
  assert.deepEqual(s.buildSheet({ job, questions: [ref(true)], profile, answers: [...acme, typedFor(REF, 'Nobody', 'beta', { perJob: true })] }).fields.map((f) => [f.value, f.tag]), [['Nobody', 'answer']]);
  // "Change something" on Beta's yes card: the person's answer for Beta wins over the record
  assert.deepEqual(s.buildSheet({ job, questions: [hear], profile, answers: [...acme, typedFor(HEAR, 'Other', 'beta', { type: hear.type, options: opts, perJob: true })] }).fields.map((f) => [f.value, f.tag]), [['Other', 'answer']]);
});

