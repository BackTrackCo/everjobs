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
const show = (from, to) => runJobs(home, ['review', 'show', '--file', writeKeys(from, to), '--share', '1']);
const writeKeys = (from, to) => { const f = path.join(home, `keys-${from}-${to}.json`); fs.writeFileSync(f, JSON.stringify(Array.from({ length: to - from + 1 }, (_, i) => key(from + i)))); return f; };

test('the reads of a round are one budget: 2 for each job of the number, counted once for each job, and a slice with nothing to read leaves its reads unused', () => {
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  reset(jobs(1, 60, { slice: true }));
  slices(1);
  const facts = runJobs(home, ['search', 'facts', '--person', '--share', '1/1']).json;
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
  assert.equal(runJobs(home, ['search', 'facts', '--person', '--share', '1']).json.readsLeft, 0);
});

test('J work hands out no more jobs a slice found than the reads left, so a read wave group is never refused, and says nothing when none is left', () => {
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);
  reset(jobs(1, 60, { slice: true, finder: { fit: 85, why: 'x', at: 'x' } }), jobs(70, 72, { finder: { fit: 80, why: 'x', at: 'x' } }));
  slices(1);
  const handed = (args) => runJobs(home, ['work', ...args], { offline: true }).json.items.filter((i) => i.reason === 'new_job').length;
  assert.equal(handed(['--check', '60']), 43, '40 reads left for slice jobs, and 3 post review jobs that no slice found');
  show(1, 20);
  assert.equal(show(21, 40).json.readsLeft, 0);
  const none = runJobs(home, ['work', '--check', '60'], { offline: true }).json;
  assert.equal(none.items.filter((i) => i.reason === 'new_job').length, 3, 'no slice job is handed out once no read is left: only the jobs no slice found');
});

const slices = (n) => runJobs(home, ['search', 'facts', '--slices', String(n)]);
const share = (k) => runJobs(home, ['search', 'facts', '--person', '--share', String(k)]).json.readsLeft;
const showShare = (k, from, to) => runJobs(home, ['review', 'show', '--file', writeKeys(from, to), '--share', String(k)]);
const profileSet = () => runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Toronto' } })]);

test('each slice has its own share of the 40 reads: 11 slices get 4 or 3, the remainder dealt to the first slices, and one slice cannot take another slice\'s reads', () => {
  profileSet();
  reset(jobs(1, 80, { slice: true }));
  slices(11);
  assert.deepEqual(Array.from({ length: 11 }, (_, i) => share(i + 1)), [4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3], '40 = 7 x 4 + 4 x 3');
  // slice 3 asks for 10: it is shown its 4, in the order given, and the other 6 are named with the reason
  const r = showShare(3, 1, 10);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual([r.json.jobs.map((j) => j.key), r.json.notShown, r.json.readsLeft], [[1, 2, 3, 4].map(key), [5, 6, 7, 8, 9, 10].map(key), 0]);
  assert.match(r.json.notShownWhy, /no reads left for this slice/);
  assert.equal(store.loadState().jobs[key(5)].reviewRead, undefined, 'a job not shown is not read');
  // a second call of the same slice shows nothing and is a plain error; the other slices keep their shares
  assert.equal(showShare(3, 11, 11).code, 2);
  assert.equal(share(3), 0);
  assert.equal(share(4), 4);
  assert.equal(share(11), 3);
  // a job read again by the same slice is not counted again
  assert.equal(showShare(3, 1, 2).code, 0);
  assert.equal(runJobs(home, ['search', 'facts', '--person', '--share', '0']).code, 2);
  assert.match(runJobs(home, ['search', 'facts', '--person', '--share', '12']).json.error, /your share number is 1 to 11/);
});

