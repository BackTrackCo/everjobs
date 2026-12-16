import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, noReferrals, runJobs, tmpHome } from './helpers/env.mjs';
import { projectGap, withProject } from '../../skills/everjobs-start/scripts/lib/projects.mjs';

const lib = '../../skills/everjobs-start/scripts/lib/';
const store = await import(lib + 'store.mjs');
const { prepareInCode } = await import(lib + 'prepare.mjs');
const { loadAnswers } = await import(lib + 'answers.mjs');
const { loadOverlay } = await import(lib + 'overlay.mjs');
const { buildWorkList } = await import(lib + 'work.mjs');
const { readProfile } = await import(lib + 'watcher.mjs');
const field = 'What did you report and how did you check the result?';
const other = 'Who used it?';
const resume = 'Player reporting | Built a report with a season filter. Used SQL to count player IDs.';
const note = 'I checked the totals against a PivotTable for each season.';
const gap = { project: 'Player reporting', missing: 'check' };
const project = 'project_player_reporting';
const q = (label, extra = {}) => ({ label, type: 'textarea', required: true, ...extra });
const result = (key, value) => ({
  map: { [key]: { [field]: 'none', [other]: 'none' } },
  answers: { [key]: { [field]: value, [other]: 'Our statistics team.' } },
});
const data = (prompt) => JSON.parse(prompt.split('<data>\n')[1].split('\n</data>')[0]);
const prompt = (r) => r.prompt || r.parts[0].prompt;

// Each command runs in a fresh process with the same isolated profile. No network or live writer.
async function fixture({ paid = false, facts = {}, applyMode = 'attended', value = gap, required = true } = {}) {
  const home = tmpHome();
  const run = (...args) => runJobs(home, args, { offline: true });
  const J = (...args) => {
    const r = run(...args);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    return r.json;
  };
  const issue = () => J('write-prompt', '--round');
  function submit(req, output, ...flags) {
    const file = path.join(home, 'result.json');
    fs.writeFileSync(file, JSON.stringify(output));
    const writer = req.writer === 'neon' ? ['--writer', 'neon', '--part-id', req.parts[0].id, '--spent', '12000'] : [];
    return run('write-result', '--round', '--result', file, ...writer, ...flags);
  }
  const add = async (key, questions, company) => {
    const job = mkJob({ key, status: 'shortlisted', company, fieldMap: {}, questions, contactTitles: [] });
    store.updateState((s) => { s.jobs[key] = job; });
    await prepareInCode({ fetch: null, profile: readProfile() });
    return job;
  };
  noReferrals();
  J('profile', 'set', JSON.stringify({ facts: { first_name: 'Pat', ...facts }, resumeText: resume, applyMode }));
  J('writing', 'sample', 'skip');
  store.updateState((s) => {
    s.tenjin = { status: 'ready', balanceCents: 500 };
    s.money = { answer: 'pick', features: paid ? ['writing'] : [] };
  });
  const first = await add('one', [q(field, { maxLength: 250, required }), q(other)], 'First employer');
  const start = issue();
  const r = submit(start, result(first.key, value));
  assert.equal(r.code, 0, r.stdout);
  const get = () => store.loadState().jobs.one;
  const ask = J('ask', 'facts');
  return { get, J, run, add, submit, issue, start, ask, id: ask.cards?.[0]?.ids[0] };
}

