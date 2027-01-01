import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const lease = await import('../../skills/everjobs-start/scripts/lib/lease.mjs');
const watcher = await import('../../skills/everjobs-start/scripts/lib/watcher.mjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');
const reset = (jobs = []) => { fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'run'), { recursive: true, force: true }); store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; }); noReferrals(); };

test('the work-list has items, held, inventory, rules; an empty one says so and still exits 0', () => {
  reset();
  const empty = work.workList({ now: NOW });
  assert.deepEqual(Object.keys(empty).sort(), ['bring', 'empty', 'held', 'heldForPeriod', 'inventory', 'items', 'notify', 'notifyQuiet', 'rules']);
  assert.equal(empty.empty, true);
  const r = runJobs(home, ['work']);
  assert.equal(r.code, 0, 'an empty list is not an error: a new user sees no failure');
  assert.equal(r.json.empty, true);
  reset([mkJob()]);
  assert.equal(work.workList({ now: NOW }).empty, false, 'a job that waits for a judgment is counted: the list is not empty');
  assert.equal(work.workList({ now: NOW }).items.length, 0);
  assert.equal(runJobs(home, ['work']).code, 0);
});

test('a parked item never wakes the model again until its key or reasons change', () => {
  const j = mkJob();
  reset([j]);
  store.updateState((s) => work.park(s.jobs[j.key], ['captcha']));
  assert.equal(work.workList({ now: NOW }).items.length, 0);
  assert.equal(work.workList({ now: NOW }).empty, true);
  assert.equal(work.workList({ now: NOW }).inventory.length, 1);
  // same key, same reasons: no change
  assert.equal(store.updateState((s) => work.park(s.jobs[j.key], ['captcha'])), false);
  // changed reasons: a change
  assert.equal(store.updateState((s) => work.park(s.jobs[j.key], ['captcha', 'login'])), true);
  // changed content (key includes the hash): a change
  store.updateState((s) => { s.jobs[j.key].hash = 'other'; });
  assert.equal(store.updateState((s) => work.park(s.jobs[j.key], ['captcha', 'login'])), true);
});

test('a job past new whose verdict went stale stays in the plain list and wakes the watcher, and --groups hands it to a slice', async () => {
  reset();
  await lease.claimLease({ holder: 'w', now: NOW });
  const seen = { sig: null };
  const j = mkJob({ status: 'apply_ready', fit: 88, mark: 'fit', reviewedHash: 'old', hash: 'new' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const plain = work.workList({ now: NOW });
  assert.ok(plain.items.some((i) => i.key === j.key && i.reason === 'review_due'));
  assert.match(plain.items.find((i) => i.reason === 'review_due').gate, /J work --commit --groups/);
  assert.equal(plain.judgeWaits, undefined, 'only what the round judges first is counted');
  const t = await watcher.tick({ holder: 'w', now: NOW + 2000, seen });
  assert.match(t.lines.join(' '), /1 review_due/);
  const grouped = work.workList({ now: NOW, groups: true });
  assert.ok(grouped.items.some((i) => i.key === j.key && i.reason === 'review_due'), 'the same item is in the list of --groups, where jobs.mjs moves it into a slice file');
});

test('an employer page is looked up only for the jobs this period can use: best fit within the number they set, whose form they want', () => {
  const jobs = [90, 80, 70, 20].map((fit, i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i + 1}`, status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: `Co${i + 1}`, fit, employerWebsite: `co${i + 1}.test` }));
  reset(jobs);
  const lookups = (max) => work.buildWorkList(store.loadState(), { rules: [{ id: 'p', effect: 'period_max', value: max, words: 'w', date: '2026-11-23' }], lessons: [] }, NOW, {}).items.filter((i) => i.reason === 'employer_page').map((i) => i.company).sort();
  assert.deepEqual([lookups('none'), lookups(2)], [['Co1', 'Co2', 'Co3', 'Co4'], ['Co1', 'Co2']]);
  store.updateState((s) => { jobs.forEach((j, i) => { s.jobs[j.key].action = ['show', 'skip', 'prepare', 'prepare'][i]; }); });
  assert.deepEqual(lookups(2), ['Co3', 'Co4'], 'a job they only want to see gets no lookup and takes no room');
});

// Two chats on one computer, a session id each, and one search due (the daily task runs while a chat is open).
const asSession = (id, args) => {
  process.env.CLAUDE_CODE_SESSION_ID = id;
  return runJobs(home, args, { offline: true }).json;
};
const searchDue = () => {
  reset();
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'backend engineer' }, places: ['Berlin'] })]);
  runJobs(home, ['start', 'record', '--mode', 'attended', '--frequency', 'daily']);
};
const handedOut = (o) => o.items.filter((i) => i.reason === 'search_due').length;
const ageClaim = (ms) => store.updateState((s) => { const c = s.claims['search|search_due']; c.at = new Date(Date.parse(c.at) - ms).toISOString(); });

test('one due search is handed to one session: a second one is told that another does it', () => {
  searchDue();
  const first = asSession('a', ['work', '--commit']);
  const second = asSession('b', ['work', '--commit', '--unattended']);
  assert.equal(handedOut(first) + handedOut(second), 1);
  assert.equal(second.searchTaken, work.searchTaken(store.loadState().claims['search|search_due'].at));
  assert.match(second.searchTaken, /^Another session was on the search at \d\d:\d\d\.$/);
  assert.equal(handedOut(asSession('b', ['work', '--commit'])), 0, 'asking again takes nothing over');
  assert.equal(handedOut(asSession('a', ['work', '--commit'])), 1, 'the session that has the search still gets it');
});

test('a search whose session died is handed out again; one that still runs its search commands keeps it', () => {
  searchDue();
  asSession('a', ['work', '--commit']);
  ageClaim(work.CLAIM_MS - 60000);
  asSession('a', ['search', 'facts']); // the round goes on
  ageClaim(work.CLAIM_MS - 60000);
  assert.equal(handedOut(asSession('b', ['work', '--commit'])), 0, 'still taken, past the limit counted from the handout');
  ageClaim(work.CLAIM_MS); // no command of the round since: the session is gone
  assert.equal(handedOut(asSession('b', ['work', '--commit'])), 1);
  delete process.env.CLAUDE_CODE_SESSION_ID;
});

test('web results handed in during a round leave the search taken', () => {
  searchDue();
  asSession('a', ['work', '--commit']);
  const file = path.join(home, 'results.json');
  fs.writeFileSync(file, JSON.stringify({ need: 'web_search', results: [] }));
  assert.equal(asSession('a', ['ingest', file, '--slice', 'first queries']).error, undefined);
  assert.ok(store.loadState().claims['search|search_due']);
  delete process.env.CLAUDE_CODE_SESSION_ID;
});
