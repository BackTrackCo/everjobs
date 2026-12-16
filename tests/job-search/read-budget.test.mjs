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
  assert.match(refused.json.error, /no reads left for this slice/);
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

const share = (k, n) => runJobs(home, ['search', 'facts', '--person', '--share', `${k}/${n}`]).json.readsLeft;
const showShare = (k, n, from, to) => runJobs(home, ['review', 'show', '--file', writeKeys(from, to), '--share', `${k}/${n}`]);
const profileSet = () => runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);

test('each slice has its own share of the 40 reads: 11 slices get 4 or 3, the remainder dealt to the first slices, and one slice cannot take another slice\'s reads', () => {
  profileSet();
  reset(jobs(1, 80, { slice: true }));
  assert.deepEqual(Array.from({ length: 11 }, (_, i) => share(i + 1, 11)), [4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3], '40 = 7 x 4 + 4 x 3');
  // slice 3 asks for 10: it is shown its 4, in the order given, and the other 6 are named with the reason
  const r = showShare(3, 11, 1, 10);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual([r.json.jobs.map((j) => j.key), r.json.notShown, r.json.readsLeft], [[1, 2, 3, 4].map(key), [5, 6, 7, 8, 9, 10].map(key), 0]);
  assert.match(r.json.notShownWhy, /no reads left for this slice/);
  assert.equal(store.loadState().jobs[key(5)].reviewRead, undefined, 'a job not shown is not read');
  // a second call of the same slice shows nothing and is a plain error; the other slices keep their shares
  assert.equal(showShare(3, 11, 11, 11).code, 2);
  assert.equal(share(3, 11), 0);
  assert.equal(share(4, 11), 4);
  assert.equal(share(11, 11), 3);
  // a job read again by the same slice is not counted again
  assert.equal(showShare(3, 11, 1, 2).code, 0);
  assert.equal(runJobs(home, ['search', 'facts', '--person', '--share', '0/11']).code, 2);
  assert.equal(runJobs(home, ['search', 'facts', '--person', '--share', '12/11']).code, 2);
});

test('the reads that slices leave unused go to the best numbered jobs of the whole round, highest number first, and the wave stops when no unread job waits', () => {
  profileSet();
  const numbered = (from, to, fit) => jobs(from, to, { slice: true, finder: { fit, why: 'x', at: 'x' } });
  reset(numbered(1, 30, 50), numbered(31, 60, 90), numbered(61, 66, 70));
  // two slices used their share of 4 and 3, the other nine used none
  assert.equal(showShare(1, 11, 31, 34).code, 0);
  assert.equal(showShare(8, 11, 35, 37).code, 0);
  store.updateState((st) => { for (let n = 31; n <= 37; n++) st.jobs[key(n)].status = 'reviewed'; }); // their slices ranked them
  const wave = () => runJobs(home, ['work'], { offline: true }).json.items.filter((i) => i.reason === 'new_job').map((i) => Number(i.key.split('/').pop()));
  const first = wave();
  assert.equal(first.length, 29, 'the jobs at 70 or more, within the 33 reads left, and no parent count is needed');
  assert.deepEqual(first.slice(0, 23), Array.from({ length: 23 }, (_, i) => 38 + i), 'the jobs with number 90 come first');
  assert.deepEqual(first.slice(23, 29).sort((a, b) => a - b), [61, 62, 63, 64, 65, 66], 'then the 70s');
  assert.equal(runJobs(home, ['work', '--check', '10'], { offline: true }).json.items.filter((i) => i.reason === 'new_job').length, 33, 'a count adds the jobs under 70, up to the reads left');
  // the wave reads them (no share) and 4 more under 70 with a count: the budget is used up and nothing more is handed out
  store.updateState((s) => { s.search.reads = { ...s.search.reads, keys: [...s.search.reads.keys, ...first.map(key), ...[1, 2, 3, 4].map(key)] }; });
  assert.deepEqual(wave(), [], 'no reads left: no job is handed out');
  // fewer unread jobs than reads left: it stops with the jobs it has
  reset(numbered(1, 5, 80));
  assert.equal(wave().length, 5);
  assert.equal(runJobs(home, ['search', 'facts', '--person']).json.readsLeft, 40);
});

test('with no number ("as many as possible") there is no budget', () => {
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', 'none', '--words', 'as many as possible']);
  reset(jobs(1, 50, { slice: true }));
  const r = show(1, 20);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.readsLeft, null);
  assert.equal(show(21, 40).code, 0);
  assert.equal(showShare(2, 3, 41, 50).json.readsLeft, null, 'a share is no limit when there is no number');
});
