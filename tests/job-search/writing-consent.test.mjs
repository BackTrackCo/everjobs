import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as wantsLib from '../../skills/everjobs-start/scripts/lib/wants.mjs';
import { mkJob, runJobs, tmpHome, byLabelSheet } from './helpers/env.mjs';

const home = tmpHome();
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const ans = await import('../../skills/everjobs-start/scripts/lib/answers.mjs');
const { labelKey } = await import('../../skills/everjobs-start/scripts/lib/fields.mjs');
const sheet = byLabelSheet(await import('../../skills/everjobs-start/scripts/lib/sheet.mjs'));
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const g = await import('../../skills/everjobs-start/scripts/lib/batch.mjs');

const NOW = Date.parse('2026-11-23T12:00:00Z');
const empty = { rules: [], lessons: [] };
const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, resumePath: '/r.pdf', facts: { first_name: 'Ada', email: 'ada@example.com', work_status: 'US citizen', start_date: 'immediately' }, places: ['Berlin'] };
const Q = [
  { label: 'First Name', required: true, type: 'input_text' },
  { label: 'Resume/CV', required: true, type: 'input_file' },
  { label: 'Why do you want to work here?', required: true, type: 'textarea', maxLength: 300 },
  { label: 'Anything else?', required: false, type: 'textarea', maxLength: 300 },
  { label: 'Gender', required: false, type: 'input_text' },
  { label: 'Preferred start date', required: true, type: 'select', options: ['Immediately', 'In a month'] },
];
const DRAFTS = { 'Why do you want to work here?': 'I enjoy building developer tools.', 'Anything else?': 'Happy to talk.' };
const build = (over = {}) => sheet.buildSheet({ job: mkJob({ key: 'k1', eeoAnswers: { gender: 'Decline to self-identify' } }), questions: Q, profile, drafts: DRAFTS, answers: [], ...over });
const tagOf = (sh, label) => sh.fields.find((f) => f.label === label).tag;

test('each source tag is set correctly', () => {
  const sh = build();
  assert.equal(tagOf(sh, 'First Name'), 'fact');
  assert.equal(tagOf(sh, 'Resume/CV'), 'upload');
  assert.equal(tagOf(sh, 'Gender'), 'fact', 'the EEO choice is a fact');
  assert.equal(tagOf(sh, 'Why do you want to work here?'), 'new_writing');
  assert.deepEqual([tagOf(sh, 'Preferred start date'), sh.fields.find((f) => f.label === 'Preferred start date').value], ['fact', 'Immediately'], 'a stored fact fills a choice only as one of the form\'s own options');
  const earlier = [{ q: 'why do you want to work here', answer: 'I like compilers.', how: 'approved', source: 'k1', type: 'textarea', options: null }];
  assert.equal(tagOf(build({ answers: earlier }), 'Why do you want to work here?'), 'answer');
  assert.ok(sheet.checkSheet(sh).ok);
});

test('a required field with no tag fails sheet check', () => {
  const sh = build();
  sh.fields[0].tag = undefined;
  assert.match(sheet.checkSheet(sh).problems.join(' '), /no source tag/);
  const noDraft = build({ drafts: {} });
  assert.ok(noDraft.unanswered.length >= 1);
  assert.equal(sheet.checkSheet(noDraft).ok, false);
});

test('normalization: case, spacing, required marks and end punctuation do not matter; one changed word does', () => {
  const entries = [{ q: labelKey('Why do you want to work here?'), answer: 'A', how: 'typed', type: 'textarea', options: null }];
  const field = (label, extra = {}) => ({ label, type: 'textarea', ...extra });
  for (const l of ['  WHY do   you want to work here ', 'Why do you want to work here? *', 'Why do you want to work here (required)', 'Why do you want to work here:', 'Ｗhy do you want to work here?']) assert.ok(ans.matchAnswer(field(l), entries).shared, l);
  assert.equal(ans.matchAnswer(field('Why do you want to work with us?'), entries).shared, null, 'a question with one word changed is new writing');
  // an answer as every version saved it, to a question whose signs carry its meaning
  const cpp = [{ q: 'years of c++ experience', answer: '8', how: 'typed', type: 'input_text', options: null }];
  assert.deepEqual(['Years of C++ experience?', 'Years of C# experience?', 'Years of C experience?'].map((label) => ans.matchAnswer({ label }, cpp).shared?.answer), ['8', undefined, undefined]);
  const sh = build({ answers: [{ ...entries[0], q: labelKey('Why do you want to work there?') }] });
  assert.equal(tagOf(sh, 'Why do you want to work here?'), 'new_writing');
});