for (const paid of [false, true]) test((paid ? 'Neon' : 'Opus') + ' uses a project clarification once, then remembers the fact for a differently worded question', async () => {
  const { get, J, run, add, submit, issue, start, ask, id } = await fixture({ paid });
  assert.equal(start.writer, paid ? 'neon' : 'opus');
  assert.match(prompt(start), /"missing"/);
  assert.equal(get().sheet.passed, false);
  assert.equal(readProfile().facts[project], undefined, 'a writer can ask, never save');
  assert.match(ask.cards[0].questions[0].question, /How did you check your work on Player reporting/);
  assert.ok(!ask.cards[0].questions[0].question.includes(field));
  assert.equal(ask.projects[0].project, project);
  assert.match(J('ask', 'approval', '--key', 'one').next, /J ask facts/);
  const saved = J('facts', 'answer', id, note);
  assert.equal(saved.saved, project);
  assert.equal(readProfile().facts[project], note);
  assert.equal(loadAnswers().entries.length, 0);
  assert.equal(get().drafts[field], null);
  assert.equal(get().sheet.passed, false);
  assert.equal(run('facts', 'answer', id, 'A late reply').code, 2);
  assert.equal(J('ask', 'facts').rewrite, true);
  assert.equal(J('ask', 'approval', '--key', 'one').questions.length, 0);
  assert.ok(buildWorkList(store.loadState(), loadOverlay(), Date.now(), readProfile()).items.some((i) => i.key === 'one' && i.reason === 'prepare_due'));
  const req = issue();
  assert.equal(req.writer, start.writer);
  assert.ok(prompt(req).includes(note) && prompt(req).includes(resume));
  const work = data(prompt(req));
  assert.equal(work.answers.length, 1);
  const [{ job, fields }] = work.answers;
  assert.deepEqual(fields, [{ field, limit: 250 }]);
  assert.equal(work.leads.length + work.intros.length, 0);
  const final = 'I counted players in SQL and checked the season totals against an Excel PivotTable.';
  const output = { answers: { [job]: { [field]: final, [other]: 'Do not change this field.' } } };
  const written = submit(req, output);
  assert.equal(written.code, 0, written.stdout);
  assert.equal(written.json.acceptedAnswers, 1);
  assert.equal(get().status, 'apply_ready');
  assert.equal(get().drafts[other], 'Our statistics team.');
  assert.equal(get().sheet.fields.find((x) => x.label === field).tag, 'new_writing');
  assert.equal(get().drafts[field], final);
  assert.equal(store.loadState().approvals.one, undefined);
  assert.equal(J('ask', 'facts').count, 0);
  const duplicate = submit(req, output);
  if (paid) assert.equal(duplicate.json.alreadySaved, true);
  else assert.equal(duplicate.code, 2);
  assert.equal(store.loadState().writing.rounds.length, 2);
  J('writing', 'approve', 'one');
  const next = 'Describe a validation step for an analytics dashboard.';
  await add('two', [q(next), q(field)], 'Second employer');
  const later = prompt(issue());
  assert.ok(later.includes(next) && later.includes(note));
  assert.ok(!later.includes(final));
  assert.equal(loadAnswers().entries.every((a) => a.perJob && a.source === 'one'), true);
});

test('one project per key preserves earlier details, deduplicates repeats and supports a correction', () => {
  const profile = { facts: { project_elsewhere: 'Untouched.', [project]: 'I counted player IDs.' } };
  const first = withProject(profile, project, note);
  assert.equal(first.facts[project], 'I counted player IDs.\n' + note);
  assert.deepEqual(withProject(first, project, '  ' + note.replace(' ', '  ')), first);
  assert.throws(() => withProject(first, project, note, { replace: 'unknown' }));
  const corrected = withProject(first, project, 'I checked the SQL output.', { replace: note });
  assert.equal(corrected.facts[project], 'I counted player IDs.\nI checked the SQL output.');
  assert.equal(corrected.facts.project_elsewhere, 'Untouched.');
  assert.deepEqual(withProject(corrected, project, null, { remove: true }).facts, { project_elsewhere: 'Untouched.' });
  assert.throws(() => withProject(first, 'first_name', note));
  assert.throws(() => withProject(first, project, ' '));
});

