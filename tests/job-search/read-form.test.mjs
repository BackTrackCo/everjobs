// read-form.js on a made page, with invented words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, readForm } from './helpers/page.mjs';

const box = (id, label, attrs = {}) => h('div', {}, h('label', { for: id }, label), h('input', { id, type: 'text', ...attrs }));

test('the script lists a plain form with its marks, options and values', () => {
  const { fields } = readForm(h('form', {},
    box('name', 'Full name *', { $: { value: 'Robin Vale' } }), box('site', 'Website', { maxlength: '100' }),
    h('div', {}, h('label', { for: 'heard' }, 'How did you hear?'), h('select', { id: 'heard' }, h('option', { value: '' }, 'Select...'), h('option', { $: { checked: true } }, 'A friend'), h('option', {}, 'A meetup'))),
    h('fieldset', {}, h('legend', {}, 'Do you need a visa? *'), ...['Yes', 'No'].map((x) => h('label', {}, h('input', { type: 'radio', name: 'visa', $: { checked: x === 'No' } }), x)))));
  assert.deepEqual(fields.map(({ n, ...f }) => f), [
    { id: 'name', label: 'Full name', required: true, type: 'input_text', value: 'Robin Vale' },
    { id: 'site', label: 'Website', required: false, type: 'input_text', maxLength: 100, value: '' },
    { id: 'heard', label: 'How did you hear?', required: false, type: 'multi_value_single_select', options: ['A friend', 'A meetup'], value: 'A friend' },
    { id: 'visa', label: 'Do you need a visa?', required: true, type: 'multi_value_single_select', options: ['Yes', 'No'], value: ['No'] },
  ]);
});

test('a password is never read, and aria-required marks a control or its whole group as required', () => {
  const radios = (name, legend, attrs, each = {}) => h('fieldset', attrs, h('legend', {}, legend), ...['Yes', 'No'].map((x) => h('label', {}, h('input', { type: 'radio', name, ...each }), x)));
  const { fields } = readForm(h('form', {},
    box('secret', 'Password', { type: 'password', $: { value: 'invented-secret' } }),
    box('city', 'City', { 'aria-required': 'true' }),
    radios('relocate', 'Would you move?', {}, { 'aria-required': 'true' }),
    radios('travel', 'Can you travel?', { 'aria-required': 'true' })));
  assert.deepEqual(fields.map((f) => [f.id, f.required, 'value' in f]), [['secret', false, false], ['city', true, true], ['relocate', true, true], ['travel', true, true]]);
});

test('a list that the page draws itself is marked, and words typed into it are no value', () => {
  const [city, plain] = readForm(h('form', {},
    h('div', {}, h('label', { for: 'city' }, 'City *'), h('div', {}, h('input', { id: 'city', type: 'text', role: 'combobox', $: { value: 'Tor' } }))),
    h('div', {}, h('label', { for: 'plain' }, 'Office'), h('select', { id: 'plain' }, h('option', {}, 'Remote'))))).fields;
  assert.deepEqual([city.n, city.drawn, city.shows, 'value' in city], ['1/2', true, 'Tor', false]);
  assert.deepEqual([plain.n, 'drawn' in plain, plain.value], ['2/2', false, 'Remote']);
});

test('the longest lists give way, so a long form arrives whole, and only the frames that show are named', () => {
  const select = (id, count) => h('div', {}, h('label', { for: id }, id), h('select', { id }, Array.from({ length: count }, (_, i) => h('option', {}, `${id} number ${i} with a longer name`))));
  const { fields, frames } = readForm(h('form', {}, select('school', 3000), select('heard', 300), box('after', 'A question after the lists')),
    h('iframe', { title: 'a puzzle' }), h('iframe', { title: 'loaded hidden', $: { hidden: true } }));
  assert.deepEqual(fields.map((f) => [f.n, f.id, f.many ?? null, f.options?.flat().length ?? null]), [['1/3', 'school', 3000, null], ['2/3', 'heard', null, 300], ['3/3', 'after', null, null]]);
  assert.ok(JSON.stringify({ fields, frames }).length <= 30000);
  assert.deepEqual(frames, [{ title: 'a puzzle', size: '300x40' }]);
});

test('words typed in a list that still stands open are no pick, and a picked value beside an input still shows', () => {
  // As a select widget draws it: typed words take the place of the prompt, and a picked value stands beside the empty input.
  const drawn = (id, held, typed = '', open = false) => h('div', {}, h('label', { for: id }, id), h('div', {}, h('div', {}, ...(held ? [h('div', {}, held)] : []),
    h('div', {}, h('input', { id, type: 'text', role: 'combobox', 'aria-expanded': String(open), $: { value: typed } })))));
  const { fields } = readForm(h('form', {}, drawn('school', null, 'Maple Code Bootcamp', true), drawn('degree', 'Bachelor'), drawn('lang', 'German', 'Fre', true), drawn('city', null, 'Toronto, Canada')));
  assert.deepEqual(fields.map((f) => [f.id, f.shows, f.value]), [['school', '', ''], ['degree', 'Bachelor', undefined], ['lang', 'German', undefined], ['city', 'Toronto, Canada', undefined]]);
});
