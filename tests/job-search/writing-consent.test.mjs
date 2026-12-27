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
const g = await import('../../skills/everjobs-start/scripts/lib/batch.mjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');
const empty = { rules: [], lessons: [] };

// What the person said for sending automatically; the places are the search's.
const U = { minScore: 70 };
const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, resumePath: '/r.pdf', facts: { first_name: 'Ada', email: 'ada@example.com', work_status: 'US citizen', start_date: 'immediately' }, places: ['Berlin'], unattended: U };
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

test('a required field with no tag fails sheet check', () => {
  const sh = build();
  sh.fields[0].tag = undefined;
  assert.match(sheet.checkSheet(sh).problems.join(' '), /no source tag/);
  const noDraft = build({ drafts: {} });
  assert.ok(noDraft.unanswered.length >= 1);
  assert.equal(sheet.checkSheet(noDraft).ok, false);
});

// ---- apply next -------------------------------------------------------
// Sending automatically sends only answers the person already okayed: every new answer waits for their yes.
const auto = { ...profile, applyMode: 'auto_no_new' };
const readyJob = (sh, over = {}) => mkJob({ status: 'apply_ready', fit: 92, placeFit: 'yes', wantsFor: wantsLib.wantsVersion(auto), sheet: { ...sh, passed: true }, verifiedAt: new Date(NOW - 3600000).toISOString(), ...over });
const consentedState = (job) => {
  const s = store.emptyState();
  s.jobs[job.key] = job;
  ap.recordConsent(s, auto, NOW);
  s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date(NOW).toISOString() };
  return s;
};
const next = (s, o = {}) => ap.applyNext({ state: s, profile: auto, overlay: empty, mode: 'unattended', now: NOW, batchOpen: true, ...o });

test('new_answer_needs_yes: no unattended submit with a new answer in it', () => {
  const j = readyJob(build());
  const r = next(consentedState(j));
  assert.equal(r.handout, null);
  assert.deepEqual(r.queue, [{ key: j.key, reason: 'new_answer_needs_yes' }]);
});

test('an earlier answer is used again only for the same question, of the same kind, where it still fits', () => {
  const used = (q, type, answer, field) => Boolean(ans.matchAnswer({ type, ...field }, [{ q, type, answer, how: 'typed' }]).shared);
  assert.ok(used('years of c++ experience', 'input_text', '8', { label: '  Years of C++   experience? *' }));
  assert.ok(!used('years of c++ experience', 'input_text', '8', { label: 'Years of C# experience?' }));
  assert.ok(!used('start date', 'select', 'In a month', { label: 'Start date', type: 'input_text' }));
  assert.ok(!used('start date', 'select', 'In a month', { label: 'Start date', options: ['Now', 'Later'] }));
  assert.ok(!used('tell us', 'textarea', 'x'.repeat(50), { label: 'Tell us', maxLength: 49 }));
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

test('revoking the unattended consent stops every unattended submit', () => {
  const fact = readyJob(sheet.buildSheet({ job: mkJob({ key: 'k5', eeoAnswers: { gender: 'Decline to self-identify' } }), questions: [Q[0], Q[1]], profile, answers: [], drafts: {} }), { key: 'k5' });
  const s = consentedState(fact);
  assert.equal(next(s).handout.key, 'k5');
  ap.revokeConsent(s, 'unattended');
  assert.equal(next(s).refused, 'no_consent');
  assert.throws(() => ap.revokeConsent(s, 'everything'), /revoke unattended or email/);
});

test('approving the text, as it is or edited, makes each field an earlier answer and returns the job to the queue', () => {
  runJobs(home, ['profile', 'set', JSON.stringify(profile)]);
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/77', url: 'https://boards.greenhouse.io/acme/jobs/77', status: 'apply_ready', company: 'Acme', fit: 90, eeoAnswers: { gender: 'Decline to self-identify' } });
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.jobs[j.key] = j; });
  const q = path.join(home, 'q.json');
  fs.writeFileSync(q, JSON.stringify(Q));
  store.updateState((s) => { s.jobs[j.key].drafts = Object.fromEntries(Object.entries(DRAFTS).map(([k, v]) => [labelKey(k), v])); });
  runJobs(home, ['sheet', 'build', j.key, '--questions', q]);
  store.updateState((s) => { s.jobs[j.key].parked = { key: `${j.key}@${s.jobs[j.key].hash}`, reasons: ['new_answer_needs_yes'] }; });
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
