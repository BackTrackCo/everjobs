import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const dir = path.join(home, '.tenjin-skills', 'job-search');
const J = (...a) => runJobs(home, a);
const writing = await import('../../skills/everjobs-start/scripts/lib/writing.mjs');
const writeProfile = (p) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(p)); };

// A made-up resume: no real person.
const RESUME = 'Pat Example\n- Led a team of four on the billing rebuild\n- Cut invoice errors by half\n- Wrote the migration plan for the ledger service\n';

test('writing sample add --from-resume adds the resume marked as a resume; a LinkedIn read is refused', () => {
  fs.rmSync(path.join(home, '.tenjin-skills', 'writing', 'samples.md'), { force: true });
  writeProfile({ resumeSource: 'link', resumeUrl: 'https://linkedin.com/in/pat', resumeText: RESUME });
  assert.equal(J('writing', 'sample', 'add', '--from-resume').code, 2);
  writeProfile({ resumeSource: 'text', resumeText: RESUME });
  assert.equal(J('writing', 'sample', 'add', '--text', RESUME, '--format', 'resume').code, 2);
  const r = J('writing', 'sample', 'add', '--from-resume');
  assert.equal(r.code, 0);
  assert.equal(r.json.added, true);
  const shown = J('writing', 'sample', 'show').json.samples;
  assert.match(shown, /^## \d{4}-\d{2}-\d{2} \(resume\)\n/);
  assert.match(shown, /billing rebuild/);
});

test('a reviewed resume supplies vocabulary while the rest of the resume stays out of the example', () => {
  J('writing', 'sample', 'remove');
  writeProfile({ resumeSource: 'text', resumeText: RESUME });
  const r = J('writing', 'sample', 'add', '--from-resume');
  assert.match(r.json.excerpts.resume, /billing rebuild/);
  assert.doesNotMatch(r.json.excerpts.resume, /Pat Example/);
  const form = () => writing.buildRoundRequest({ sheets: [{ job: { title: 'Engineer', company: 'Acme' }, fields: [{ label: 'Why us?' }] }], profile: {} }).prompt;
  assert.doesNotMatch(form(), /billing rebuild/);
  assert.equal(J('writing', 'sample', 'approve', '--hash', r.json.hash).code, 0);
  assert.match(form(), /borrow only vocabulary and tone/);
  assert.match(form(), /billing rebuild/);
  const prose = J('writing', 'sample', 'add', '--text', 'This is how I write in paragraphs.');
  assert.equal(J('writing', 'sample', 'approve', '--hash', prose.json.hash).code, 0);
  assert.match(form(), /how I write in paragraphs/);
  assert.doesNotMatch(form(), /billing rebuild/);
  const job = { key: 'a', title: 'Engineer', company: 'Acme' };
  const fields = [{ label: 'Which project on your résumé would you expand on?', type: 'textarea' }];
  const projectPrompt = writing.buildRoundRequest({ sheets: [{ job, fields }], profile: {} }).prompt;
  assert.doesNotMatch(projectPrompt, /billing rebuild/);
  assert.match(projectPrompt, /how I write in paragraphs/);
  const upload = writing.buildRoundRequest({ sheets: [{ job, fields: [{ label: 'CV', type: 'input_file' }] }], profile: {} }).prompt;
  assert.doesNotMatch(upload, /writing_examples/);
});

const { buildSheet } = await import('../../skills/everjobs-start/scripts/lib/sheet.mjs');

test('a new resume invalidates the old paste and a manual file changes only its own application', async () => {
  const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const profile = { resumeSource: 'text', resumeText: RESUME };
  writeProfile(profile);
  const q = { id: 'paste', label: 'Paste here', required: true, type: 'textarea' };
  store.updateState((s) => {
    for (const key of ['one', 'two']) {
      const job = { key, status: 'apply_ready', questions: [q], form: { paste: { is: 'resume', from: 'ask' } } };
      job.sheet = buildSheet({ job, questions: [q], profile });
      s.jobs[key] = job;
      s.approvals[key] = { sheetHash: job.sheet.hash };
    }
  });
  const file = path.join(home, 'other.pdf');
  fs.writeFileSync(file, '%PDF other');
  assert.equal(J('resume', 'job', 'one', '--file', file).code, 0);
  const after = store.loadState();
  assert.equal(after.approvals.one, undefined);
  assert.deepEqual(after.jobs.one.sheet.fields, []);
  assert.equal(after.jobs.one.sheet.unanswered[0].ask, true);
  assert.equal(after.jobs.two.sheet.fields[0].value, RESUME);
  assert.equal(after.approvals.two.sheetHash, after.jobs.two.sheet.hash);
  assert.equal(J('resume', 'set', '--text', 'Updated resume').code, 0);
  const updated = store.loadState();
  assert.equal(updated.approvals.two, undefined);
  assert.equal(updated.jobs.two.sheet.fields[0].value, 'Updated resume');
  assert.deepEqual(updated.jobs.one.sheet.fields, []);
});
