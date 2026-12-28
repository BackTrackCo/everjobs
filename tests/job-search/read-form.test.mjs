// read-form.js on a made page, with invented words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, readForm } from './helpers/page.mjs';

const box = (id, label, attrs = {}) => h('div', {}, h('label', { for: id }, label), h('input', { id, type: 'text', ...attrs }));

test('the script lists a plain form with its marks, options and values', () => {
  const fields = readForm(h('form', {},
    box('name', 'Full name *', { $: { value: 'Robin Vale' } }), box('site', 'Website', { maxlength: '100' }),
    h('div', {}, h('label', { for: 'heard' }, 'How did you hear?'), h('select', { id: 'heard' }, h('option', { value: '' }, 'Select...'), h('option', { $: { checked: true } }, 'A friend'), h('option', {}, 'A meetup'))),
    h('fieldset', {}, h('legend', {}, 'Do you need a visa? *'), ...['Yes', 'No'].map((x) => h('label', {}, h('input', { type: 'radio', name: 'visa', $: { checked: x === 'No' } }), x)))));
  assert.deepEqual(fields, [
    { id: 'name', label: 'Full name', required: true, type: 'input_text', value: 'Robin Vale' },
    { id: 'site', label: 'Website', required: false, type: 'input_text', maxLength: 100, value: '' },
    { id: 'heard', label: 'How did you hear?', required: false, type: 'multi_value_single_select', options: ['A friend', 'A meetup'], value: 'A friend' },
    { id: 'visa', label: 'Do you need a visa?', required: true, type: 'multi_value_single_select', options: ['Yes', 'No'], value: ['No'] },
  ]);
});
