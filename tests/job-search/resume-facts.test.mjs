import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const paths = await import('../../skills/everjobs-start/scripts/lib/paths.mjs');
const J = (...a) => runJobs(home, a);

// ---- contact facts are taken from the saved resume before the person is asked ------------------------------------------------
const resumeFx = await import('../../skills/everjobs-start/scripts/lib/personal.mjs');
const sheetFx = await import('../../skills/everjobs-start/scripts/lib/sheet.mjs');
const FORM = [{ label: 'First Name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }];
test('a resume with one email and no saved email fact fills the email and asks nothing about it', () => {
  const profile = { resumeText: 'Ana Rivera\nana@example.com | 555 123 4567\nlinkedin.com/in/anarivera\n', facts: { first_name: 'Ana' } };
  assert.equal(resumeFx.resumeFacts(profile).email, 'ana@example.com');
  assert.equal(resumeFx.resumeFacts(profile).linkedin, 'https://www.linkedin.com/in/anarivera');
  const sheet = sheetFx.buildSheet({ job: mkJob({ status: 'prepared' }), questions: FORM, profile, answers: [], drafts: {} });
  assert.deepEqual(sheet.unanswered.map((u) => u.factKey), [], 'no needs_facts for the email');
  assert.equal(sheet.fields.find((f) => /email/i.test(f.label)).value, 'ana@example.com');
});

test('a resume with two emails keeps the ask, and a saved fact always wins', () => {
  const two = { resumeText: 'a@example.com and b@example.org', facts: { first_name: 'Ana' } };
  assert.equal(resumeFx.resumeFacts(two).email, undefined);
  const sheet = sheetFx.buildSheet({ job: mkJob({ status: 'prepared' }), questions: FORM, profile: two, answers: [], drafts: {} });
  assert.deepEqual(sheet.unanswered.map((u) => u.factKey), ['email']);
  const saved = { resumeText: 'a@example.com', facts: { first_name: 'Ana', email: 'mine@example.net' } };
  assert.deepEqual(resumeFx.missingFromResume(saved), {});
});

test('sheet build saves the one email from the resume as a fact and says so, and J resume show prints the text', () => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.upkeepStamp = paths.codeHash(); }); // no update pending: upkeep stays quiet
  J('profile', 'set', JSON.stringify({ resumeText: 'Ana Rivera\nana@example.com\n', search: { role: 'pm', place: 'Berlin' } }));
  const live = FORM;
  const job = mkJob({ status: 'prepared', title: 'PM', company: 'Acme' });
  store.updateState((s) => { s.jobs = { [job.key]: job }; });
  const qf = path.join(home, 'q.json');
  fs.writeFileSync(qf, JSON.stringify(live));
  const built = J('sheet', 'build', job.key, '--questions', qf);
  assert.equal(built.json.resumeFacts.taken.email, 'ana@example.com');
  assert.match(built.json.resumeFacts.say, /^I use the email from your resume: ana@example\.com\.$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.tenjin-skills', 'job-search', 'profile.json'), 'utf8')).facts.email, 'ana@example.com', 'saved as the fact');
  const show = J('resume', 'show').json;
  assert.match(show.resume, /Ana Rivera/);
});

test('with first_name missing, the approval facts step tells the agent to read the name from the resume first', async () => {
  const qs = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
  const job = mkJob({ status: 'prepared', questions: FORM, sheet: { hash: 'h', fields: [], unanswered: [{ label: 'First Name', factKey: 'first_name' }], unmapped: [], forbidden: [] } });
  const r = qs.approvalQuestions(job, 'employer', {});
  assert.equal(r.step, 'facts first');
  assert.match(r.first, /The name is missing: read it from the saved resume first \(J resume show\)/);
  const noName = qs.approvalQuestions(mkJob({ status: 'prepared', questions: FORM, sheet: { hash: 'h', fields: [], unanswered: [{ label: 'Email', factKey: 'email' }], unmapped: [], forbidden: [] } }), 'employer', {});
  assert.equal(noName.first, undefined, 'another fact does not send the agent to the resume');
});

