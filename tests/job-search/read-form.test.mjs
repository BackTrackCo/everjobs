// read-form.js on made pages. The markup follows six public application forms, with invented words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, readForm } from './helpers/page.mjs';

const box = (id, label, attrs = {}) => h('div', {}, h('label', { for: id }, label), h('input', { id, type: 'text', ...attrs }));
const by = (page, id) => page.fields.find((f) => f.id === id);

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
test('of the frames only those on show are named: a check that a site loads hidden is none', () => {
  const frame = (title, $, up = {}) => h('div', { $: up }, h('iframe', { title, $ }));
  const form = box('name', 'Full name *');
  // As the two pages had them where a reader stopped for nothing.
  const hidden = [frame('reCAPTCHA', { size: [256, 60] }, { invisible: true }), frame('recaptcha challenge expires in two minutes', { size: [1198, 150] }, { invisible: true }),
    frame('Widget containing checkbox for hCaptcha security challenge', { size: [1200, 646], invisible: true }), frame('', { hidden: true, size: [0, 0] }), frame('far off', { size: [300, 300], at: [0, -9999] }), frame('see-through', { size: [300, 300], clear: true })];
  assert.deepEqual(readForm(form, ...hidden).frames, []);
  assert.deepEqual(readForm(form, ...hidden, frame('recaptcha challenge expires in two minutes', { size: [400, 580], at: [10, 10] })).frames, [{ title: 'recaptcha challenge expires in two minutes', size: '400x580' }]);
});
test('a list of thousands leaves room for the fields after it, and a short list keeps its options', () => {
  const list = (id, label, names) => h('div', {}, h('label', { for: id }, label), h('select', { id }, h('option', { value: '' }, 'Select...'), ...names.map((x) => h('option', {}, x))));
  const { text, fields } = readForm(h('form', {}, box('name', 'Full name *'), list('uni', 'University *', Array.from({ length: 3302 }, (_, i) => `University of Example ${i}`)), list('years', 'Years of work *', ['0 to 2', '3 or more']), box('why', 'Why us? *')));
  assert.ok(text.length < 50000, `${text.length} characters`);
  assert.deepEqual(fields.map((f) => [f.n, f.id, f.options?.length, f.many]), [['1/4', 'name', undefined, undefined], ['2/4', 'uni', undefined, 3302], ['3/4', 'years', 2, undefined], ['4/4', 'why', undefined, undefined]]);
});
test('a list that the page draws itself is named as one, and what stands in it is never given as its value', () => {
  // The markup of the drawn lists on two of the forms: the input holds only typed words, the choice or the prompt stands beside it.
  const drawn = (id, label, beside, typed = '') => {
    const values = h('div', {}, h('div', {}, beside), h('div', {}, h('input', { id, type: 'text', role: 'combobox', $: { value: typed } })));
    const list = h('div', {}, values, h('div', {}, h('button', {}, h('svg', {}))));
    return h('div', {}, h('label', { for: id }, label), h('div', {}, h('span', { 'aria-live': 'polite' }, 'option focused'), list, h('input', { required: '', tabindex: '-1', 'aria-hidden': 'true' })));
  };
  const { fields } = readForm(h('form', {}, drawn('country', 'Country *', 'United States of America'), drawn('degree', 'Degree *', 'Select...'), drawn('veteran', 'Veteran status', 'Select...', 'I do not'), box('city', 'City *', { role: 'combobox', placeholder: 'Start typing...', $: { value: 'Toronto, Canada' } })));
  assert.deepEqual(fields.map((f) => [f.id, f.type, f.drawn, f.shows, 'value' in f]), [
    ['country', 'multi_value_single_select', true, 'United States of America', false],
    ['degree', 'multi_value_single_select', true, 'Select...', false],
    ['veteran', 'multi_value_single_select', true, 'I do not Select...', false],
    ['city', 'multi_value_single_select', true, 'Toronto, Canada', false],
  ]);
});
