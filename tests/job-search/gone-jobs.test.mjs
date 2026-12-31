import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeFetch, handOut, mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';

// A saved job that its board no longer lists, or whose page says it is closed, is set to `closed`. Code applies these facts and nothing else.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const prep = await import(`${S}prepare.mjs`);
const boards = await import(`${S}boardsearch.mjs`);
const dedupe = await import(`${S}dedupe.mjs`);
const email = await import(`${S}email.mjs`);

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
const planned = (profile) => work.plannedJobs(store.loadState(), profile, empty).map((j) => j.key);
const api = (token = 'acme') => `https://boards-api.greenhouse.io/v1/boards/${token}/jobs`;
const listing = (token, ...ids) => ({ jobs: ids.map((id) => ({ id, title: `Engineer ${id}`, location: { name: 'Berlin' }, absolute_url: key(id, token), content: 'the text of today', updated_at: ago(1) })) });
const board = (...ids) => ({ [api()]: listing('acme', ...ids) });
const takeOut = (now) => store.updateState((s) => work.takeOutUnlisted(s, now));
// A read of these jobs' boards in a later period, `days` from now, then the board fact applied.
async function read(keys, fetch, days = 0) {
  const now = Date.now() + days * DAY;
  await boards.readBoardFacts({ keys, fetch, since: now, load: store.loadState, update: store.updateState, now });
  return takeOut(now);
}

test('a board that lists other jobs and not this one takes it out; the listed one stays as it was', async () => {
  const profile = reset([saved(1), saved(2)]);
  const f = fakeFetch(board(2));
  assert.deepEqual(await read([key(1), key(2)], f), [key(1)]);
  assert.equal(f.calls.length, 1, 'one free read for both jobs');
  assert.deepEqual([job(1).status, job(1).closed.why], ['closed', 'its board no longer lists it']);
  assert.deepEqual([job(2).boardSays.says, job(2).closed, job(2).status, job(2).desc, job(2).hash], ['listed', undefined, 'reviewed', 'build things', 'h1']);
});

const unreadable = {
  'an HTTP error': fakeFetch({ [api()]: 500 }),
  'a timeout': async () => { throw new DOMException('timed out', 'TimeoutError'); },
  'an empty body': fakeFetch({ [api()]: '' }),
  'a board with no job at all': fakeFetch(board()),
  'a body that is JSON null': fakeFetch({ [api()]: 'null' }),
  'a job list that is not a list': fakeFetch({ [api()]: { jobs: {} } }),
  'a job that is null': fakeFetch({ [api()]: { jobs: [null] } }),
  'entries with no id': fakeFetch({ [api()]: { jobs: [{ title: 'moved' }] } }),
};
for (const [name, fetch] of Object.entries(unreadable)) {
  test(`${name} is "could not be read", never "not listed"`, async () => {
    const profile = reset([saved(1)]);
    assert.deepEqual(await read([key(1)], fetch), []);
    assert.deepEqual([job(1).boardSays.says, job(1).boardSays.listed, job(1).status], ['unread', undefined, 'reviewed']);
  });
}

test('one link still listed keeps a job saved under two links; a job on two boards is not judged by one', async () => {
  const profile = reset([
    saved(1, { alsoAt: [key(7)] }),
    saved(2, { alsoAt: [key(2, 'beta')] }),
  ]);
  assert.deepEqual(await read([key(1)], fakeFetch(board(7))), []);
  assert.equal(job(1).boardSays.says, 'listed');
  await boards.runBoxSweep({ state: store.loadState(), profile, overlay: empty, words: { title: ['Engineer'] }, fetch: fakeFetch(board(7)), only: [{ name: 'Acme', ats: 'greenhouse', token: 'acme' }], onBatch: (part) => store.updateState((s) => { boards.persistBox(s, part); }) });
  assert.equal(job(2).boardSays.says, 'unread');
});

test('a job on no known board is not checked', async () => {
  const url = 'https://careers.example.test/jobs/1';
  const profile = reset([mkJob({ key: url, ats: null, board: null, status: 'reviewed', fit: 90, firstSeen: ago(30) })]);
  const f = fakeFetch({});
  assert.deepEqual(await read([url], f), []);
  assert.deepEqual([f.calls.length, store.loadState().jobs[url].boardSays], [0, undefined]);
});