test('a new resume replaces the contact facts the old one gave; a fact the person set stays', () => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.upkeepStamp = paths.codeHash(); });
  const profileFile = path.join(home, '.tenjin-skills', 'job-search', 'profile.json');
  fs.rmSync(profileFile, { force: true });
  J('profile', 'set', JSON.stringify({ resumeText: 'Ana Rivera\nana@old.example\nlinkedin.com/in/anarivera\n', search: { role: 'pm', place: 'Berlin' }, facts: { first_name: 'Ana', phone: '+49 151 0000 1111' } }));
  const job = mkJob({ status: 'prepared', title: 'PM', company: 'Acme' });
  store.updateState((s) => { s.jobs = { [job.key]: job }; });
  const qf = path.join(home, 'q-new-resume.json');
  fs.writeFileSync(qf, JSON.stringify([...FORM, { label: 'LinkedIn', required: true, type: 'input_text' }, { label: 'Phone', required: true, type: 'input_text' }]));
  const valueOf = (label) => (store.loadState().jobs[job.key].sheet.fields.find((f) => f.label === label) || {}).value;
  assert.equal(J('sheet', 'build', job.key, '--questions', qf).code, 0);
  assert.deepEqual([valueOf('Email'), valueOf('LinkedIn')], ['ana@old.example', 'https://www.linkedin.com/in/anarivera'], 'code takes them from the resume');
  // a new resume as text
  assert.equal(J('resume', 'set', '--text', 'Ana Rivera\nana@new.example\n').code, 0);
  const facts = () => JSON.parse(fs.readFileSync(profileFile, 'utf8')).facts;
  assert.deepEqual([facts().email, facts().linkedin, facts().phone], [undefined, undefined, '+49 151 0000 1111'], 'the old resume\'s facts go; the phone the person gave stays');
  assert.equal(J('sheet', 'build', job.key, '--questions', qf).code, 0);
  assert.deepEqual([valueOf('Email'), valueOf('LinkedIn'), valueOf('Phone')], ['ana@new.example', undefined, '+49 151 0000 1111']);
  // a new resume as a PDF: its text comes in a second call, after the old text is gone
  const pdf = path.join(home, 'new-resume.pdf');
  fs.writeFileSync(pdf, '%PDF-1.4 placeholder');
  assert.equal(J('resume', 'set', '--file', pdf).code, 0);
  assert.equal(facts().email, undefined);
  assert.equal(J('resume', 'set', '--text', 'Ana Rivera\nana@third.example\n').code, 0);
  assert.equal(J('sheet', 'build', job.key, '--questions', qf).code, 0);
  assert.equal(valueOf('Email'), 'ana@third.example');
});

test('a new resume never replaces a phone number the person set, and replaces the one code took from the old resume', () => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.upkeepStamp = paths.codeHash(); });
  const profileFile = path.join(home, '.tenjin-skills', 'job-search', 'profile.json');
  const job = mkJob({ status: 'prepared', title: 'PM', company: 'Acme' });
  store.updateState((s) => { s.jobs = { [job.key]: job }; });
  const qf = path.join(home, 'q-phone.json');
  fs.writeFileSync(qf, JSON.stringify([{ label: 'First Name', required: true, type: 'input_text' }, { label: 'Phone', required: true, type: 'input_text' }]));
  const filled = () => { assert.equal(J('sheet', 'build', job.key, '--questions', qf).code, 0); return (store.loadState().jobs[job.key].sheet.fields.find((f) => f.label === 'Phone') || {}).value; };
  const start = (resume) => { fs.rmSync(profileFile, { force: true }); J('profile', 'set', JSON.stringify({ resumeText: `Ana Rivera\n${resume}\n`, search: { role: 'pm', place: 'Berlin' }, facts: { first_name: 'Ana' } })); };
  // the person's UK number, whose digits end with the old resume's US number
  start('(207) 555-0100');
  assert.equal(J('fact', 'set', 'phone', '+44 20 7555 0100').code, 0);
  assert.equal(J('resume', 'set', '--text', 'Ana Rivera\n+1 207 555 0188\n').code, 0);
  assert.equal(filled(), '+44 20 7555 0100', 'the number the person set stays');
  // and after code took the old resume's number first
  start('(207) 555-0100');
  assert.equal(filled().replace(/\D/g, ''), '2075550100', 'code took the old resume\'s number');
  assert.equal(J('fact', 'set', 'phone', '+44 20 7555 0100').code, 0);
  assert.equal(J('resume', 'set', '--text', 'Ana Rivera\n+1 207 555 0188\n').code, 0);
  assert.equal(filled(), '+44 20 7555 0100');
  // the number code took from the old resume goes, and the next form takes the new one
  start('(207) 555-0100');
  assert.equal(filled().replace(/\D/g, ''), '2075550100', 'code took the old resume\'s number');
  assert.equal(J('resume', 'set', '--text', 'Ana Rivera\n+1 207 555 0188\n').code, 0);
  assert.equal(filled(), '+1 207 555 0188');
});
