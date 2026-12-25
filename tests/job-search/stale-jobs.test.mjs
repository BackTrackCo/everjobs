import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeFetch, handOut, mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';

// Is a saved job still worth applying to: code reads what the job's board says and records it, the model says yes or stale, and code
// applies the answer. No age, score or count removes a job.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const prep = await import(`${S}prepare.mjs`);
const boards = await import(`${S}boardsearch.mjs`);
const apply = await import(`${S}apply.mjs`);

const J = (...a) => runJobs(home, a, { offline: true });
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const empty = { rules: [], lessons: [] };
const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const PROFILE = { places: ['Berlin'], facts: { first_name: 'Ada', last_name: 'Example', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', resumeText: 'Ada builds compilers.' };
const plain = [{ label: 'First name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }, { label: 'Resume', required: true, type: 'input_file' }];
const key = (n) => `https://boards.greenhouse.io/acme/jobs/${n}`;
// A saved job from an earlier period, on acme's board.
const saved = (n, over = {}) => mkJob({ key: key(n), sourceId: String(n), status: 'reviewed', fit: 90 - n, company: `Co${n}`, title: `Engineer ${n}`, questions: plain, firstSeen: ago(200), lastSeen: ago(3), layoffCheckedAt: '2026-12-01T00:00:00Z', ...over });
function reset(jobs, profile = PROFILE) {
  for (const f of ['rules.json', 'profile.json']) fs.rmSync(path.join(dir(), f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify({ ...profile, updates: false }));
  noReferrals();
  return JSON.parse(fs.readFileSync(path.join(dir(), 'profile.json'), 'utf8'));
}
const job = (n) => store.loadState().jobs[key(n)];
const BOARD = 'https://boards-api.greenhouse.io/v1/boards/acme/jobs';
const board = (...ids) => ({ [BOARD]: { jobs: ids.map((id) => ({ id, title: `Engineer ${id}`, location: { name: 'Berlin' }, absolute_url: key(id), content: 'the text of today', updated_at: ago(1) })) } });
const readBoards = (keys, fetch, since = Date.now()) => boards.readBoardFacts({ keys, fetch, since, load: store.loadState, update: store.updateState });
// One committed work list with the helper files, then the helper's answers for them.
function check(answers) {
  const r = J('work', '--commit', '--groups');
  assert.equal(r.code, 0, r.stderr);
  const files = (r.json.stale || []).map((f) => f.path);
  if (!answers) return files;
  return J('stale', 'answer', '--file', files[0], '--answers', JSON.stringify(answers));
}

test('the board is read once for its saved jobs: not listed is recorded, and the job stays until the model answers', async () => {
  reset([saved(1), saved(2)]);
  const f = fakeFetch(board(2));
  await readBoards([key(1), key(2)], f);
  assert.equal(f.calls.length, 1, 'one free read for both jobs');
  assert.equal(job(1).boardSays.says, 'not_listed');
  assert.equal(job(2).boardSays.says, 'listed');
  assert.equal(job(2).boardSays.text, 'the text of today');
  assert.equal(job(2).desc, 'build things', 'the saved text and its score stay');
  for (const n of [1, 2]) assert.deepEqual([job(n).status, job(n).left, job(n).hash], ['reviewed', undefined, 'h1']);
});

test('a read that fails, and a board that comes back empty, never say "not listed"', async () => {
  for (const map of [{ [BOARD]: 500 }, board()]) {
    reset([saved(1)]);
    await readBoards([key(1)], fakeFetch(map));
    assert.equal(job(1).boardSays.says, 'unread');
    assert.equal(job(1).boardSays.listed, undefined);
  }
});

test('a sweep that reads the whole board records the same facts for every saved job of it, and changes no status', async () => {
  const profile = reset([saved(1), saved(2, { status: 'apply_ready' })]);
  await boards.runBoxSweep({ state: store.loadState(), profile, overlay: empty, words: { title: ['Engineer'] }, fetch: fakeFetch(board(2)), only: [{ name: 'Acme', ats: 'greenhouse', token: 'acme' }], onBatch: (part) => store.updateState((s) => { boards.persistBox(s, part); }) });
  assert.equal(job(1).boardSays.says, 'not_listed');
  assert.equal(job(2).boardSays.says, 'listed');
  assert.deepEqual([job(1).status, job(2).status], ['reviewed', 'apply_ready']);
});

test('nothing prepares a saved job before its check; with no answer it stays in the list, however old it is', async () => {
  const profile = reset([saved(1)]);
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(job(1).status, 'reviewed', 'held for the check');
  assert.deepEqual(work.workList({ commit: true }).items.map((i) => i.reason), ['stale_due']);
  const later = Date.now() + 21 * 60000;
  assert.deepEqual([...work.staleHeld(store.loadState(), profile, empty, later)], [], 'no helper answered in time: the job goes on as before');
  assert.equal(job(1).left, undefined);
  assert.ok(work.plannedJobs(store.loadState(), profile, empty, later).some((j) => j.key === key(1)));
});

test('a job found in this period is not checked', () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString() })]);
  assert.deepEqual(work.staleSet(store.loadState(), profile, empty), []);
});

