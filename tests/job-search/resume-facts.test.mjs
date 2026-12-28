import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, tmpHome, byLabelSheet } from './helpers/env.mjs';
tmpHome();

// ---- contact facts are taken from the saved resume before the person is asked ------------------------------------------------
const resumeFx = await import('../../skills/everjobs-start/scripts/lib/personal.mjs');
const sheetFx = byLabelSheet(await import('../../skills/everjobs-start/scripts/lib/sheet.mjs'));
const FORM = [{ label: 'First Name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }];

test('a resume with two emails keeps the ask, and a saved fact always wins', () => {
  const two = { resumeText: 'a@example.com and b@example.org', facts: { first_name: 'Ana' } };
  assert.equal(resumeFx.resumeFacts(two).email, undefined);
  const sheet = sheetFx.buildSheet({ job: mkJob({ status: 'prepared' }), questions: FORM, profile: two, answers: [], drafts: {} });
  assert.deepEqual(sheet.unanswered.map((u) => u.factKey), ['email']);
  const saved = { resumeText: 'a@example.com', facts: { first_name: 'Ana', email: 'mine@example.net' } };
  assert.deepEqual(resumeFx.missingFromResume(saved), {});
});