test('a sweep records the same facts for every saved job of a board it reads, and changes no status', async () => {
  const profile = reset([saved(1), saved(2, { status: 'apply_ready' })]);
  await boards.runBoxSweep({ state: store.loadState(), profile, overlay: empty, words: { title: ['Engineer'] }, fetch: fakeFetch(board(2)), only: [{ name: 'Acme', ats: 'greenhouse', token: 'acme' }], onBatch: (part) => store.updateState((s) => { boards.persistBox(s, part); }) });
  assert.deepEqual([job(1).boardSays.says, job(2).boardSays.says], ['not_listed', 'listed']);
  assert.deepEqual([job(1).status, job(2).status, job(1).left], ['reviewed', 'apply_ready', undefined]);
});

test('J work --commit closes a gone job before anything is prepared, checks the one that takes its place, and J retry brings it back', () => {
  const profile = reset([saved(1, { kept: true, keptAt: ago(2) }), saved(2, {}, 'beta'), saved(3, {}, 'gamma')]);
  J('rules', 'add', '--effect', 'period_max', '--value', '1', '--words', 'one each round');
  const map = { ...board(9), [api('beta')]: listing('beta', 9), [api('gamma')]: listing('gamma', 3) };
  const r = online(map, 'work', '--commit');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual([job(1).status, job(2, 'beta').status, job(3, 'gamma').status], ['closed', 'closed', 'apply_ready']);
  assert.ok(!r.json.items.some((i) => [key(1), key(2, 'beta')].includes(i.key)), 'no work for a gone job');
  assert.deepEqual(J('report').json.closed.map((x) => [x.key, x.thePerson, x.why]), [[key(1), 'picked', 'its board no longer lists it']], 'not a job they never chose');
  assert.equal(J('report').json.closed, undefined, 'said once');
  assert.equal(J('retry', key(1)).code, 0);
  online(map, 'work', '--commit');
  assert.notEqual(job(1).status, 'closed', 'their word wins over the same fact');
  assert.deepEqual(takeOut(), []);
});

test('the check keeps reading a closed job the person picked, so it comes back when its board lists it again', () => {
  reset([saved(1, { kept: true, keptAt: ago(2) }), saved(2, {}, 'beta')]);
  online({ ...board(9), [api('beta')]: listing('beta', 9) }, 'work', '--commit');
  store.updateState((s) => { for (const j of Object.values(s.jobs)) j.boardSays.at = ago(2); });
  online({ ...board(1), [api('beta')]: listing('beta', 2) }, 'work', '--commit');
  assert.notEqual(job(1).status, 'closed');
  assert.equal(job(2, 'beta').status, 'closed', 'one they never chose is not read again by itself');
});

test('a pasted link that finds a closed job on its board again brings it back', async () => {
  const profile = reset([saved(1)]);
  await read([key(1)], fakeFetch(board(2)));
  assert.deepEqual(planned(profile), []);
  const file = path.join(process.env.HOME, 'pasted.json');
  fs.writeFileSync(file, JSON.stringify({ need: 'job_postings', status: 'fulfilled', query: { role: 'r', place: '', remote: false, since: null }, postings: [{ title: 'Engineer 1', employer: 'Co1', city: 'Berlin', region: '', country: '', employmentType: '', remote: false, postedAt: null, description: 'd', salary: null, applyLinks: [{ url: key(1), publisher: 'Greenhouse' }], sourceUrl: key(1) }] }));
  const r = online(board(1, 2), 'ingest', file);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(planned(profile), [key(1)], r.stdout);
});

test('an answer to the first list does not start on a job that closed since it was shown', () => {
  reset([1, 2, 3].map((n) => saved(n, { checkedAt: ago(1) })));
  store.updateState((s) => { s.start = { pick: { status: 'pending' } }; });
  J('report');
  online(board(2, 3), 'work', '--commit');
  const r = J('keep', key(1), key(2));
  assert.deepEqual(r.json.kept.map((j) => j.key), [key(2)]);
  assert.deepEqual(r.json.gone.map((j) => j.company), ['Co1']);
});

test('the same job found on the company page is a new job, not merged into the closed one', async () => {
  reset([saved(1)]);
  await read([key(1)], fakeFetch(board(2)));
  const url = 'https://careers.co1.example.test/jobs/eng';
  const added = store.updateState((s) => dedupe.mergeJobs(s, [{ url, company: 'Co1', title: 'Engineer 1', city: 'Berlin', place: 'Berlin|', desc: 'd', ats: null, board: null }], new Date().toISOString()));
  assert.deepEqual(added, [url]);
});