test('a picked job that the model calls stale leaves with one line, and J retry brings it back', async () => {
  const profile = reset([saved(1, { kept: true, keptAt: ago(2) }), saved(2)]);
  const [file] = check();
  const shown = J('stale', 'show', '--file', file);
  const view = JSON.parse(fs.readFileSync(shown.json.file, 'utf8'));
  const one = view.jobs.find((j) => j.key === key(1));
  assert.equal(one.board, 'the board could not be read', 'the board read had no network');
  assert.ok(one.picked && one.page === key(1) && one.text.join(' ') === 'build things');
  const res = J('stale', 'answer', '--file', file, '--answers', JSON.stringify([{ key: key(1), stale: true, why: 'its deadline has passed.' }, { key: key(2), stale: false }, { key: 'https://example.test/other', stale: true, why: 'x' }]));
  assert.deepEqual([res.json.stale, res.json.kept, res.json.refused.map((r) => r.key)], [[key(1)], [key(2)], ['https://example.test/other']]);
  assert.equal(job(1).left.reason, 'stale');
  assert.equal(job(1).left.facts.board, 'unread');
  assert.ok(!work.plannedJobs(store.loadState(), profile, empty).some((j) => j.key === key(1)), 'not brought and not prepared');
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(job(1).status, 'reviewed');
  assert.equal(job(2).status, 'apply_ready');
  assert.ok(!work.workList().items.some((i) => i.key === key(1)), 'no work for it');
  const line = work.staleLine(job(1));
  assert.ok(J('report').stdout.includes(line), 'one line with the reason');
  assert.equal(job(1).left.told, true);
  assert.ok(!J('report').stdout.includes(line), 'said once');
  assert.equal(J('retry', key(1)).code, 0);
  assert.equal(job(1).left, null);
  assert.equal(job(1).askedAgain.calledStaleFor, 'its deadline has passed');
  assert.deepEqual(work.staleSet(store.loadState(), profile, empty).map((j) => j.key).filter((k) => k === key(1)), [key(1)]);
  assert.ok(!work.staleHeld(store.loadState(), profile, empty).has(key(1)), 'their word wins at once');
});

test('a job the person said yes to stays out until they were told why, also when news comes before the report', async () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString() })]);
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(J('ask', 'approve').code, 0);
  assert.equal(J('approve', '--all').code, 0);
  store.updateState((s) => { s.jobs[key(1)].firstSeen = ago(2); });
  const [file] = check();
  J('stale', 'answer', '--file', file, '--answers', JSON.stringify([{ key: key(1), stale: true, why: 'the role is filled' }]));
  await readBoards([key(1)], fakeFetch(board(2)), Date.now() + DAY);
  await readBoards([key(1)], fakeFetch(board(1)), Date.now() + 2 * DAY);
  store.updateState((s) => { s.jobs[key(1)].hash = 'h2'; });
  const committed = J('work', '--commit');
  assert.equal(job(1).left.reason, 'stale');
  assert.ok(!committed.json.items.some((i) => i.key === key(1) || (i.keys || []).includes(key(1))), 'no work for it yet');
  const line = work.staleLine(job(1));
  assert.ok(J('report').stdout.includes(line), 'the person is still told');
  work.workList({ commit: true });
  assert.equal(job(1).left, null, 'once told, the news brings it back');
  assert.deepEqual([...work.staleHeld(store.loadState(), profile, empty)], [key(1)]);
});

test('a helper that answers part of its file: the rest gets one more helper, then is no longer listed', () => {
  const profile = reset([saved(1), saved(2)]);
  const [file] = check();
  J('stale', 'answer', '--file', file, '--answers', JSON.stringify([{ key: key(1), stale: false }]));
  const again = J('work', '--commit', '--groups').json;
  assert.deepEqual([again.stale, Boolean(again.staleNext)], [[], true], 'no new file, and the output says what to do');
  const retry = J('work', '--commit', '--groups', '--retry').json;
  assert.deepEqual([retry.stale.map((f) => f.count), retry.staleNext], [[1], undefined]);
  assert.ok(!work.workList({ commit: true }).items.some((i) => i.reason === 'stale_due'), 'no check left to run, so no loop');
  assert.deepEqual([...work.staleHeld(store.loadState(), profile, empty)], [key(2)], 'still held for its time');
  assert.deepEqual([...work.staleHeld(store.loadState(), profile, empty, Date.now() + 21 * 60000)], []);
  const next = work.workList({ now: Date.now() + DAY }).items.find((i) => i.reason === 'stale_due');
  assert.ok(next.keys.includes(key(2)), 'asked about again in the next period');
});

