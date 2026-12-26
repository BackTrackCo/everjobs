import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeFetch, handOut, mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';

// A saved job that its board no longer lists, or whose page says it is closed, leaves the list. Code applies these facts and nothing else.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const prep = await import(`${S}prepare.mjs`);
const boards = await import(`${S}boardsearch.mjs`);
const { fetchBoard } = await import(`${S}boards.mjs`);

const J = (...a) => runJobs(home, a, { offline: true });
// `J` with the boards served from `map`.
function online(map, ...a) {
  process.env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(`const m=${JSON.stringify(map)};globalThis.fetch=async(u)=>{const k=Object.keys(m).find((x)=>String(u).startsWith(x));if(!k)throw new Error('offline test');return{ok:true,status:200,json:async()=>m[k],text:async()=>JSON.stringify(m[k])};};`)}`;
  try { return runJobs(home, a); } finally { delete process.env.NODE_OPTIONS; }
}
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const empty = { rules: [], lessons: [] };
const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const PROFILE = { places: ['Berlin'], facts: { first_name: 'Ada', last_name: 'Example', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', resumeText: 'Ada builds compilers.' };
const plain = [{ label: 'First name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }, { label: 'Resume', required: true, type: 'input_file' }];
const key = (n, token = 'acme') => `https://boards.greenhouse.io/${token}/jobs/${n}`;
// A saved job from an earlier period.
const saved = (n, over = {}, token = 'acme') => mkJob({ key: key(n, token), sourceId: String(n), board: `greenhouse:${token}`, status: 'reviewed', fit: 90 - n, company: `Co${n}`, title: `Engineer ${n}`, questions: plain, firstSeen: ago(200), lastSeen: ago(3), layoffCheckedAt: '2026-12-01T00:00:00Z', ...over });
function reset(jobs) {
  for (const f of ['rules.json', 'profile.json']) fs.rmSync(path.join(dir(), f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify({ ...PROFILE, updates: false }));
  noReferrals();
  return JSON.parse(fs.readFileSync(path.join(dir(), 'profile.json'), 'utf8'));
}
const job = (n, token) => store.loadState().jobs[key(n, token)];
const api = (token = 'acme') => `https://boards-api.greenhouse.io/v1/boards/${token}/jobs`;
const listing = (token, ...ids) => ({ jobs: ids.map((id) => ({ id, title: `Engineer ${id}`, location: { name: 'Berlin' }, absolute_url: key(id, token), content: 'the text of today', updated_at: ago(1) })) });
const board = (...ids) => ({ [api()]: listing('acme', ...ids) });
const takeOut = (profile, now) => store.updateState((s) => work.takeOutUnlisted(s, empty, profile, now));
// A read of these jobs' boards in a later period, `days` from now, then the board fact applied.
async function read(profile, keys, fetch, days = 0) {
  const now = Date.now() + days * DAY;
  await boards.readBoardFacts({ keys, fetch, since: now, load: store.loadState, update: store.updateState, now });
  return takeOut(profile, now);
}

test('a board that lists other jobs and not this one takes it out; the listed one stays as it was', async () => {
  const profile = reset([saved(1), saved(2)]);
  const f = fakeFetch(board(2));
  assert.deepEqual(await read(profile, [key(1), key(2)], f), [key(1)]);
  assert.equal(f.calls.length, 1, 'one free read for both jobs');
  assert.deepEqual([job(1).left.reason, job(1).left.why], ['gone', 'its board no longer lists it']);
  assert.deepEqual([job(2).boardSays.says, job(2).left, job(2).status, job(2).desc, job(2).hash], ['listed', undefined, 'reviewed', 'build things', 'h1']);
});

const unreadable = {
  'an HTTP error': fakeFetch({ [api()]: 500 }),
  'a timeout': async () => { throw new DOMException('timed out', 'TimeoutError'); },
  'an empty body': fakeFetch({ [api()]: '' }),
  'a board with no job at all': fakeFetch(board()),
  'a body that is JSON null': fakeFetch({ [api()]: 'null' }),
  'a job list that is not a list': fakeFetch({ [api()]: { jobs: {} } }),
  'a job that is null': fakeFetch({ [api()]: { jobs: [null] } }),
  'jobs with no id': fakeFetch({ [api()]: { jobs: [{ title: 'moved' }] } }),
};
for (const [name, fetch] of Object.entries(unreadable)) {
  test(`${name} is "could not be read", never "not listed"`, async () => {
    const profile = reset([saved(1)]);
    assert.deepEqual(await read(profile, [key(1)], fetch), []);
    assert.deepEqual([job(1).boardSays.says, job(1).boardSays.listed, job(1).left], ['unread', undefined, undefined]);
  });
}

test('one link still listed keeps a job saved under two links; a job on two boards is not judged by one', async () => {
  const profile = reset([
    saved(1, { alsoAt: [key(7)] }),
    saved(2, { alsoAt: [key(2, 'beta')] }),
  ]);
  assert.deepEqual(await read(profile, [key(1)], fakeFetch(board(7))), []);
  assert.equal(job(1).boardSays.says, 'listed');
  await boards.runBoxSweep({ state: store.loadState(), profile, overlay: empty, words: { title: ['Engineer'] }, fetch: fakeFetch(board(7)), only: [{ name: 'Acme', ats: 'greenhouse', token: 'acme' }], onBatch: (part) => store.updateState((s) => { boards.persistBox(s, part); }) });
  assert.equal(job(2).boardSays.says, 'unread');
});

test('a job on no known board is not checked', async () => {
  const url = 'https://careers.example.test/jobs/1';
  const profile = reset([mkJob({ key: url, ats: null, board: null, status: 'reviewed', fit: 90, firstSeen: ago(30) })]);
  const f = fakeFetch({});
  assert.deepEqual(await read(profile, [url], f), []);
  assert.deepEqual([f.calls.length, store.loadState().jobs[url].boardSays], [0, undefined]);
});

test('a sweep records the same facts for every saved job of a board it reads, and changes no status', async () => {
  const profile = reset([saved(1), saved(2, { status: 'apply_ready' })]);
  await boards.runBoxSweep({ state: store.loadState(), profile, overlay: empty, words: { title: ['Engineer'] }, fetch: fakeFetch(board(2)), only: [{ name: 'Acme', ats: 'greenhouse', token: 'acme' }], onBatch: (part) => store.updateState((s) => { boards.persistBox(s, part); }) });
  assert.deepEqual([job(1).boardSays.says, job(2).boardSays.says], ['not_listed', 'listed']);
  assert.deepEqual([job(1).status, job(2).status, job(1).left], ['reviewed', 'apply_ready', undefined]);
});

test('J work --commit takes a gone job out before anything is prepared, checks the one that takes its place, and J retry keeps it', () => {
  const profile = reset([saved(1, { kept: true, keptAt: ago(2) }), saved(2, {}, 'beta'), saved(3, {}, 'gamma')]);
  J('rules', 'add', '--effect', 'period_max', '--value', '1', '--words', 'one each round');
  const map = { ...board(9), [api('beta')]: listing('beta', 9), [api('gamma')]: listing('gamma', 3) };
  const r = online(map, 'work', '--commit');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual([job(1).left.reason, job(2, 'beta').left.reason], ['gone', 'gone']);
  assert.deepEqual([job(1).status, job(3, 'gamma').status], ['reviewed', 'apply_ready']);
  assert.ok(!r.json.items.some((i) => [key(1), key(2, 'beta')].includes(i.key)), 'no work for a gone job');
  const line = work.takenOutLine(job(1));
  assert.equal(line, 'I took out Engineer 1 at Co1, which you picked: its board no longer lists it. Say "try it anyway" to keep it.');
  assert.ok(J('report').stdout.includes(line));
  assert.ok(!J('report').stdout.includes(line), 'said once');
  assert.equal(J('retry', key(1)).code, 0);
  online(map, 'work', '--commit');
  assert.equal(job(1).left, null, 'their word wins over the same fact');
  assert.deepEqual(takeOut(profile), []);
});

test('it comes back only when its board lists it again, and a new "not listed" after that counts', async () => {
  const profile = reset([saved(1)]);
  await read(profile, [key(1)], fakeFetch(board(2)));
  await read(profile, [key(1)], fakeFetch({ [api()]: 500 }), 1);
  store.updateState((s) => { s.jobs[key(1)].hash = 'h2'; });
  work.workList({ commit: true });
  assert.equal(job(1).left.reason, 'gone', 'neither a failed read nor a new text brings it back');
  await read(profile, [key(1)], fakeFetch(board(1)), 2);
  work.workList({ commit: true });
  assert.equal(job(1).left, null);
  assert.deepEqual(await read(profile, [key(1)], fakeFetch(board(2)), 3), [key(1)]);
  store.updateState((s) => { work.comeBack(s.jobs[key(1)]); });
  await read(profile, [key(1)], fakeFetch(board(1)), 4);
  assert.equal(job(1).boardSays.anyway, undefined, 'listed again ends their override');
  assert.deepEqual(await read(profile, [key(1)], fakeFetch(board(2)), 5), [key(1)]);
});

test('a job the person said yes to loses the yes, and stays out until they were told why', async () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString() })]);
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(J('ask', 'approve').code, 0);
  assert.equal(J('approve', '--all').code, 0);
  await read(profile, [key(1)], fakeFetch(board(2)));
  assert.deepEqual([job(1).status, store.loadState().approvals[key(1)]], ['reviewed', undefined]);
  await read(profile, [key(1)], fakeFetch(board(1)), 1);
  work.workList({ commit: true });
  assert.equal(job(1).left.reason, 'gone', 'listed again before they were told');
  assert.ok(J('report').stdout.includes(work.takenOutLine(job(1))));
  work.workList({ commit: true });
  assert.equal(job(1).left, null);
});

