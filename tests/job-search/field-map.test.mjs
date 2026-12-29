import test from 'node:test';
import assert from 'node:assert/strict';
import { byLabelSheet, mkJob, tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const sheet = byLabelSheet(await import(`${S}sheet.mjs`));
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const { readForm } = await import(`${S}writing.mjs`);
const { partsProblems } = await import(`${S}parts.mjs`);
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
  // a field that came up after the form was prepared goes back to the writer too, before anyone is asked
  const late = sheet.buildSheet({ job: mkJob({ status: 'prepared', form: {} }), questions: [...TRAPS, text('Twitter handle', { required: false })], profile });
  assert.deepEqual(late.fields, []);
  assert.deepEqual([late.unanswered, late.unmapped.length, late.readAgain], [[], TRAPS.length + 1, true]);
});

test('a mapped fact key fills the exact stored value; a key the profile lacks, or a value that is not one of the options, is asked', () => {
  const qs = [text('Legal first name'), text('Contact email'), text('Notice period'), { label: 'Do you live in Toronto?', required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] }];
  const job = mkJob({ status: 'shortlisted', form: { 'legal first name': { is: 'first_name' }, 'contact email': { is: 'email' }, 'notice period': { is: 'notice_period' }, 'do you live in toronto': { is: 'location' } } });
  const sh = sheet.buildSheet({ job, questions: qs, profile });
  assert.deepEqual(sh.fields.map((f) => [f.label, f.value, f.tag]), [['Legal first name', 'Ada', 'fact'], ['Contact email', 'ada@example.test', 'fact']]);
  assert.deepEqual(sh.unanswered.map((u) => [u.label, u.factKey || null, Boolean(u.ask)]), [['Notice period', 'notice_period', false], ['Do you live in Toronto?', null, true]]);
});

test('a choice, or a fact the writer took from what the person said, is a fact; a text of ours waits for a yes', () => {
  const pick = (label, options) => ({ label, required: true, type: 'multi_value_single_select', options });
  const qs = [pick('Years of Python', ['0-2 years', '3+ years']), pick('Current location', ['Canada', 'US']), text('School'), text('Why us?'), text('Current company'), text('Current title'), text('Your email'), text('Years of Go')];
  const said = (answer, is) => ({ ...(is ? { is } : {}), from: 'said', answer });
  const form = { 'years of python': said('3+ years'), 'current location': said('Canada', 'location'), school: { is: 'school' }, 'why us': { from: 'wrote', answer: 'I like compilers.' }, 'current company': said('Placeholder Corp', 'current_company'), 'current title': { is: 'current_title', from: 'wrote', answer: 'Engineer who likes compilers' }, 'your email': said('other@example.test', 'email'), 'years of go': said('4 years') };
  const sh = sheet.buildSheet({ job: mkJob({ status: 'prepared', form }), questions: qs, profile });
  assert.deepEqual(sh.fields.map((f) => [f.label, f.value, f.tag, f.src]), [
    ['Years of Python', '3+ years', 'fact', 'said'],
    ['Current location', 'Canada', 'fact', 'said'], // "Toronto" is saved, and the form has no such option
    ['School', 'Example University', 'fact', undefined], // the writer left the saved fact for code to copy
    ['Why us?', 'I like compilers.', 'new_writing', undefined],
    ['Current company', 'Placeholder Corp', 'fact', 'said'],
    ['Current title', 'Engineer who likes compilers', 'new_writing', undefined], // ours, also in a field about them
    ['Your email', 'other@example.test', 'fact', 'said'], // what the writer took from their words stands
    ['Years of Go', '4 years', 'fact', 'said'],
  ]);
});

test('the writer has the last word on a field: its "ask" keeps the saved fact off the form, an answer with no source counts as ours, and a question about AI is no box', () => {
  const HOW = text('How did you use AI?');
  const MUCH = { label: 'How much did you use AI?', required: true, type: 'multi_value_single_select', options: ['Not at all', 'For edits...', 'For all of it'] };
  const qs = [text('Current location'), text('Favourite colour'), HOW, MUCH].map((q) => ({ ...q, id: store.normLabel(q.label) }));
  assert.deepEqual(partsProblems(qs), [], 'a choice with "..." is a choice');
  const { form } = readForm(qs, { 'current location': { is: 'location', from: 'ask' }, 'favourite colour': { answer: 'Blue' }, 'how did you use ai': { is: 'ai_use', from: 'wrote', answer: 'To fill out this form.' }, 'how much did you use ai': { is: 'ai_use', from: 'said', answer: 'For edits...' } });
  const sh = sheet.buildSheet({ job: mkJob({ status: 'prepared', form }), questions: qs, profile });
  assert.deepEqual([sh.unanswered.map((u) => u.label), sh.fields.map((f) => [f.label, f.value, f.tag])], [['Current location'], [['Favourite colour', 'Blue', 'new_writing'], [HOW.label, 'To fill out this form.', 'new_writing'], [MUCH.label, 'For edits...', 'fact']]]);
});
