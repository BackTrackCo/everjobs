import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const dir = path.join(home, '.tenjin-skills', 'job-search');
const J = (...a) => runJobs(home, a);
const qs = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
const writing = await import('../../skills/everjobs-start/scripts/lib/writing.mjs');
const writeProfile = (p) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(p)); };
// A made-up resume: no real person.
const RESUME = 'Pat Example\n- Led a team of four on the billing rebuild\n- Cut invoice errors by half\n- Wrote the migration plan for the ledger service\n';
const labels = (q) => q.questions[0].options.map((o) => o.label);

test('the resume option shows for a resume the person gave and not for a LinkedIn read by the router', () => {
  for (const given of [{ resumeSource: 'file', resumeText: RESUME }, { resumeSource: 'text', resumeText: RESUME }, { resumeSource: 'link', resumeUrl: 'https://example.com/pat.pdf', resumeText: RESUME }]) {
    assert.deepEqual(labels(qs.writingSampleQuestion(given)), ['Paste some of my writing (Recommended)', 'Use my resume', 'Give a file', 'Skip']);
  }
  assert.equal(qs.writingSampleQuestion({ resumeSource: 'link', resumeUrl: 'https://www.linkedin.com/in/pat-example', resumeText: RESUME }).questions[0].options.some((o) => o.label === 'Use my resume'), false);
  assert.equal(labels(qs.writingSampleQuestion({})).includes('Use my resume'), false, 'no resume, no option');
});

test('J ask writing-sample reads the saved profile', () => {
  writeProfile({ resumeSource: 'text', resumeText: RESUME });
  assert.ok(labels(J('ask', 'writing-sample').json).includes('Use my resume'));
  writeProfile({ resumeSource: 'link', resumeUrl: 'https://linkedin.com/in/pat', resumeText: RESUME });
  assert.ok(!labels(J('ask', 'writing-sample').json).includes('Use my resume'));
});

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
  const form = () => writing.buildWritingRequest({ job: { title: 'Engineer', company: 'Acme' }, questions: [{ label: 'Why us?' }], profile: {} }).prompt;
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
  const upload = writing.buildRoundRequest({ sheets: [{ job, map: [{ label: 'CV', type: 'input_file' }] }], profile: {} }).prompt;
  assert.doesNotMatch(upload, /writing_examples/);
});

const { buildSheet, normMap } = await import('../../skills/everjobs-start/scripts/lib/sheet.mjs');
const { collectFacts, applyFactAnswer, factPages } = await import('../../skills/everjobs-start/scripts/lib/facts.mjs');
const { needsWriter } = await import('../../skills/everjobs-start/scripts/lib/prepare.mjs');

test('a required paste uses the saved text verbatim unless the applicant supplied an override', () => {
  const label = 'Paste here';
  const profile = { resumeText: RESUME, resumeSource: 'text' };
  function build(extra = {}, answers = [], person = profile, overrides = {}) {
    const q = { id: 'paste', label, type: 'textarea', required: true, ...extra };
    const job = { key: 'one', fieldMap: normMap([q], { [label]: 'resume' }), ...overrides };
    return buildSheet({ job, questions: [q], profile: person, answers, drafts: { paste: 'An invented resume' } });
  }
  const old = { q: 'paste here', field: 'paste', how: 'approved', source: 'one', type: 'textarea', answer: 'A previously generated resume' };
  const sheet = build({ maxLength: RESUME.length }, [old]);
  assert.deepEqual(sheet.fields, [{ id: 'paste', label, value: RESUME, required: true, src: 'resume', tag: 'fact' }]);
  assert.deepEqual(sheet.unanswered, []);
  assert.equal(needsWriter(sheet), false);
  assert.deepEqual(build({ type: 'input_file' }).fields, [{ id: 'paste', label, required: true, tag: 'upload', value: '<resume>' }]);
  assert.deepEqual(build({ required: false }).unanswered, []);
  assert.deepEqual(build({ required: false }).fields, []);
  const typed = { ...old, how: 'typed', answer: 'Applicant supplied this.' };
  assert.equal(build({}, [typed]).fields[0].value, typed.answer);
  assert.equal(build({}, [{ ...typed, source: 'two' }]).fields[0].value, RESUME);
  const tooLong = build({ maxLength: RESUME.length }, [{ ...typed, answer: RESUME + 'Additional experience' }]);
  assert.deepEqual(tooLong.fields, [], 'a rejected override must not fall back to the saved resume');
  assert.equal(tooLong.unanswered[0].ask, true);
  for (const missing of [build({}, [old], {}), build({ maxLength: RESUME.length - 1 }), build({}, [], profile, { resumeFile: 'other.pdf' }),
    build({}, [], { resumeSource: 'link', resumeText: 'Extracted profile' }), build({}, [], { resumeSource: 'file', resumeText: 'Model transcription' }),
    build({ options: ['Yes', 'No'] }), build({ type: 'date' })]) {
    assert.deepEqual(missing.fields, []);
    assert.equal(missing.unanswered[0].ask, true);
    assert.equal(needsWriter(missing), false);
  }
});

test('two jobs reuse one paste without questions and a shorter answer stays with its job', () => {
  const q = { id: 'paste', label: 'Résumé text', required: true, type: 'textarea' };
  const profile = { resumeText: RESUME, resumeSource: 'text' };
  const state = { jobs: {} };
  for (const key of ['one', 'two']) {
    const job = { key, status: 'prepared', company: key, questions: [q], fieldMap: normMap([q], { [q.label]: 'resume' }) };
    job.sheet = buildSheet({ job, questions: [q], profile });
    state.jobs[key] = job;
  }
  assert.deepEqual(collectFacts(state), []);
  for (const job of Object.values(state.jobs)) {
    assert.equal(job.sheet.fields[0].value, RESUME);
    job.questions = [{ ...q, maxLength: 50 }];
    job.sheet = buildSheet({ job, questions: job.questions, profile });
  }
  const groups = collectFacts(state);
  assert.equal(groups.length, 2);
  const [{ id, plan }] = factPages(groups);
  const saved = [];
  applyFactAnswer(state, profile, { [id]: plan }, id, 'Short text for one application', (v) => saved.push(v));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].perJob, true);
  assert.equal(saved[0].source, 'one');
});

test('a new resume invalidates the old paste and a manual file changes only its own application', async () => {
  const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const profile = { resumeSource: 'text', resumeText: RESUME };
  writeProfile(profile);
  const q = { id: 'paste', label: 'Paste here', required: true, type: 'textarea' };
  store.updateState((s) => {
    for (const key of ['one', 'two']) {
      const job = { key, status: 'apply_ready', questions: [q], fieldMap: normMap([q], { [q.label]: 'resume' }) };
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