test('the intro email of a closed job is not handed out', async () => {
  reset([saved(1)]);
  store.updateState((s) => { s.contacts[key(1)] = [{ name: 'Bo', channel: 'email', email: 'bo@co1.example.test', emailFromPost: true, intro: { subject: 'hi', text: 'hello' } }]; });
  J('email', 'batch');
  store.updateState((s) => { for (const d of Object.values(email.emailState(s).drafts)) d.status = 'approved'; email.emailState(s).connector = 'send'; });
  await read([key(1)], fakeFetch(board(2)));
  assert.equal(J('email', 'next').json.handout, null);
});

test('the report names a job that waited for their yes, and no card is offered for it', async () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString() })]);
  await prep.prepareInCode({ fetch: null, profile });
  J('report');
  await read([key(1)], fakeFetch(board(2)));
  assert.deepEqual(J('report').json.closed.map((x) => x.key), [key(1)], 'the report has the job that left');
  assert.equal(J('ask', 'approval', '--key', key(1)).code, 4);
});

test('a closed job comes back only when its board lists it again, and a new "not listed" after that counts', async () => {
  reset([saved(1)]);
  await read([key(1)], fakeFetch(board(2)));
  await read([key(1)], fakeFetch({ [api()]: 500 }), 1);
  store.updateState((s) => { s.jobs[key(1)].hash = 'h2'; });
  assert.equal(job(1).status, 'closed', 'neither a failed read nor a new text brings it back');
  await read([key(1)], fakeFetch(board(1)), 2);
  assert.equal(job(1).status, 'reviewed');
  assert.deepEqual(await read([key(1)], fakeFetch(board(2)), 3), [key(1)]);
  store.updateState((s) => { store.reopen(s.jobs[key(1)]); });
  await read([key(1)], fakeFetch(board(1)), 4);
  assert.equal(job(1).boardSays.anyway, undefined, 'listed again ends their override');
  assert.deepEqual(await read([key(1)], fakeFetch(board(2)), 5), [key(1)]);
});

test('a job the person said yes to loses the yes, also when it comes back', async () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString() })]);
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(J('ask', 'approve').code, 0);
  assert.equal(J('approve', '--all').code, 0);
  await read([key(1)], fakeFetch(board(2)));
  assert.deepEqual([job(1).status, store.loadState().approvals[key(1)]], ['closed', undefined]);
  await read([key(1)], fakeFetch(board(1)), 1);
  assert.equal(store.loadState().approvals[key(1)], undefined);
});

test('a form that is being filled, is filled or may be out is never touched', async () => {
  const sheet = { passed: true, hash: 'h', fields: [] };
  const profile = reset([1, 2, 3].map((n) => saved(n, { status: 'apply_ready', sheet, ...(n === 2 ? { fillReady: { at: ago(0) } } : {}), ...(n === 3 ? { mayAt: ago(0) } : {}) })));
  store.updateState((s) => handOut(s, key(1)));
  assert.deepEqual(work.checkSet(store.loadState(), profile, empty), []);
  assert.deepEqual(await read([1, 2, 3].map((n) => key(n)), fakeFetch(board(9))), []);
  for (const n of [1, 2, 3]) assert.deepEqual([job(n).status, job(n).closed, Boolean(job(n).sheet)], ['apply_ready', undefined, true]);
});

test('a helper that reads "closed" on the application page closes the job, with no lookup of another page', async () => {
  const profile = reset([saved(1, { firstSeen: new Date().toISOString(), kept: true })]);
  await prep.prepareInCode({ fetch: null, profile });
  store.updateState((s) => handOut(s, key(1)));
  const r = J('stop', key(1), '--kind', 'closed', '--step', job(1).inFlight.step);
  assert.equal(r.json.closed, true, r.stdout);
  assert.deepEqual([job(1).status, job(1).sheet, job(1).lookup], ['closed', null, undefined]);
  assert.deepEqual(J('report').json.closed.map((x) => [x.thePerson, x.why]), [['picked', 'its application page says it is closed']]);
});

test('a job on no known board closes too, when a helper reads "closed" on its page', () => {
  const url = 'https://careers.example.test/jobs/1';
  reset([mkJob({ key: url, ats: null, board: null, status: 'reviewed', fit: 90, kept: true, firstSeen: ago(30) })]);
  const r = J('stop', url, '--kind', 'closed');
  assert.equal(r.json.closed, true, r.stdout);
  assert.equal(store.loadState().jobs[url].closed.why, 'its application page says it is closed');
  assert.deepEqual(J('report').json.closed.map((x) => [x.thePerson, x.why]), [['picked', 'its application page says it is closed']]);
});