test('the type, option and length checks', () => {
  const e = (extra) => [{ q: 'pick one', answer: 'In a month', how: 'typed', type: 'select', options: ['Immediately', 'In a month'], ...extra }];
  assert.ok(ans.matchAnswer({ label: 'Pick one', type: 'select', options: ['Immediately', 'In a month'] }, e()).shared);
  assert.equal(ans.matchAnswer({ label: 'Pick one', type: 'input_text' }, e()).shared, null, 'type must match');
  assert.equal(ans.matchAnswer({ label: 'Pick one', type: 'select', options: ['Now', 'Later'] }, e()).shared, null, 'the answer must still be an option');
  const long = [{ q: 'tell us', answer: 'x'.repeat(50), how: 'typed', type: 'textarea', options: null }];
  assert.ok(ans.matchAnswer({ label: 'Tell us', type: 'textarea', maxLength: 50 }, long).shared);
  assert.equal(ans.matchAnswer({ label: 'Tell us', type: 'textarea', maxLength: 49 }, long).shared, null, 'the text must fit the limit');
});

test('the earlier-answer store keeps question, answer, how, date and source application', () => {
  const e = ans.addAnswer({ question: 'Why us? *', answer: 'Because.', how: 'typed', source: 'k0', type: 'textarea', now: NOW });
  assert.deepEqual(Object.keys(e).sort(), ['answer', 'date', 'how', 'options', 'q', 'source', 'type']);
  assert.equal(e.q, 'why us');
  assert.equal(e.date, '2026-11-23');
  assert.ok(fs.existsSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'answers.json')));
  assert.throws(() => ans.addAnswer({ question: 'x', answer: 'y', how: 'guessed' }), /typed or approved/);
});

// ---- apply next -------------------------------------------------------
// Sending automatically sends only answers the person already okayed: every new answer waits for their yes.
const auto = { ...profile, applyMode: 'auto_no_new' };
const readyJob = (sh, over = {}) => mkJob({ status: 'apply_ready', fit: 92, action: 'send', wantsFor: wantsLib.wantsVersion(auto), sheet: { ...sh, passed: true }, verifiedAt: new Date(NOW - 3600000).toISOString(), ...over });
const consentedState = (job) => {
  const s = store.emptyState();
  s.jobs[job.key] = job;
  ap.recordConsent(s, auto, NOW);
  s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date(NOW).toISOString() };
  return s;
};
const next = (s, o = {}) => ap.applyNext({ state: s, profile: auto, overlay: empty, now: NOW, batchOpen: true, ...o });

test('a form with an answer the skill wrote waits for the yes and stays in no hold', () => {
  const j = readyJob(build());
  const s = consentedState(j);
  const r = next(s);
  assert.equal(ap.yesNeeded(s, auto, j, empty), true);
  assert.equal(r.handout, null);
  assert.deepEqual(r.queue, [{ key: j.key, reason: 'new_answer_needs_yes' }]);
});

test('a fact-only and an earlier-answer-only job go through', () => {
  const factOnly = readyJob(sheet.buildSheet({ job: mkJob({ key: 'k2', eeoAnswers: { gender: 'Decline to self-identify' } }), questions: [Q[0], Q[1]], profile, answers: [], drafts: {} }), { key: 'k2' });
  assert.ok(next(consentedState(factOnly)).handout);
  // a visa answer comes from what the person said: they are not asked for a yes to it again
  const visa = [Q[0], { label: 'Visa?', required: true, type: 'select', options: ['Yes', 'No'] }];
  const work = readyJob(sheet.buildSheet({ job: mkJob({ key: 'k3' }), questions: visa, profile, drafts: { 'Visa?': 'No' } }), { key: 'k3' });
  assert.deepEqual([work.sheet.fields.at(-1).value, Boolean(next(consentedState(work)).handout)], ['No', true]);
  const entries = [{ q: 'why do you want to work here', answer: 'I like compilers.', how: 'approved', source: 'k1', type: 'textarea', options: null }, { q: 'preferred start date', answer: 'Immediately', how: 'approved', type: 'select', options: ['Immediately', 'In a month'] }];
  const reuse = readyJob(build({ answers: entries, drafts: {} }), { key: 'k1' });
  assert.ok(reuse.sheet.fields.every((f) => f.tag !== 'new_writing'));
  assert.ok(next(consentedState(reuse)).handout, 'a later unattended run reuses an approved draft on the same job');
});

// From A1igator's #22: an approved letter or answer stays with its own job, also one approved before this rule.
test('identical cover letter fields at different employers never exchange approved drafts, including older approvals', () => {
  const q = { label: 'Cover letter', type: 'textarea', required: true };
  const a = mkJob({ key: 'a', company: 'Copper', questions: [q] });
  const b = mkJob({ key: 'b', company: 'Tin', questions: [q] });
  const buildFor = (job, answers) => sheet.buildSheet({ job, questions: [q], profile, answers });
  const old = { q: 'cover letter', type: 'textarea', how: 'approved', source: 'a', answer: 'For Copper.' };
  assert.equal(buildFor(a, [old]).fields[0].value, old.answer);
  assert.equal(buildFor(b, [old]).fields.length, 0);
  assert.equal(buildFor(b, [{ ...old, source: null }]).fields.length, 0);
  for (const job of [a, b]) {
    const value = `For ${job.company}.`;
    job.sheet = sheet.buildSheet({ job, questions: [q], profile, drafts: { [q.label]: value }, answers: [] });
    ans.approveWriting(job, profile);
  }
  const saved = ans.loadAnswers().entries.filter((x) => x.q === 'cover letter');
  assert.equal(saved.length, 2);
  for (const job of [a, b]) assert.equal(buildFor(job, saved).fields[0].value, `For ${job.company}.`);
  assert.equal(buildFor(mkJob({ key: 'c' }), saved).fields.length, 0);
});

