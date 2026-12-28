// The sending path, after a review: each case is a way that a form went out twice, on an old yes, or with a wrong choice.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { writeRecord } from '../../skills/everjobs-thin/scripts/lib/store.mjs';
import { ANSWERS, doc, field, FIELDS, home, seen, words } from './helpers.mjs';

const listed = (h, key) => h.must('list').jobs.find((j) => j.key === key);
test('R1 the same page of one company under another title is one application', () => {
  const h = home();
  const careers = { company: 'Acme', url: 'https://acme.example.org/careers' };
  h.ready('a', careers);
  h.ready('b', { ...careers, title: 'Backend Engineer (Remote)' });
  const step = h.begin('a');
  assert.equal(h.start('b', 't2').why, 'out');
  assert.equal(h.check('a', step).ok, true);
  h.result(step.step, 'sent');
  const r = h.start('b', 't2');
  assert.deepEqual([r.why, r.tell], ['needs_yes', ['this company had an application from the same page']]);
  h.ok(r.ref, '--told');
  assert.equal(h.start('b', 't2').ok, true);
});