test('a writer can only point to an existing key or literal resume project and a supported detail', () => {
  const p = { resumeText: resume, facts: { project_other: 'Earlier work.' } };
  for (const invalid of [{ project: 'project_invented' }, { project: 'Random dashboard' }, { project: 'first_name' }, { missing: 'constructor' }, { missing: 'a question the writer made up' }]) {
    assert.equal(projectGap({ ...gap, ...invalid }, p), null);
  }
  assert.equal(projectGap(gap, p).key, project);
  const languages = { resumeText: 'C++ tools and C# tools' };
  assert.notEqual(projectGap({ ...gap, project: 'C++ tools' }, languages).key, projectGap({ ...gap, project: 'C# tools' }, languages).key);
  assert.equal(projectGap({ project: 'project_other', missing: 'role' }, p).key, 'project_other');
});

test('a review correction can replace a generic draft without supplying facts for a different project', async () => {
  const prior = 'I built the season filter.';
  const { J, run, get, issue, submit } = await fixture({
    facts: { [project]: prior, project_sales: 'I worked on a separate sales report.' },
    value: 'I use checks to make sure a report is right.',
  });
  assert.equal(get().status, 'apply_ready');
  const hash = get().sheet.hash;
  store.updateState((s) => { s.approvals.one = { sheetHash: hash }; s.jobs.one.approvalShown = { hash }; });
  J('facts', 'clarify', 'one', note, '--label', field, '--project', project);
  assert.equal(get().status, 'prepared');
  assert.equal(store.loadState().approvals.one, undefined);
  assert.equal(get().approvalShown, null);
  assert.equal(get().sheet.passed, false);
  assert.equal(run('facts', 'clarify', 'one', 'Another reply', '--label', field, '--project', project).code, 2);
  const saved = J('fact', 'projects').projects;
  assert.deepEqual(saved, { [project]: prior + '\n' + note, project_sales: 'I worked on a separate sales report.' });
  const req = issue();
  const [{ job }] = data(prompt(req)).answers;
  assert.ok(prompt(req).includes(prior) && prompt(req).includes(note));
  const answer = 'I built the season filter and checked each total against my Excel PivotTable.';
  assert.equal(submit(req, { answers: { [job]: { [field]: answer } } }).code, 0);
  assert.equal(get().status, 'apply_ready');
  assert.notEqual(get().sheet.hash, hash);
  assert.equal(get().drafts[field], answer);
  assert.equal(J('writing', 'approve', 'one').approved, 2);
  assert.equal(run('facts', 'clarify', 'one', 'Changed', '--label', field, '--project', project).code, 2);
  assert.deepEqual(J('fact', 'projects').projects, saved);
});

test('one-time evidence is isolated from other questions, applications and later prompts', async () => {
  const { J, add, id, issue, submit, get } = await fixture();
  const only = 'My check covered 24 records.';
  await add('two', [q('Tell us about your work.')], 'Other employer');
  J('facts', 'answer', id, only, '--once');
  assert.deepEqual(J('fact', 'projects').projects, {});
  const req = issue();
  assert.ok(prompt(req).includes(only));
  assert.ok(!prompt(req).includes('Other employer'));
  const [{ job }] = data(prompt(req)).answers;
  const final = 'On the reporting project, I checked 24 records.';
  const r = submit(req, { answers: { two: { 'Tell us about your work.': only }, [job]: { [field]: final } } });
  assert.equal(r.json.acceptedAnswers, 1);
  assert.equal(get().drafts[field], final);
  assert.ok(!JSON.stringify(get()).includes(only));
  assert.equal(store.loadState().jobs.two.status, 'shortlisted');
  const later = prompt(issue());
  assert.ok(later.includes('Other employer'));
  assert.ok(!later.includes(only) && !later.includes(final));
  assert.deepEqual(J('fact', 'projects').projects, {});
  assert.equal(loadAnswers().entries.length, 0);
});

