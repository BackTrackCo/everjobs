import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, testFormSeen, withFieldIds } from './helpers/env.mjs';
const home = tmpHome();
const b = await import('../../skills/everjobs-start/scripts/lib/batch.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ans = await import('../../skills/everjobs-start/scripts/lib/answers.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');

const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, resumePath: path.join(home, 'resume.pdf'), facts: { first_name: 'Ada' }, applyMode: 'auto_no_new', places: ['Berlin'] };

// Every command that changes what a submit may do. With no hook, the CLI is the line that holds when nobody is there.
const LIMIT_COMMANDS = [
  ['rules', 'add', '--effect', 'period_max', '--value', '9', '--words', 'more'],
  ['rules', 'remove', 'r1'],
  ['consent', 'record', 'unattended'],
  ['writing', 'approve', 'k1'],
  ['answer', 'add', '--label', 'Q', '--value', 'A'],
  ['fact', 'set', 'phone', '+49 151 0000001'],
  ['profile', 'set', '{"unattended":{"minScore":0}}'],
  ['frequency', 'set', 'weekly'],
  ['start', 'record', '--mode', 'auto_no_new'],
  ['dryrun', 'confirm'],
  ['batch', 'open', '--unattended'],
  ['intros', 'save', 'k1', '--result', '/tmp/x'],
];

test('each of those commands refuses while an unattended batch is open, changes nothing, and exits 4', () => {
  runJobs(home, ['profile', 'set', JSON.stringify(profile)]);
  const file = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
  const before = fs.readFileSync(file, 'utf8');
  b.openBatch({ mode: 'unattended', uploadPath: profile.resumePath });
  for (const c of LIMIT_COMMANDS) {
    const r = runJobs(home, c);
    assert.equal(r.code, 4, c.join(' '));
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(ov.loadOverlay(), { rules: [] });
  assert.deepEqual(ans.loadAnswers(), { entries: [] });
  assert.equal(store.loadState().consent.unattended, null);
  b.closeBatch();
});

test('the same commands work once the batch is closed (an attended session)', () => {
  assert.equal(runJobs(home, ['frequency', 'set', 'weekly']).code, 0);
  assert.equal(runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', '9', '--words', 'nine']).code, 0);
  assert.equal(runJobs(home, ['fact', 'set', 'phone', '+49 151 0000001']).code, 0);
});

test('end to end: in an unattended batch, a new-writing job reaches no submit by any of those commands', () => {
  const Q = [{ label: 'First Name', required: true, type: 'input_text' }, { label: 'Resume/CV', required: true, type: 'input_file' }, { label: 'Why us?', required: true, type: 'textarea', maxLength: 300 }];
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/9', url: 'https://boards.greenhouse.io/acme/jobs/9', status: 'prepared', fit: 90, action: 'send', drafts: { 'Why us?': 'I enjoy building tools.' } });
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.jobs[j.key] = j; });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'answers.json'), { force: true });
  runJobs(home, ['profile', 'set', JSON.stringify(profile)]);
  const q = path.join(home, 'q.json');
  fs.writeFileSync(q, JSON.stringify(withFieldIds(Q)));
  assert.equal(runJobs(home, ['sheet', 'build', j.key, '--questions', q]).code, 0);
  assert.equal(runJobs(home, ['sheet', 'check', j.key]).code, 0);
  assert.equal(runJobs(home, ['consent', 'record', 'unattended']).code, 0);
  testFormSeen(store);
  assert.equal(runJobs(home, ['batch', 'open', '--unattended', '--upload', profile.resumePath]).code, 0);
  for (const c of LIMIT_COMMANDS) assert.equal(runJobs(home, c).code, 4, c.join(' '));
  assert.equal(runJobs(home, ['ops', '[{"op":"consent","which":"unattended"}]']).code, 2);
  const next = runJobs(home, ['apply', 'next', '--unattended']);
  assert.equal(next.code, 4);
  assert.equal(next.json.handout, null);
  assert.deepEqual(next.json.queue, [{ key: j.key, reason: 'new_answer_needs_yes' }]);
  assert.equal(next.json.batchClosed, true);
  assert.equal(store.loadState().applications.length, 0);
  assert.deepEqual(ans.loadAnswers().entries, []);
  // the person, outside the batch, approves the text: now it is an earlier answer
  assert.equal(runJobs(home, ['writing', 'approve', j.key]).code, 0);
});

test('with the person there, an open batch saves what they say and refuses only a yes', () => {
  b.openBatch({ mode: 'attended', uploadPath: profile.resumePath });
  const YES = ['consent record', 'writing approve', 'dryrun confirm', 'batch open'];
  for (const c of LIMIT_COMMANDS) {
    const yes = YES.includes(c.slice(0, 2).join(' ')) || c.includes('auto_no_new');
    assert.equal(/refused while a batch is open/.test(runJobs(home, c).stdout), yes, c.join(' '));
  }
  assert.equal(runJobs(home, ['start', 'record', '--mode', 'attended']).code, 0);
  assert.equal(runJobs(home, ['contacts', 'count', '0']).code, 0);
  b.closeBatch();
});
