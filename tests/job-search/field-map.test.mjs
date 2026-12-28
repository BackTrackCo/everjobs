import test from 'node:test';
import assert from 'node:assert/strict';
import { byLabelSheet, mkJob, tmpHome, withFieldIds } from './helpers/env.mjs';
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
  const preparing = sheet.buildSheet({ job: mkJob({ status: 'shortlisted', fieldMap: {} }), questions: TRAPS, profile });
  assert.deepEqual(preparing.fields, []);
  assert.deepEqual(preparing.unmapped.map((u) => u.label), TRAPS.map((q) => q.label));
  assert.match(sheet.checkSheet(preparing).problems.join(' '), /wait for the writer/);
  // the writer mapped them as questions about someone else, or not about a stored fact
  const none = Object.fromEntries(TRAPS.map((q) => [store.normLabel(q.label), { source: 'none' }]));
  const mapped = sheet.buildSheet({ job: mkJob({ status: 'shortlisted', fieldMap: none, mappedAt: '2026-11-30T00:00:00Z' }), questions: TRAPS, profile });
  for (const v of ['ada@example.test', '+15550100', 'https://www.linkedin.com/in/ada-example', 'Example University', 'Toronto']) assert.ok(!values(mapped).includes(v), v);
  assert.deepEqual(prep.writableFields(mapped).map((u) => u.label), TRAPS.slice(0, 4).map((q) => q.label), 'free text goes to the writer');
  assert.deepEqual(mapped.unanswered.filter((u) => u.ask).map((u) => u.label), [TRAPS[4].label], 'a choice is the person\'s');
  // past the prepare step, a field nobody mapped is asked of the person (a required one) or left empty (an optional one)
  const late = sheet.buildSheet({ job: mkJob({ status: 'prepared', fieldMap: {} }), questions: [...TRAPS, text('Twitter handle', { required: false })], profile });
  assert.deepEqual(late.fields, []);
  assert.ok(late.unanswered.every((u) => u.ask));
  assert.equal(late.unanswered.length, TRAPS.length);
});

test('a mapped fact key fills the exact stored value; a key the profile lacks, or a value that is not one of the options, is asked', () => {
  const qs = [text('Legal first name'), text('Contact email'), text('Notice period'), { label: 'Do you live in Toronto?', required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] }];
  const job = mkJob({ status: 'shortlisted', fieldMap: { 'legal first name': { source: 'first_name' }, 'contact email': { source: 'email' }, 'notice period': { source: 'notice_period' }, 'do you live in toronto': { source: 'location' } } });
  const sh = sheet.buildSheet({ job, questions: qs, profile });
  assert.deepEqual(sh.fields.map((f) => [f.label, f.value, f.tag]), [['Legal first name', 'Ada', 'fact'], ['Contact email', 'ada@example.test', 'fact']]);
  assert.deepEqual(sh.unanswered.map((u) => [u.label, u.factKey || null, Boolean(u.ask)]), [['Notice period', 'notice_period', false], ['Do you live in Toronto?', null, true]]);
});

test('the writer answers from what the person said what no stored value fills; a text it wrote for no fact stays new writing', () => {
  const pick = (label, options) => ({ label, required: true, type: 'multi_value_single_select', options });
  const qs = [pick('Years of Python', ['0-2 years', '3+ years']), pick('Notice period', ['None', '2 weeks']), pick('Current location', ['Canada', 'US']), text('School'), text('Why us?'), text('Current company')];
  const map = { 'years of python': 'none', 'notice period': 'notice_period', 'current location': 'location', school: 'school', 'why us': 'none', 'current company': 'current_company' };
  const job = mkJob({ status: 'shortlisted', mappedAt: '2026-11-30T00:00:00Z', fieldMap: Object.fromEntries(Object.entries(map).map(([k, source]) => [k, { source }])) });
  const drafts = { 'Years of Python': '3+ Years', 'Notice period': 'In a month', 'Current location': 'Canada', School: 'Another University', 'Why us?': 'I like compilers.', 'Current company': 'Placeholder Corp' };
  const sh = sheet.buildSheet({ job, questions: qs, profile, drafts });
  assert.deepEqual(sh.fields.map((f) => [f.label, f.value, f.tag, f.src]), [
    ['Years of Python', '3+ years', 'fact', 'said'],
    ['Current location', 'Canada', 'fact', 'said'], // "Toronto" is saved, and the form has no such option
    ['School', 'Example University', 'fact', undefined], // the saved fact comes first
    ['Why us?', 'I like compilers.', 'new_writing', undefined],
    ['Current company', 'Placeholder Corp', 'fact', 'said'],
  ]);
  assert.deepEqual(sh.unanswered.map((u) => u.label), ['Notice period'], 'an answer that is none of the form\'s options is asked');
});

test('the writer\'s map is checked in code: an unknown key, or an option the form does not offer, is no mapping; sensitive stops the job', () => {
  const qs = [text('Hometown'), { label: 'Source', required: true, type: 'multi_value_single_select', options: ['Web', 'Friend'] }, text('Mother\'s maiden name')];
  const ctx = sheet.mapContext(mkJob(), profile);
  const m = sheet.normMap(withFieldIds(qs), { Hometown: 'home_town', Source: { source: 'heard_about', option: 'Newspaper' }, 'Mother\'s maiden name': 'sensitive', Extra: 'email' }, ctx);
  assert.deepEqual(m, { 'mother s maiden name': { source: 'sensitive' } });
  const sh = sheet.buildSheet({ job: mkJob({ status: 'prepared', fieldMap: m }), questions: qs, profile });
  assert.deepEqual(sh.forbidden, ['Mother\'s maiden name']);
  assert.equal(sheet.checkSheet(sh).ok, false);
  // the label stops stay a layer under the map: a forbidden label stops even when the writer named a fact for it
  const dob = sheet.buildSheet({ job: mkJob({ status: 'prepared', fieldMap: { 'date of birth': { source: 'start_date' } } }), questions: [text('Date of birth')], profile: { facts: { start_date: '2027-01-01' } } });
  assert.deepEqual(dob.forbidden, ['Date of birth']);
});