test('deferring a project question keeps the job waiting without saving a fact or offering approval', async () => {
  const { get, J, run, id } = await fixture();
  assert.equal(get().awaitingApproval, false);
  assert.deepEqual(J('ask', 'approve').others, []);
  assert.equal(run('approve', 'one', '--facts', JSON.stringify({ [project]: note })).code, 4);
  assert.equal(J('facts', 'answer', id, 'Not now').recorded, 0);
  assert.deepEqual(J('fact', 'projects').projects, {});
  assert.equal(loadAnswers().entries.length, 0);
  assert.equal(J('ask', 'facts').projects[0].id, id);
  assert.equal(get().sheet.passed, false);
});

test('a normal null can use an applicant-identified project. A second gap returns to the person without retrying', async () => {
  const { J, id, ask, issue, submit, get } = await fixture({ value: null, applyMode: 'auto_no_new' });
  assert.equal(ask.projects, undefined);
  assert.ok(ask.cards[0].questions[0].question.includes(field));
  assert.ok(get().parked.reasons.includes('needs_facts'));
  assert.equal(J('ask', 'facts', '--unattended').asked, false);
  J('facts', 'answer', id, note, '--project', project);
  assert.equal(get().parked, null);
  const req = issue();
  const [{ job }] = data(prompt(req)).answers;
  const r = submit(req, { answers: { [job]: { [field]: gap } } });
  assert.equal(r.json.acceptedAnswers, 0);
  assert.equal(get().sheet.passed, false);
  assert.equal(J('ask', 'facts').projects, undefined);
  assert.equal(issue().nothing, true);
  assert.ok(get().parked.reasons.includes('needs_facts'));
  assert.equal(readProfile().facts[project], note);
  assert.equal(loadAnswers().entries.length, 0);
});

test('untrusted hint text cannot create a project or change the fact behind a different field', async () => {
  const { ask, run, J, id, get } = await fixture({ value: { project: 'project_invented', missing: 'role' } });
  assert.equal(ask.projects, undefined);
  assert.equal(get().drafts[field], null);
  assert.ok(!ask.cards[0].questions[0].question.includes('project_invented'));
  assert.equal(run('facts', 'answer', id, note, '--project', 'first_name').code, 2);
  assert.equal(run('facts', 'answer', id, note, '--project', 'project_../bad').code, 2);
  assert.deepEqual(J('fact', 'projects').projects, {});
  store.updateState((s) => { s.jobs.one.status = 'skipped'; });
  assert.equal(run('facts', 'answer', id, note, '--project', project).code, 2);
  assert.equal(readProfile().facts.first_name, 'Pat');
  assert.equal(readProfile().facts[project], undefined);
});

test('project edits preserve old notes. Open application batches refuse changes', async () => {
  const { J, run, id } = await fixture();
  J('fact', 'set', project, 'I modeled points per game.');
  J('fact', 'set', project, note);
  J('fact', 'set', project, note);
  assert.equal(J('fact', 'projects').projects[project], 'I modeled points per game.\n' + note);
  J('fact', 'set', project, 'I modeled rebounds.', '--replace', 'I modeled points per game.');
  assert.equal(J('fact', 'projects').projects[project], note + '\nI modeled rebounds.');
  J('batch', 'open');
  assert.equal(run('facts', 'answer', id, note).code, 4);
  assert.equal(run('fact', 'remove', project).code, 4);
  assert.equal(run('facts', 'clarify', 'one', note, '--label', other, '--project', project).code, 4);
  J('batch', 'close');
  J('fact', 'remove', project);
  assert.deepEqual(J('fact', 'projects').projects, {});
});