test('a form that is being filled, is filled or may be out is never touched', async () => {
  const sheet = { passed: true, hash: 'h', fields: [] };
  const profile = reset([1, 2, 3].map((n) => saved(n, { status: 'apply_ready', sheet, ...(n === 2 ? { fillReady: { at: ago(0) } } : {}), ...(n === 3 ? { mayAt: ago(0) } : {}) })));
  store.updateState((s) => handOut(s, key(1)));
  assert.deepEqual(work.checkSet(store.loadState(), profile, empty), []);
  assert.deepEqual(await read(profile, [1, 2, 3].map((n) => key(n)), fakeFetch(board(9))), []);
  for (const n of [1, 2, 3]) assert.deepEqual([job(n).status, job(n).left, Boolean(job(n).sheet)], ['apply_ready', undefined, true]);
});

test('a helper that reads "closed" on the application page takes the job out, with no lookup of another page', async () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString(), kept: true })]);
  await prep.prepareInCode({ fetch: null, profile });
  store.updateState((s) => handOut(s, key(1)));
  const r = J('stop', key(1), '--kind', 'closed', '--step', job(1).inFlight.step);
  assert.equal(r.json.left, 'gone', r.stdout);
  assert.deepEqual([job(1).status, job(1).left.reason, job(1).sheet, job(1).lookup], ['reviewed', 'gone', null, undefined]);
  assert.ok(J('report').stdout.includes('which you picked: its application page says it is closed.'));
});