test('that wait sends one notification and wakes nobody', () => {
  const j = readyJob(build());
  const s = consentedState(j);
  const ov0 = empty;
  const a = work.notifyLine(s, ov0, NOW);
  assert.equal(a.line, '1 application waits for your yes');
  s.notified = a.next;
  assert.equal(work.notifyLine(s, ov0, NOW).line, null, 'one notification');
  const items = work.buildWorkList(s, ov0, NOW, auto).items;
  assert.deepEqual(items.map((i) => [i.reason, work.waitsForPerson(s, auto, i, ov0)]), [['apply_ready', true]]);
});

test('revoking the consent stops every send with no yes', () => {
  const fact = readyJob(sheet.buildSheet({ job: mkJob({ key: 'k5', eeoAnswers: { gender: 'Decline to self-identify' } }), questions: [Q[0], Q[1]], profile, answers: [], drafts: {} }), { key: 'k5' });
  const s = consentedState(fact);
  assert.equal(next(s).handout.key, 'k5');
  ap.revokeConsent(s, 'unattended');
  assert.deepEqual(next(s).queue, [{ key: 'k5', reason: 'no_recorded_yes' }]);
  assert.throws(() => ap.revokeConsent(s, 'everything'), /revoke unattended or email/);
});

test('an optional new answer waits like a required one', () => {
  const sh = sheet.buildSheet({ job: mkJob({ key: 'k6', eeoAnswers: { gender: 'Decline to self-identify' } }), questions: Q.filter((q) => ['First Name', 'Resume/CV', 'Anything else?'].includes(q.label)), profile, answers: [], drafts: DRAFTS });
  const j = readyJob(sh, { key: 'k6' });
  const wait = next(consentedState(j));
  assert.equal(wait.handout, null);
  assert.equal(wait.queue[0].reason, 'new_answer_needs_yes');
});

test('attended mode is unchanged: the person sees the draft and says yes', () => {
  const j = readyJob(build(), { wantsFor: wantsLib.wantsVersion(profile) });
  const s = store.emptyState();
  s.jobs[j.key] = j;
  s.approvals[j.key] = { sheetHash: j.sheet.hash };
  assert.ok(ap.applyNext({ state: s, profile, overlay: empty, now: NOW, batchOpen: true }).handout);
});

test('approving the text, as it is or edited, makes each field an earlier answer', () => {
  runJobs(home, ['profile', 'set', JSON.stringify(profile)]);
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/77', url: 'https://boards.greenhouse.io/acme/jobs/77', status: 'apply_ready', company: 'Acme', fit: 90, eeoAnswers: { gender: 'Decline to self-identify' } });
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.jobs[j.key] = j; });
  const q = path.join(home, 'q.json');
  fs.writeFileSync(q, JSON.stringify(Q));
  store.updateState((s) => { s.jobs[j.key].drafts = Object.fromEntries(Object.entries(DRAFTS).map(([k, v]) => [labelKey(k), v])); });
  runJobs(home, ['sheet', 'build', j.key, '--questions', q]);
  const edits = path.join(home, 'edits.json');
  fs.writeFileSync(edits, JSON.stringify({ 'Why do you want to work here?': 'I like small teams.' }));
  const r = runJobs(home, ['writing', 'approve', j.key, '--edits', edits]);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.approved, 2);
  assert.equal(r.json.passed, true);
  const entries = ans.loadAnswers().entries.filter((e) => e.source === j.key);
  assert.equal(entries.length, 2);
  assert.equal(entries.find((e) => e.q === 'why do you want to work here').answer, 'I like small teams.');
  assert.ok(entries.every((e) => e.how === 'approved'));
  assert.equal(store.loadState().jobs[j.key].parked, null);
  const sh2 = store.loadState().jobs[j.key].sheet;
  assert.ok(sh2.fields.filter((f) => f.label !== 'Resume/CV').every((f) => f.tag !== 'new_writing'), 'the approved text is now an earlier answer');
});

test('consent record is refused while a batch is open; revoke is always allowed', () => {
  runJobs(home, ['profile', 'set', JSON.stringify(auto)]);
  g.openBatch({ mode: 'attended', uploadPath: '/r.pdf' });
  const refused = runJobs(home, ['consent', 'record', 'unattended']);
  assert.equal(refused.code, 4);
  assert.equal(store.loadState().consent.unattended, null);
  assert.equal(runJobs(home, ['consent', 'revoke', 'unattended']).code, 0);
  g.closeBatch();
  const ok = runJobs(home, ['consent', 'record', 'unattended']);
  assert.equal(ok.code, 0, ok.stdout);
  assert.ok(store.loadState().consent.unattended.at);
  assert.equal(runJobs(home, ['consent', 'revoke', 'unattended']).json.revoked, 'unattended');
  assert.equal(store.loadState().consent.unattended, null);
});
