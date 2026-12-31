import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome, testFormSeen } from './helpers/env.mjs';
const home = tmpHome();
const b = await import('../../skills/everjobs-start/scripts/lib/batch.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');

const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'auto_no_new', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, resumePath: '/r.pdf', places: ['Berlin'], search: { role: 'engineer', place: 'Berlin' } };
const hasSearch = () => runJobs(home, ['work']).json.items.some((i) => i.reason === 'search_due');
const setup = (jobs = []) => {
  store.updateState((s) => { Object.assign(s, store.emptyState(), { start: { firstAt: '2026-11-01T00:00:00Z' } }); for (const j of jobs) s.jobs[j.key] = j; });
  runJobs(home, ['profile', 'set', JSON.stringify(profile)]);
};
const open = (mode) => runJobs(home, ['batch', 'open', ...(mode === 'unattended' ? ['--unattended'] : []), '--upload', '/r.pdf']);
const ago = (ms) => store.updateState((s) => { s.batch.touchedAt = new Date(Date.now() - ms).toISOString(); });

test('an unattended round that ends closes the batch in code, and the search comes back', () => {
  setup();
  runJobs(home, ['consent', 'record', 'unattended']);
  testFormSeen(store);
  open('unattended');
  assert.equal(hasSearch(), false, 'the search waits while the batch is open');
  const r = runJobs(home, ['apply', 'next', '--unattended']);
  assert.equal(r.json.handout, null);
  assert.equal(r.json.batchClosed, true);
  assert.equal(b.batchExists(), false);
  assert.equal(hasSearch(), true, 'search_due is back');
  assert.equal(runJobs(home, ['apply', 'next', '--unattended']).json.refused, 'no_batch', 'no batch, nothing to hand out');
});

test('a chrome_disconnected or no_chrome_tools stop closes an unattended batch; a captcha stop leaves the batch open in both modes', () => {
  const j = mkJob();
  for (const kind of ['chrome_disconnected', 'no_chrome_tools']) {
    setup([j]);
    open('unattended');
    const r = runJobs(home, ['stop', j.key, '--kind', kind]);
    assert.equal(r.json.batchClosed, true, kind);
    assert.equal(b.batchExists(), false);
  }
  for (const mode of ['unattended', 'attended']) {
    setup([j]);
    open(mode);
    assert.equal(runJobs(home, ['stop', j.key, '--kind', 'captcha']).json.batchClosed, false, mode);
    assert.equal(b.batchExists(), true, mode);
    runJobs(home, ['batch', 'close']);
  }
});

test('a stale batch (two hours with no activity) counts as closed, and the next work call cleans it up', () => {
  setup();
  open('unattended');
  ago(2 * 3600000 - 60000);
  assert.equal(b.isActive(), true);
  ago(2 * 3600000 + 60000);
  assert.equal(b.isActive(), false);
  assert.equal(b.isStale(), true);
  assert.equal(runJobs(home, ['frequency', 'set', 'weekly']).code, 0, 'a stale batch no longer blocks a limit change');
  const w = runJobs(home, ['work']);
  assert.equal(w.json.staleBatchClosed, true);
  assert.equal(b.batchExists(), false);
  assert.ok(w.json.items.some((i) => i.reason === 'search_due'));
});

test('a job with a warning is not parked by an unattended round, and goes out after the yes', () => {
  const j = mkJob({ status: 'apply_ready', fit: 95, placeFit: 'yes', placeFitFor: ['Berlin'], holdWarnings: ['layoff'], sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] } });
  setup([j]);
  runJobs(home, ['consent', 'record', 'unattended']);
  testFormSeen(store);
  open('unattended');
  assert.equal(runJobs(home, ['apply', 'next', '--unattended']).json.handout, null);
  runJobs(home, ['ask', 'approval', '--key', j.key]);
  runJobs(home, ['approve', j.key]);
  open('attended');
  assert.equal(runJobs(home, ['apply', 'next']).json.handout?.key, j.key);
});