test('the reads that slices leave unused go to the best numbered jobs of the whole round, highest number first, and the wave stops when no unread job waits', () => {
  profileSet();
  const numbered = (from, to, fit) => jobs(from, to, { slice: true, finder: { fit, why: 'x', at: 'x' } });
  reset(numbered(1, 30, 50), numbered(31, 60, 90), numbered(61, 66, 70));
  slices(11);
  // two slices used their share of 4 and 3, the other nine used none
  assert.equal(showShare(1, 31, 34).code, 0);
  assert.equal(showShare(8, 35, 37).code, 0);
  store.updateState((st) => { for (let n = 31; n <= 37; n++) st.jobs[key(n)].status = 'reviewed'; }); // their slices ranked them
  const wave = () => runJobs(home, ['work', '--check', '40'], { offline: true }).json.items.filter((i) => i.reason === 'new_job').map((i) => Number(i.key.split('/').pop()));
  const first = wave();
  assert.equal(first.length, 33, 'the 33 reads left, after the 7 that the two slices used');
  assert.deepEqual(first.slice(0, 23), Array.from({ length: 23 }, (_, i) => 38 + i), 'the jobs with number 90 come first');
  assert.deepEqual(first.slice(23, 29).sort((a, b) => a - b), [61, 62, 63, 64, 65, 66], 'then the 70s');
  assert.ok(first.slice(29).every((n) => n <= 30), 'then the 50s, for the reads that remain');
  // the wave reads them (no share): the budget is used up and nothing more is handed out
  store.updateState((s) => { s.search.reads = { ...s.search.reads, keys: [...s.search.reads.keys, ...first.map(key)] }; });
  assert.deepEqual(wave(), [], 'no reads left: no job is handed out');
  // fewer unread jobs than reads left: it stops with the jobs it has
  reset(numbered(1, 5, 80));
  assert.equal(wave().length, 5);
  assert.equal(runJobs(home, ['search', 'facts', '--person']).json.readsLeft, 40);
});

test('a slice cannot widen its share: the parent sets n, a slice passes only k, a call with no share reads nothing a slice found, and a duplicate key costs one read', () => {
  profileSet();
  reset(jobs(1, 80, { slice: true }));
  // no n set: no slice has a share, and nothing is read
  const noN = showShare(1, 1, 2);
  assert.equal(noN.code, 2);
  assert.match(noN.json.error, /no slice count was set for this round: only mark your jobs/);
  assert.equal(store.loadState().search.reads, undefined);
  assert.equal(slices(11).code, 0);
  // a slice that passes 1/1 or 1/2 takes k = 1 and the round's n: 4 reads, not 40
  const wide = runJobs(home, ['review', 'show', '--file', writeKeys(1, 20), '--share', '1/1']);
  assert.deepEqual([wide.code, wide.json.jobs.length, wide.json.notShown.length], [0, 4, 16]);
  assert.match(showShare(12, 21, 22).json.error, /your share number is 1 to 11/);
  // no share: nothing a slice found is shown, and no read is counted
  const none = runJobs(home, ['review', 'show', '--file', writeKeys(30, 49)]);
  assert.equal(none.code, 2);
  assert.match(none.json.error, /run it again with --share <k>, the share number in your prompt/);
  assert.equal(store.loadState().search.reads.keys.length, 4);
  // a key twice in one call costs one read: 4 reads, 3 keys with two of them repeated, 1 read left
  const dup = runJobs(home, ['review', 'show', key(40), key(41), key(42), key(40), key(40), '--share', '4']);
  assert.deepEqual([dup.json.jobs.length, dup.json.readsLeft, dup.json.notShown], [3, 1, undefined]);
  // n set again in the round: the new count is the round's, and a new period starts with none
  // a slice-form call with --slices is refused and saves nothing: the count stays
  const before = store.loadState().search.reads.n;
  for (const extra of [['--person', '--share', '4'], ['--share', '4'], ['--person']]) {
    const bad = runJobs(home, ['search', 'facts', ...extra, '--slices', '1']);
    assert.equal(bad.code, 2);
    assert.match(bad.json.error, /--slices is for the parent only/);
  }
  assert.equal(store.loadState().search.reads.n, before);
  assert.equal(slices(5).code, 0);
  assert.equal(share(5), 8, '40 over 5 slices');
  assert.equal(share(1), 4, 'the 4 reads slice 1 used count against its new share of 8');
  store.updateState((st) => { st.search.reads.period = '2000-01-01T00:00:00.000Z'; });
  assert.equal(showShare(1, 60, 61).code, 2, 'a new period has no count until the parent sets it');
  // the read wave claims its keys with J work --commit and then reads them with no share
  slices(11);
  const wave = runJobs(home, ['work', '--commit', '--check', '3', '--groups'], { offline: true }).json;
  assert.ok(wave.groups && wave.groups.length, JSON.stringify(wave).slice(0, 300));
  assert.equal(runJobs(home, ['review', 'show', '--file', wave.groups[0].path]).code, 0, 'claimed keys are read with no share');
});

test('J work hands out no job a slice found without a count: not before the slices read, and not a pile of an earlier period', () => {
  profileSet();
  reset(jobs(1, 30, { slice: true, finder: { fit: 85, why: 'x', at: 'x' } }));
  const handed = (args) => runJobs(home, ['work', ...args], { offline: true }).json.items.filter((i) => i.reason === 'new_job').length;
  assert.equal(handed([]), 0, 'the reads of slices that have not read yet stay theirs');
  assert.equal(handed(['--check', '10']), 10, 'the parent counts after the slices are back');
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