test('a job on no known board leaves too, when a helper reads "closed" on its page', () => {
  const url = 'https://careers.example.test/jobs/1';
  reset([mkJob({ key: url, ats: null, board: null, status: 'reviewed', fit: 90, kept: true, firstSeen: ago(30) })]);
  const r = J('stop', url, '--kind', 'closed');
  assert.equal(r.json.left, 'gone', r.stdout);
  assert.equal(store.loadState().jobs[url].left.why, 'its application page says it is closed');
  assert.ok(J('report').stdout.includes('which you picked: its application page says it is closed.'));
});

test('in a new period no job is offered or handed out before the board check; a fact already read is applied there', async () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString() }), saved(2, { firstSeen: new Date().toISOString() })]);
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(J('ask', 'approve').code, 0);
  assert.equal(J('approve', key(1)).code, 0);
  store.updateState((s) => { for (const j of Object.values(s.jobs)) j.firstSeen = ago(200); });
  J('batch', 'open');
  for (const args of [['ask', 'approve'], ['ask', 'approval', '--key', key(2)], ['apply', 'next']]) {
    const r = J(...args);
    assert.deepEqual([r.code, r.json.why], [4, 'work_first'], args.join(' '));
  }
  assert.equal(job(1).inFlight, undefined);
  // A sweep of this period read the board and nothing has applied it yet.
  await boards.readBoardFacts({ keys: [key(1), key(2)], fetch: fakeFetch(board(2)), since: Date.now(), load: store.loadState, update: store.updateState });
  assert.deepEqual(J('apply', 'next').json.handouts, []);
  assert.deepEqual([job(1).left.reason, store.loadState().approvals[key(1)]], ['gone', undefined]);
  const card = J('ask', 'approve');
  assert.ok(card.stdout.includes('Co2') && !card.stdout.includes('Co1'), card.stdout);
  assert.equal(J('ask', 'approval', '--key', key(1)).json.why, 'gone');
});