test('a missed fact can be reused without asking the person or adding a duplicate', async () => {
  const { J, run, id, issue, get, submit } = await fixture({ facts: { [project]: note } });
  assert.equal(run('facts', 'answer', id, '--project', 'project_unknown', '--reuse').code, 2);
  assert.equal(run('facts', 'answer', id, 'New text', '--reuse').code, 2);
  assert.equal(run('facts', 'answer', id, '--once', '--reuse').code, 2);
  assert.equal(run('facts', 'answer', id, note, '--unattended').code, 2);
  assert.equal(J('facts', 'answer', id, '--reuse').rewrite, true);
  assert.deepEqual(J('fact', 'projects').projects, { [project]: note });
  const req = issue();
  const [{ job }] = data(prompt(req)).answers;
  assert.ok(prompt(req).includes(note));
  assert.equal(submit(req, { answers: { [job]: { [field]: note } } }).code, 0);
  assert.equal(get().drafts[field], note);
  assert.equal(J('facts', 'clarify', 'one', '--label', field, '--project', project, '--reuse').rewrite, true);
  const follow = issue();
  assert.ok(prompt(follow).includes(note));
  assert.notEqual(data(prompt(follow)).answers[0].job, job);
  assert.equal(submit(req, { answers: { [job]: { [field]: 'Stale result.' } } }).code, 2);
  assert.equal(get().drafts[field], null);
});

test('paid fallback reuses the same clarification and records the settled spend once', async () => {
  const { J, id, issue, submit, get } = await fixture({ paid: true });
  J('facts', 'answer', id, note);
  const req = issue();
  const [{ job }] = data(prompt(req)).answers;
  const reject = submit(req, { answers: {} });
  assert.equal(reject.code, 4);
  assert.equal(reject.json.fallback, 'parse');
  assert.ok(reject.json.next.includes(req.parts[0].id));
  assert.match(reject.json.next, /--spent 12000/);
  assert.equal(store.loadState().writing.rounds.length, 1);
  assert.equal(get().drafts[field], null);
  const output = { answers: { [job]: { [field]: 'I checked the season totals against a PivotTable.' } } };
  const fallback = () => submit(req, output, '--writer', 'opus', '--fallback', 'parse');
  const accepted = fallback();
  assert.equal(accepted.code, 0, accepted.stdout);
  assert.equal(accepted.json.acceptedAnswers, 1);
  assert.equal(fallback().json.alreadySaved, true);
  const rounds = store.loadState().writing.rounds;
  assert.equal(rounds.length, 2);
  assert.equal(rounds[1].writer, 'opus');
  assert.equal(rounds[1].fallback, 'parse');
  assert.equal(rounds[1].cents, 1.2);
  assert.equal(get().drafts[field], output.answers[job][field]);
});

test('a project override must pass the original field limit and evidence checks', async () => {
  const { J, id, issue, submit, get } = await fixture();
  J('facts', 'answer', id, note, '--project', 'project_annual_totals');
  assert.deepEqual(J('fact', 'projects').projects, { project_annual_totals: note });
  const req = issue();
  assert.match(prompt(req), /clarified project_annual_totals/);
  const [{ job }] = data(prompt(req)).answers;
  const inflated = 'I increased accuracy by 67%. ' + 'Long report. '.repeat(21);
  const r = submit(req, { answers: { [job]: { [field]: inflated } } });
  assert.equal(r.json.acceptedAnswers, 0);
  assert.match(r.json.rejectedDrafts[0].problems.join(' '), /250 character limit/);
  assert.match(r.json.rejectedDrafts[0].problems.join(' '), /number or unit missing/);
  assert.equal(get().drafts[field], null);
  assert.equal(get().sheet.passed, false);
  assert.equal(J('ask', 'facts').projects, undefined);
});

