import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadState } from '../../skills/everjobs-start/scripts/lib/store.mjs';
import { doc, home, J as SCRIPT, within } from './helpers/env.mjs';

// A saved job that its board no longer lists, or whose page says it is closed, gets a `closed` stop. Code applies these facts and nothing else.
const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const api = (token = 'acme') => `https://boards-api.greenhouse.io/v1/boards/${token}/jobs`;
const url = (n, token = 'acme') => `https://boards.greenhouse.io/${token}/jobs/${n}`;
const listing = (token, ...ids) => ({ jobs: ids.map((id) => ({ id, title: `Engineer ${id}`, location: { name: 'Toronto' }, absolute_url: url(id, token), content: 'Go services.', updated_at: ago(1) })) });
const board = (...ids) => [[api(), listing('acme', ...ids)]];

// The network of the next commands: a list of [start of a link, body, status or 'timeout'].
let routes = [];
const network = (next) => { routes = next; };
const asked = (h) => path.join(h.root, 'asked.txt');
const calls = (h) => (fs.existsSync(asked(h)) ? fs.readFileSync(asked(h), 'utf8').trim().split('\n') : []);
// `J` as the agent runs it, in its own process, on that network.
function J(h, ...args) {
  const stub = `import fs from 'node:fs'; const routes = ${JSON.stringify(routes)}; globalThis.fetch = (u) => { fs.appendFileSync(${JSON.stringify(asked(h))}, String(u) + '\\n'); const b = (routes.find(([s]) => String(u).startsWith(s)) || [u, 404])[1]; if (b === 'timeout') throw new DOMException('timed out', 'TimeoutError'); if (typeof b === 'number') return new Response('', { status: b }); return new Response(typeof b === 'string' ? b : JSON.stringify(b), { status: 200 }); };`;
  const r = spawnSync(process.execPath, [`--import=data:text/javascript,${encodeURIComponent(stub)}`, SCRIPT, ...args], { env: h.env, cwd: h.own.CLAUDE_PROJECT_DIR, encoding: 'utf8' });
  try { return JSON.parse(r.stdout); } catch { return assert.fail(`J ${args.join(' ')}: ${r.stdout}${r.stderr}`); }
}
const state = (h) => within(h.own, loadState);
const job = (h, key) => state(h).jobs[key];
const closed = (h, key) => (job(h, key).stop?.kind === 'closed' ? job(h, key).stop.words : null);
// A job of an earlier day, on a board. It is added after the form steps, so that no command of the setup reads a board.
const saved = (h, key, n, { token = 'acme', ...more } = {}) => h.add(key, { company: `Co${n}`, title: `Engineer ${n}`, url: url(n, token), board: `greenhouse:${token}`, sourceId: String(n), ats: 'greenhouse', ...more });
const older = (h, ...keys) => h.change((s) => { for (const k of keys) s.jobs[k].firstSeen = ago(200); });
const nextDay = (h) => h.change((s) => { for (const j of Object.values(s.jobs)) if (j.boardSays) j.boardSays.at = ago(2); });
const keys = (r) => r.jobs.map((line) => line.split(' | ').at(-1));
const listed = (h) => keys(J(h, 'list')).sort();

test('J list reads the boards of saved jobs and closes the one its board no longer lists, once a day', () => {
  const h = home();
  saved(h, 'a', 1);
  saved(h, 'b', 2);
  older(h, 'a', 'b');
  network(board(2));
  const r = J(h, 'list');
  assert.equal(calls(h).length, 1, 'one free read for both jobs');
  assert.deepEqual(keys(r), ['b']);
  assert.deepEqual(r.closed.map((j) => [j.key, j.why]), [['a', 'its board no longer lists it']]);
  assert.deepEqual([job(h, 'b').boardSays.says, job(h, 'b').stop], ['listed', undefined]);
  J(h, 'list');
  assert.equal(calls(h).length, 1);
});

