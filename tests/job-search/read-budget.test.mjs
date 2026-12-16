import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const key = (n) => `https://boards.greenhouse.io/acme/jobs/${n}`;
const jobs = (from, to, over = {}) => Array.from({ length: to - from + 1 }, (_, i) => mkJob({ key: key(from + i), status: 'new', hash: `h${from + i}`, ...over }));
const reset = (...list) => store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of list.flat()) s.jobs[j.key] = j; });
const show = (from, to) => runJobs(home, ['review', 'show', '--file', writeKeys(from, to)]);
const writeKeys = (from, to) => { const f = path.join(home, `keys-${from}-${to}.json`); fs.writeFileSync(f, JSON.stringify(Array.from({ length: to - from + 1 }, (_, i) => key(from + i)))); return f; };

test('the reads of a round are one budget that the slices share: 2 for each job of the number, and a slice with nothing to read leaves its reads to the others', () => {
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  reset(jobs(1, 60, { slice: true }));
  const facts = runJobs(home, ['search', 'facts', '--person']).json;
  assert.equal(facts.readsLeft, 40, 'the first round: 2 for each of the 20 jobs of the recommended number');
  // slice A reads 5 and stops; slice B takes what is left, in two calls of 20 and 15
  assert.equal(show(1, 5).json.readsLeft, 35);
  assert.equal(show(6, 25).json.readsLeft, 15);
  assert.equal(show(26, 40).json.readsLeft, 0);
  // the next read is refused and names what is left; nothing is shown and no read is recorded
  const refused = show(41, 41);
  assert.equal(refused.code, 2);
  assert.match(refused.json.error, /this round has 0 reads left/);
  assert.equal(store.loadState().jobs[key(41)].reviewRead, undefined);
  // a job read again is not counted again, and a job that no slice found is not counted at all
  assert.equal(show(1, 3).code, 0, 'a read of jobs already read this round');
  store.updateState((s) => { s.jobs[key(100)] = mkJob({ key: key(100), status: 'new', hash: 'h100' }); s.jobs[key(101)] = mkJob({ key: key(101), status: 'review_due', hash: 'h101', slice: true }); });
  assert.equal(runJobs(home, ['review', 'show', key(100), key(101)]).code, 0, 'a link from the person and a job that is already reviewed are read freely');
  assert.equal(runJobs(home, ['search', 'facts', '--person']).json.readsLeft, 0);
});

test('J work hands out no more jobs a slice found than the reads left, so a read wave group is never refused, and says nothing when none is left', () => {
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  reset(jobs(1, 60, { slice: true, finder: { fit: 85, why: 'x', at: 'x' } }), jobs(70, 72, { finder: { fit: 80, why: 'x', at: 'x' } }));
  const handed = (args) => runJobs(home, ['work', ...args], { offline: true }).json.items.filter((i) => i.reason === 'new_job').length;
  assert.equal(handed(['--check', '60']), 43, '40 reads left for slice jobs, and 3 post review jobs that no slice found');
  show(1, 20);
  assert.equal(show(21, 40).json.readsLeft, 0);
  const none = runJobs(home, ['work', '--check', '60'], { offline: true }).json;
  assert.equal(none.items.filter((i) => i.reason === 'new_job').length, 3, 'no slice job is handed out once no read is left: only the jobs no slice found');
});

test('with no number ("as many as possible") there is no budget', () => {
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', 'none', '--words', 'as many as possible']);
  reset(jobs(1, 50, { slice: true }));
  const r = show(1, 20);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.readsLeft, null);
  assert.equal(show(21, 40).code, 0);
});