test('a job left as stale comes back and is judged again when its board lists it again, or its text changes', async () => {
  const profile = reset([saved(1), saved(2)]);
  await readBoards([key(1), key(2)], fakeFetch(board(3)));
  const [file] = check();
  assert.equal(J('stale', 'answer', '--file', file, '--answers', JSON.stringify([1, 2].map((n) => ({ key: key(n), stale: true, why: 'its board no longer lists it' })))).code, 0);
  work.workList({ commit: true });
  assert.equal(job(1).left.reason, 'stale', 'a board that still does not list it brings nothing back');
  await readBoards([key(1)], fakeFetch({ [BOARD]: 500 }), Date.now() + DAY);
  work.workList({ commit: true });
  assert.equal(job(1).left.reason, 'stale', 'nor does a failed read');
  await readBoards([key(1)], fakeFetch(board(1)), Date.now() + DAY);
  store.updateState((s) => { s.jobs[key(2)].hash = 'h2'; });
  work.workList({ commit: true });
  assert.deepEqual([job(1).left, job(2).left], [null, null]);
  assert.deepEqual([...work.staleHeld(store.loadState(), profile, empty)].sort(), [key(1), key(2)]);
});

test('a form that is being filled, or may be out, is never touched', () => {
  const sheet = { passed: true, hash: 'h', fields: [] };
  const busy = [saved(1, { status: 'apply_ready', sheet }), saved(2, { status: 'apply_ready', sheet, fillReady: { at: ago(0) } }), saved(3, { status: 'apply_ready', sheet, mayAt: ago(0) })];
  const profile = reset(busy);
  store.updateState((s) => handOut(s, key(1)));
  assert.deepEqual(work.staleSet(store.loadState(), profile, empty), []);
  const r = J('leave', key(1), key(2), key(3), '--reason', 'stale');
  assert.deepEqual([r.json.left, r.json.asItWas], [0, [key(1), key(2), key(3)]]);
  for (const n of [1, 2, 3]) assert.deepEqual([job(n).status, job(n).left, Boolean(job(n).sheet)], ['apply_ready', undefined, true]);
});

test('a yes to a form already shown is taken while its check waits, the send waits for the answer, and a stale answer drops the yes', async () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString() })]);
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(job(1).status, 'apply_ready');
  assert.equal(J('ask', 'approve').code, 0);
  // the next period: the job is saved from an earlier one now
  store.updateState((s) => { s.jobs[key(1)].firstSeen = ago(2); });
  assert.equal(J('approve', '--all').code, 0);
  assert.ok(store.loadState().approvals[key(1)]);
  const state = store.loadState();
  const next = apply.applyNext({ state, profile, overlay: empty, mode: 'attended', batchOpen: true, workingFolder: home, held: work.staleHeld(state, profile, empty) });
  assert.deepEqual([next.handouts, next.queue.map((q) => q.reason)], [[], ['stale_check']]);
  assert.equal(job(1).parked, null, 'never parked for this');
  const [file] = check();
  J('stale', 'answer', '--file', file, '--answers', JSON.stringify([{ key: key(1), stale: true, why: 'the role is filled' }]));
  assert.deepEqual([job(1).status, store.loadState().approvals[key(1)]], ['reviewed', undefined]);
  const line = work.staleLine(job(1));
  assert.ok(J('report').stdout.includes(line));
  assert.equal(J('retry', key(1)).code, 0);
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(job(1).status, 'apply_ready', 'back and ready again, with no yes until the person gives one');
  assert.equal(store.loadState().approvals[key(1)], undefined);
});

test('a helper that reads "closed" on the application page takes the job out, with no lookup of another page', async () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString() })]);
  await prep.prepareInCode({ fetch: null, profile });
  store.updateState((s) => handOut(s, key(1)));
  const r = J('stop', key(1), '--kind', 'closed', '--step', job(1).inFlight.step);
  assert.equal(r.json.left, 'stale', r.stdout);
  assert.deepEqual([job(1).status, job(1).left.reason, job(1).left.facts.board, job(1).sheet, job(1).lookup], ['reviewed', 'stale', 'page_closed', null, undefined]);
});
