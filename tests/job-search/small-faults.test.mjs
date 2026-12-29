// Small faults that the last check of the pull request found.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { ANSWERS, doc, field, FIELDS, home, words } from './helpers/env.mjs';

test('a try again is not promised for a job whose send nobody can tell about', () => {
  const h = home();
  h.ready('a');
  h.must('result', 'a', 'sent', '--person', 'I sent it');
  h.change((s) => { s.jobs.a.end.outcome = 'unknown'; s.jobs.a.stop = { kind: 'bot_check', words: '', at: new Date().toISOString() }; });
  const [r] = h.must('ok', 'a', '--again', '--words', 'try it again').jobs;
  assert.deepEqual([r.again, r.why], [undefined, 'unknown']);
});
