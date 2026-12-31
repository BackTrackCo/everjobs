import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeFetch, fixture, mkJob, tmpHome, noReferrals, byLabelSheet } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const prep = await import(`${S}prepare.mjs`);
const writing = await import(`${S}writing.mjs`);
const { buildSheet, restsOn } = byLabelSheet(await import(`${S}sheet.mjs`));
const NOW = Date.parse('2026-11-24T20:00:00Z');
const empty = { rules: [], lessons: [] };
const reset = (jobs = [], extra = {}) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] } }, extra); for (const j of jobs) s.jobs[j.key] = j; });
  noReferrals();
};

// ---- item 7: prepare and the round's writer ----------------------------------------------------
const qs = [{ label: 'First name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }, { label: 'Resume', required: true, type: 'input_file' }];
const writes = [...qs, { label: 'Why do you want to work here?', required: true, type: 'textarea', maxLength: 500 }];
const profile = { facts: { first_name: 'Sam', email: 'sam@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', resumeText: 'text' };

test('a Greenhouse job gets its questions from the board in code; a failed fetch leaves a model item', async () => {
  const g = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/81', status: 'shortlisted' });
  reset([g]);
  const q = fixture('greenhouse-questions.json');
  const f = fakeFetch({ 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/81?questions=true': q });
  await prep.prepareInCode({ fetch: f, profile });
  assert.ok(store.loadState().jobs[g.key].questions.length > 0, 'questions read by code');
  reset([mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/82', status: 'shortlisted' })]);
  await prep.prepareInCode({ fetch: fakeFetch({}), profile });
  assert.deepEqual(work.buildWorkList(store.loadState(), empty, NOW, profile).items.map((i) => i.reason), ['prepare_due']);
});

test('one writer call per round covers the sheets, the new leads and the contacts; its result lands in code', () => {
  const b = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/72', status: 'shortlisted', questions: writes });
  reset([b]);
  const sheet = syncSheet(b);
  store.updateState((s) => {
    s.jobs[b.key].sheet = sheet;
    s.jobs[b.key].needsWriting = true;
    s.leads = [{ url: 'https://x.com/someone/status/1', key: 'x:1', channel: 'x', author: 'someone', employer: 'Acme', role: 'Engineer', excerpt: 'hiring', status: 'new', intro: null }];
    s.contacts[b.key] = [{ name: 'Person A', title: 'CTO', sourceUrl: 'https://example.test/a', how: 'DM', cares: 'speed', channel: 'x' }];
  });
  const st = store.loadState();
  const req = writing.buildRoundRequest({ sheets: [{ job: st.jobs[b.key], fields: sheet.unmapped.map((u) => writes.find((q) => q.label === u.label)) }], leads: st.leads, intros: [{ job: st.jobs[b.key], contacts: st.contacts[b.key] }], profile, rulesText: '' });
  assert.equal(req.model, 'opus');
  assert.deepEqual(req.counts, { sheets: 1, leads: 1, intros: 1 });
  assert.equal((req.prompt.match(/<data>/g) || []).length, 1, 'one call');
  const result = writing.parseRoundResult(JSON.stringify({ forms: { [b.key]: { 'Why do you want to work here?': { from: 'wrote', answer: 'I like building careful systems.' } } }, leads: { 'https://x.com/someone/status/1': { text: 'Hi, I saw your post.' } }, intros: { [b.key]: { 'Person A': { text: 'Hello Person A.' } } } }));
  const out = store.updateState((s) => {
    const r = prep.applyForms(s, result.forms, profile, [{ key: b.key, saw: restsOn(b, profile), fields: sheet.unmapped }]);
    store.applyOp(s, { op: 'intro', key: b.key, name: 'Person A', text: result.intros[b.key]['Person A'].text });
    return r;
  });
  assert.equal(out.written, 1);
  assert.equal(store.loadState().jobs[b.key].status, 'apply_ready', 'the sheet was rebuilt, checked and advanced in code');
  assert.equal(store.loadState().contacts[b.key][0].intro.text, 'Hello Person A.');
});

function syncSheet(job) {
  return { ...buildSheet({ job, questions: job.questions, profile, answers: [] }), passed: false };
}