const unreadable = {
  'an HTTP error': 500,
  'a timeout': 'timeout',
  'an empty body': '',
  'a board with no job at all': { jobs: [] },
  'a body that is JSON null': 'null',
  'a job list that is not a list': { jobs: {} },
  'a job that is null': { jobs: [null] },
  'entries with no id': { jobs: [{ title: 'moved' }] },
};
for (const [name, body] of Object.entries(unreadable)) {
  test(`${name} is "could not be read", never "not listed"`, () => {
    const h = home();
    saved(h, 'a', 1);
    older(h, 'a');
    network([[api(), body]]);
    assert.deepEqual(listed(h), ['a']);
    assert.deepEqual([job(h, 'a').boardSays.says, job(h, 'a').boardSays.listed], ['unread', undefined]);
  });
}

test('one link still listed keeps a job, a job on two boards is not judged by one, and a job on no board is not read', () => {
  const h = home();
  saved(h, 'two', 1, { alsoAt: [url(7)] });
  saved(h, 'both', 2, { alsoAt: [url(2, 'beta')] });
  h.add('none', { url: 'https://careers.example.test/jobs/1', desc: 'x' });
  older(h, 'two', 'both', 'none');
  network([...board(7), [api('beta'), 500]]);
  assert.deepEqual(listed(h), ['both', 'none', 'two']);
  assert.ok(calls(h).every((c) => c.includes('greenhouse')));
  assert.equal(job(h, 'none').boardSays, undefined);
});

test('J pick closes a gone job before it hands jobs out, says so for a picked one, and J ok --again brings it back', () => {
  const h = home();
  saved(h, 'a', 1);
  saved(h, 'b', 2);
  older(h, 'a', 'b');
  network(board(2));
  const r = J(h, 'pick', h.file({ asked: ['a', 'b'] }));
  assert.deepEqual(r.jobs.map((j) => j.key), ['b']);
  assert.deepEqual(r.closed.map((j) => j.key), ['a']);
  assert.match(r.say, /Engineer 1 at Co1/);
  assert.equal(job(h, 'a').kept, undefined);
  const again = J(h, 'pick', h.file({ go: ['a'], hold: { a: 'closed anyway' } }));
  assert.deepEqual([again.jobs, again.closed.map((j) => j.key), again.held, job(h, 'a').hold], [[], ['a'], 0, undefined], 'a chosen closed job is named and not held');
  assert.equal(J(h, 'form', 'a', h.file({ orders: 'no', fields: [] }), '--url', url(1)).why, 'stopped');
  J(h, 'ok', 'a', '--again', '--words', 'try it anyway');
  nextDay(h);
  assert.deepEqual(listed(h), ['a', 'b'], 'their word wins over the same fact');
});

test('a closed job that the person picked is still read, so it comes back when its board lists it; one they never chose is not', () => {
  const h = home();
  saved(h, 'a', 1);
  saved(h, 'b', 2, { token: 'beta' });
  older(h, 'a', 'b');
  h.change((s) => { s.jobs.a.kept = true; });
  network([...board(9), [api('beta'), listing('beta', 9)]]);
  const r = J(h, 'status');
  assert.deepEqual(r.stopped.map((j) => [j.key, j.kind, j.asked]), [['a', 'closed', 'picked']], 'only the picked one is named');
  nextDay(h);
  network([...board(1), [api('beta'), listing('beta', 2)]]);
  assert.deepEqual(listed(h), ['a']);
  assert.ok(closed(h, 'b'));
});

test('a closed job comes back only when its board lists it again, and a new "not listed" after that closes it', () => {
  const h = home();
  saved(h, 'a', 1);
  older(h, 'a');
  h.change((s) => { s.jobs.a.kept = true; });
  network(board(2));
  J(h, 'status');
  nextDay(h);
  network([[api(), 500]]);
  J(h, 'status');
  assert.ok(closed(h, 'a'), 'a failed read brings nothing back');
  nextDay(h);
  network(board(1));
  J(h, 'status');
  assert.equal(closed(h, 'a'), null);
  nextDay(h);
  network(board(2));
  J(h, 'status');
  assert.ok(closed(h, 'a'));
});