test('two employers missing the same project check ask once and receive independent drafts', async () => {
  const { J, run, add, get, issue, submit } = await fixture();
  const second = 'How did you verify those figures?';
  await add('two', [q(second)], 'Next employer');
  const r = submit(issue(), { map: { two: { [second]: 'none' } }, answers: { two: { [second]: gap } } });
  assert.equal(r.code, 0, r.stdout);
  const ask = J('ask', 'facts');
  assert.equal(ask.count, 1);
  assert.match(ask.cards[0].questions[0].question, /First employer.*Next employer/);
  const [{ id, fields }] = ask.projects;
  assert.deepEqual(fields, [{ job: 'one', label: field }, { job: 'two', label: second }]);
  assert.equal(run('facts', 'answer', id, note, '--once').code, 2, 'a restricted answer needs an exact target');
  assert.deepEqual(J('facts', 'answer', id, note).jobs, ['one', 'two']);
  assert.equal(J('fact', 'projects').projects[project], note);
  for (const label of [field, second]) {
    const req = issue();
    const work = data(prompt(req));
    assert.equal(work.answers.length, 1);
    const [{ job, fields }] = work.answers;
    assert.equal(fields.length, 1);
    assert.equal(fields[0].field, label);
    assert.ok(prompt(req).includes(note));
    const answer = label === field ? 'I checked totals for each season in a PivotTable.' : 'I used a PivotTable to verify the results.';
    assert.equal(submit(req, { answers: { [job]: { [label]: answer } } }).json.acceptedAnswers, 1);
    if (label === field) assert.equal(store.loadState().jobs.two.drafts[second], null);
  }
  assert.equal(get().status, 'apply_ready');
  assert.equal(store.loadState().jobs.two.status, 'apply_ready');
  assert.equal(J('ask', 'facts').count, 0);
  assert.equal(loadAnswers().entries.length, 0);
});

test('a finished answer replaces only this job’s open question and cancels a late rewrite', async () => {
  const { J, id, issue, submit, get, add } = await fixture();
  J('facts', 'answer', id, note, '--once');
  const req = issue();
  const [{ job }] = data(prompt(req)).answers;
  const final = 'For the first employer, I confirmed the season totals myself.';
  J('answer', 'add', '--key', 'one', '--label', field, '--value', final);
  assert.equal(get().sheet.fields.find((f) => f.label === field).value, final);
  assert.equal(get().projectReplies?.[field], undefined);
  assert.equal(loadAnswers().entries[0].perJob, true);
  assert.equal(submit(req, { answers: { [job]: { [field]: 'Late response.' } } }).code, 2);
  assert.equal(J('ask', 'facts').count, 0);
  assert.deepEqual(J('fact', 'projects').projects, {});
  await add('two', [q(field)], 'Other employer');
  const later = prompt(issue());
  assert.ok(later.includes(field) && !later.includes(final) && !later.includes(note));
});

test('skipping a job clears a pending one-time detail', async () => {
  const { J, id, get } = await fixture();
  J('facts', 'answer', id, note, '--once');
  store.updateState((s) => store.applyOp(s, { op: 'transition', key: 'one', to: 'skipped' }));
  assert.equal(get().projectReplies, undefined);
  assert.ok(!JSON.stringify(store.loadState()).includes(note));
  assert.deepEqual(J('fact', 'projects').projects, {});
});

test('during review, point to a resume project without creating notes or losing an optional draft request', async () => {
  const { J, run, issue, submit, get } = await fixture({ required: false, value: 'I regularly work with data.' });
  assert.equal(get().status, 'apply_ready');
  const pointTo = (title) => run('facts', 'clarify', 'one', '--label', field, '--project', title, '--reuse');
  assert.equal(pointTo('Unrelated title').code, 2);
  const request = pointTo(gap.project);
  assert.equal(request.code, 0, request.stdout);
  assert.equal(get().sheet.passed, false);
  const req = issue();
  const [{ job }] = data(prompt(req)).answers;
  assert.ok(prompt(req).includes(resume) && prompt(req).includes(project));
  const final = 'I built a report with a season filter and used SQL to count player IDs.';
  assert.equal(submit(req, { answers: { [job]: { [field]: final } } }).json.acceptedAnswers, 1);
  assert.equal(get().drafts[field], final);
  assert.equal(get().status, 'apply_ready');
  assert.deepEqual(J('fact', 'projects').projects, {});
});