const odd = () => fakeFetch({ [api()]: { jobs: [null, { title: 'no id' }, ...listing('acme', 2, 3).jobs] } });

test('the search keeps the usable jobs of a board with odd entries', async () => {
  const r = await fetchBoard({ ats: 'greenhouse', token: 'acme' }, odd());
  assert.deepEqual([r.ok, r.partial, r.jobs.map((j) => j.sourceId)], [true, true, ['2', '3']]);
  assert.equal((await fetchBoard({ ats: 'greenhouse', token: 'acme' }, fakeFetch(board(2)))).partial, undefined);
});

test('a partial read never takes a job out, and still records the one it lists', async () => {
  const profile = reset([saved(1), saved(2)]);
  assert.deepEqual(await read(profile, [key(1), key(2)], odd()), []);
  assert.deepEqual([job(1).boardSays.says, job(1).left, job(2).boardSays.says], ['unread', undefined, 'listed']);
  await boards.runBoxSweep({ state: store.loadState(), profile, overlay: empty, words: { title: ['Engineer'] }, fetch: odd(), only: [{ name: 'Acme', ats: 'greenhouse', token: 'acme' }], onBatch: (part) => store.updateState((s) => { boards.persistBox(s, part); }) });
  assert.deepEqual([job(1).boardSays.says, job(2).boardSays.says], ['unread', 'listed']);
  assert.ok(Object.values(store.loadState().jobs).some((j) => j.sourceId === '3'), 'the search stored the other job of that board');
});

test('in a new period the board check holds no command for a form that is filled or may be out', async () => {
  const profile = reset([1, 2, 3].map((n) => saved(n, { firstSeen: new Date().toISOString() })));
  await prep.prepareInCode({ fetch: null, profile });
  store.updateState((s) => { for (const j of Object.values(s.jobs)) j.firstSeen = ago(200); handOut(s, key(1)); handOut(s, key(2)); s.jobs[key(2)].mayAt = ago(0); });
  const stop = (n, kind) => J('stop', key(n), '--kind', kind, '--filled', '--step', job(n).inFlight.step);
  assert.deepEqual([stop(1, 'captcha').json.fillReady, stop(2, 'email_code').json.parked], ['captcha', 'sent_unknown']);
  assert.equal(J('ask', 'approval', '--key', key(3)).json.why, 'work_first', 'the third job is not filled');
  assert.equal(J('ask', 'approval', '--key', key(1)).json.why, 'captcha');
  assert.equal(J('ask', 'approval', '--key', key(2)).json.why, 'email_code');
  assert.deepEqual(await read(profile, [1, 2].map((n) => key(n)), fakeFetch(board(9))), [key(3)], 'only the unfilled one leaves');
  assert.equal(J('submitted', key(1)).code, 0);
  assert.equal(J('unpark', key(2)).code, 0);
  assert.deepEqual([job(1).status, job(2).left], ['submitted', undefined]);
});
