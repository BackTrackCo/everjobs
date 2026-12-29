import test from 'node:test';
import assert from 'node:assert/strict';
import { byLabelSheet, mkJob, tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const sheet = byLabelSheet(await import(`${S}sheet.mjs`));
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const profile = { facts: { first_name: 'Ada', email: 'ada@example.test', phone: '+15550100', linkedin: 'https://www.linkedin.com/in/ada-example', school: 'Example University', location: 'Toronto' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', resumeText: 'Ada builds compilers.' };
const text = (label, extra = {}) => ({ label, required: true, type: 'input_text', ...extra });

// The labels a word list used to fill with the person's own facts.
const TRAPS = [text('Referrer\'s email'), text('Emergency contact phone'), text('Hiring manager\'s LinkedIn'), text('What school district do you live in?'), { label: 'Are you willing to relocate to our New York location?', required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] }];
const values = (sh) => sh.fields.map((f) => f.value);

test('no label is filled by its words: an unmapped field waits for the writer, then is asked, never filled with the person\'s facts', () => {
  const preparing = sheet.buildSheet({ job: mkJob({ status: 'shortlisted', form: {} }), questions: TRAPS, profile });
  assert.deepEqual(preparing.fields, []);
  assert.deepEqual(preparing.unmapped.map((u) => u.label), TRAPS.map((q) => q.label));
  assert.match(sheet.checkSheet(preparing).problems.join(' '), /wait for the writer/);
  // the writer read them as questions about someone else, or not about a stored fact, and could not answer
  const none = Object.fromEntries(TRAPS.map((q) => [store.normLabel(q.label), { from: 'ask' }]));
  const mapped = sheet.buildSheet({ job: mkJob({ status: 'prepared', form: none }), questions: TRAPS, profile });
  for (const v of ['ada@example.test', '+15550100', 'https://www.linkedin.com/in/ada-example', 'Example University', 'Toronto']) assert.ok(!values(mapped).includes(v), v);
  assert.deepEqual([mapped.unanswered.filter((u) => u.ask).map((u) => u.label), prep.needsWriter(mapped)], [TRAPS.map((q) => q.label), false], 'asked, not sent round again');
  // past the prepare step, a field nobody mapped is asked of the person (a required one) or left empty (an optional one)
  const late = sheet.buildSheet({ job: mkJob({ status: 'prepared', form: {} }), questions: [...TRAPS, text('Twitter handle', { required: false })], profile });
  assert.deepEqual(late.fields, []);
  assert.ok(late.unanswered.every((u) => u.ask));
  assert.equal(late.unanswered.length, TRAPS.length);
});

test('a mapped fact key fills the exact stored value; a key the profile lacks, or a value that is not one of the options, is asked', () => {
  const qs = [text('Legal first name'), text('Contact email'), text('Notice period'), { label: 'Do you live in Toronto?', required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] }];
  const job = mkJob({ status: 'shortlisted', form: { 'legal first name': { is: 'first_name', from: 'ask' }, 'contact email': { is: 'email', from: 'ask' }, 'notice period': { is: 'notice_period', from: 'ask' }, 'do you live in toronto': { is: 'location', from: 'ask' } } });
  const sh = sheet.buildSheet({ job, questions: qs, profile });
  assert.deepEqual(sh.fields.map((f) => [f.label, f.value, f.tag]), [['Legal first name', 'Ada', 'fact'], ['Contact email', 'ada@example.test', 'fact']]);
  assert.deepEqual(sh.unanswered.map((u) => [u.label, u.factKey || null, Boolean(u.ask)]), [['Notice period', 'notice_period', false], ['Do you live in Toronto?', null, true]]);
});

test('a choice, or a fact the writer took from what the person said, is a fact; a text of ours, and any text in a field that is nothing on the list, waits for a yes', () => {
  const pick = (label, options) => ({ label, required: true, type: 'multi_value_single_select', options });
  const qs = [pick('Years of Python', ['0-2 years', '3+ years']), pick('Current location', ['Canada', 'US']), text('School'), text('Why us?'), text('Current company'), text('Current title'), text('Your email'), text('Years of Go')];
  const said = (answer, is) => ({ ...(is ? { is } : {}), from: 'said', answer });
  const form = { 'years of python': said('3+ years'), 'current location': said('Canada', 'location'), school: { is: 'school', from: 'ask' }, 'why us': { from: 'wrote', answer: 'I like compilers.' }, 'current company': said('Placeholder Corp', 'current_company'), 'current title': { is: 'current_title', from: 'wrote', answer: 'Engineer who likes compilers' }, 'your email': said('other@example.test', 'email'), 'years of go': said('4 years') };
  const sh = sheet.buildSheet({ job: mkJob({ status: 'prepared', form }), questions: qs, profile });
  assert.deepEqual(sh.fields.map((f) => [f.label, f.value, f.tag, f.src]), [
    ['Years of Python', '3+ years', 'fact', 'said'],
    ['Current location', 'Canada', 'fact', 'said'], // "Toronto" is saved, and the form has no such option
    ['School', 'Example University', 'fact', undefined], // the writer left the saved fact for code to copy
    ['Why us?', 'I like compilers.', 'new_writing', undefined],
    ['Current company', 'Placeholder Corp', 'fact', 'said'],
    ['Current title', 'Engineer who likes compilers', 'new_writing', undefined], // ours, also in a field about them
    ['Your email', 'ada@example.test', 'fact', undefined], // how to reach the person is always the saved value
    ['Years of Go', '4 years', 'new_writing', undefined],
  ]);
});

test('a field the writer calls private stops the job when it is required, and the words of a birth date stop it whatever the writer says', () => {
  const sh = sheet.buildSheet({ job: mkJob({ status: 'prepared', form: { 'mother s maiden name': { is: 'private', from: 'ask' } } }), questions: [text('Mother\'s maiden name')], profile });
  assert.deepEqual([sh.forbidden, sheet.checkSheet(sh).ok], [['Mother\'s maiden name'], false]);
  // a forbidden label stops even when the writer named a fact for it
  const dob = sheet.buildSheet({ job: mkJob({ status: 'prepared', form: { 'date of birth': { is: 'start_date', from: 'ask' } } }), questions: [text('Date of birth')], profile: { facts: { start_date: '2027-01-01' } } });
  assert.deepEqual(dob.forbidden, ['Date of birth']);
});