test('a pasted link that finds a closed job on its board again brings it back', () => {
  const h = home();
  saved(h, url(1), 1);
  older(h, url(1));
  network(board(2));
  J(h, 'list');
  assert.ok(closed(h, url(1)));
  network(board(1, 2));
  const posting = { title: 'Engineer 1', employer: 'Co1', city: 'Toronto', region: '', country: '', employmentType: '', remote: false, postedAt: null, description: 'd', salary: null, applyLinks: [{ url: url(1), publisher: 'Greenhouse' }], sourceUrl: url(1) };
  J(h, 'find', 'web', h.file({ postings: [posting] }), '--slice', 'their link');
  assert.equal(closed(h, url(1)), null);
});

test('a sweep records what a board says and closes nothing; the next list does', () => {
  const h = home();
  h.must('read', '--person', h.file({ role: 'Engineer', roleWords: [], remote: null, freelance: 'off', places: [], facts: {} }));
  saved(h, 'a', 1);
  older(h, 'a');
  h.change((s) => { s.search = { boards: [{ name: 'Acme', ats: 'greenhouse', token: 'acme', region: 'us', from: 'model', lastRead: null }], history: [] }; });
  network(board(2));
  J(h, 'find', 'boards', '--words', h.file({ title: ['Engineer'] }));
  assert.deepEqual([job(h, 'a').boardSays.says, job(h, 'a').stop], ['not_listed', undefined]);
  J(h, 'list');
  assert.ok(closed(h, 'a'));
});

test('a job that waited for their yes loses it, no yes is taken for it, and J status names it', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  const ref = h.ready('a', { url: url(1), board: 'greenhouse:acme', sourceId: '1', ats: 'greenhouse' });
  h.ok(ref);
  older(h, 'a');
  network(board(2));
  const r = J(h, 'status');
  assert.deepEqual(r.stopped.map((j) => [j.key, j.asked]), [['a', 'said yes to']]);
  assert.deepEqual(r.ready, []);
  assert.equal(job(h, 'a').ok, undefined);
  assert.equal(h.j('ok', ref, '--words', 'send it').jobs[0].why, 'closed');
  nextDay(h);
  network(board(1));
  J(h, 'status');
  assert.equal(closed(h, 'a'), null);
  assert.equal(job(h, 'a').ok, undefined, 'the yes does not come back');
});

test('a form that is being filled, is filled or may be out is never touched', () => {
  const h = home();
  for (const [k, n] of [['out', 1], ['filled', 2], ['maybe', 3], ['tab', 4]]) saved(h, k, n);
  older(h, 'out', 'filled', 'maybe', 'tab');
  h.change((s) => {
    s.jobs.out.step = { id: 's1', at: ago(0) };
    s.jobs.filled.filled = { step: 's2', at: ago(0), tell: [] };
    s.jobs.maybe.end = { step: 's3', at: ago(0), outcome: 'unknown' };
    s.jobs.tab.stop = { kind: 'bot_check', words: 'w', at: ago(0), tab: 't1' };
  });
  network(board(9));
  J(h, 'list');
  assert.deepEqual(calls(h), []);
  assert.deepEqual(['out', 'filled', 'maybe', 'tab'].map((k) => closed(h, k)), [null, null, null, null]);
});

test('a helper that reads "closed" on the page closes the job, on a first read and on a fill', () => {
  const h = home();
  network([]);
  h.add('first');
  h.next('first');
  h.must('form', 'first', '--stop', 'closed', '--words', 'This job is closed');
  h.ready('fill');
  h.next('fill');
  const step = h.begin('fill');
  h.must('result', step.step, 'stopped', '--kind', 'closed', '--words', 'No longer accepting applications');
  assert.deepEqual(J(h, 'list').jobs, []);
  assert.deepEqual(J(h, 'status').stopped.map((j) => [j.key, j.kind, j.asked]).sort(), [['fill', 'closed', 'picked'], ['first', 'closed', 'picked']]);
  J(h, 'ok', 'fill', '--again', '--words', 'try it anyway');
  assert.equal(job(h, 'fill').form, undefined, 'the page is read again');
});
