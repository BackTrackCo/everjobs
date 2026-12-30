// A form is asked about like any question, and what the person said once is used: no answer is refused for its words, and no ID number stops
// a job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ANSWERS, FIELDS, FREE, WHY, doc, field, home } from './helpers/env.mjs';

test('an ID number, a birth date and a bank account are asked like any question, and their words answer them', () => {
  for (const [label, value] of [['National ID number', '123-45-6789'], ['Date of birth', '1990-01-02'], ['Bank account number (IBAN)', 'GB00TEST0000001']]) {
    const words = `My ${label}: ${value}`;
    const h = home({ document: doc({ text: `${FREE}\n${words}` }) });
    h.add('a');
    h.form('a', [...FIELDS, field('q', label)]);
    const waiting = h.answers('a', [...ANSWERS, { id: 'q', by: 'none', ask: `${label}?` }]);
    assert.equal(waiting.waits.length, 1, label);
    const r = h.answers('a', [...ANSWERS, { id: 'q', kind: 'fact', by: 'words', value, words }]);
    assert.equal(r.next, 'fill', `${label} ${JSON.stringify(r)}`);
  }
});

test('a written text is not refused for a number, a link or brackets in it', () => {
  for (const value of ['I have 12 years with Go.', `${WHY} See https://example.org/work.`, 'I want to join [the team].']) {
    const h = home();
    h.add('a'); h.form('a', FIELDS);
    const r = h.answers('a', [...ANSWERS.slice(0, 3), { id: 'why', kind: 'open', by: 'written', value, gap: '' }]);
    assert.equal(r.next, 'fill', `${value} ${JSON.stringify(r)}`);
  }
});
