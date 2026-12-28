import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const dedupe = await import(`${S}dedupe.mjs`);
const ing = await import(`${S}ingest.mjs`);
const net = await import(`${S}net.mjs`);
const plat = await import(`${S}platforms.mjs`);
const open = await import(`${S}open.mjs`);
const resume = await import(`${S}resume.mjs`);
const NOW = Date.parse('2026-11-24T20:00:00Z');
const empty = { rules: [], lessons: [] };
const profile = { places: ['Berlin'], includeOld: true, search: { role: 'software engineer', place: 'Berlin' } };
const ingest = (obj, extra = {}) => ing.ingest({ obj, state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({}), now: NOW, ...extra });

// ---- 20 -----------------------------------------------------------------------------------------------------------
test('20: different jobs that share a link are separate records', () => {
  const state = store.emptyState();
  const at = new Date(NOW).toISOString();
  const a = { url: 'hn:123', title: 'Backend Engineer', company: 'Acme', place: '|' };
  const b = { url: 'hn:123', title: 'Designer', company: 'Acme', place: '|' };
  dedupe.mergeJobs(state, [a, b], at);
  assert.equal(Object.keys(state.jobs).length, 2);
  state.jobs['hn:123'].status = 'reviewed';
  state.jobs['hn:123'].fit = 80;
  dedupe.mergeJobs(state, [{ url: 'https://acme.test/apply', title: 'Role One', company: 'Acme', place: 'x' }, { url: 'https://acme.test/apply', title: 'Role Two', company: 'Acme', place: 'x' }], at);
  assert.equal(Object.keys(state.jobs).length, 4);
  assert.equal(state.jobs['hn:123'].title, 'Backend Engineer', 'a reviewed record keeps its own title');
  assert.notEqual(dedupe.normalizeUrl('https://acme.test/?gh_jid=111'), dedupe.normalizeUrl('https://acme.test/?gh_jid=222'));
});

// ---- 22 -----------------------------------------------------------------------------------------------------------
test('22: a different opening on the same board, and a repost after a close, are separate jobs', () => {
  const state = store.emptyState();
  const at = new Date(NOW).toISOString();
  const mk = (id) => ({ url: `https://boards.greenhouse.io/acme/jobs/${id}`, title: 'Software Engineer', company: 'Acme', city: 'Berlin', place: 'Berlin|', ats: 'greenhouse', board: 'greenhouse:acme', sourceId: String(id) });
  dedupe.mergeJobs(state, [mk(1), mk(2)], at);
  assert.equal(Object.keys(state.jobs).length, 2, 'two openings, one title');
  delete state.jobs[mk(2).url];
  state.jobs[mk(1).url].status = 'closed';
  const added = dedupe.mergeJobs(state, [{ ...mk(3), board: null, ats: null, sourceId: undefined, url: 'https://www.example-jobs.test/repost' }], at);
  assert.equal(added.length, 1, 'a repost after a close is new');
});

// ---- 30, 46 -------------------------------------------------------------------------------------------------------
test('30: a trailing-dot host does not get past the never-automated list or the fixed host list', async () => {
  assert.equal(plat.isNeverAutomated('https://www.linkedin.com./in/x'), true);
  assert.equal(plat.jobSiteOf('https://www.linkedin.com./jobs/view/1'), 'LinkedIn');
  assert.equal(resume.isLinkedIn('https://www.linkedin.com./in/x'), true);
  assert.throws(() => net.assertAllowed('https://www.linkedin.com./in/x'), /never-automated host refused/);
  assert.throws(() => net.assertAllowed('https://api.lever.co./v0/postings/x'), /host not allowed/);
  assert.throws(() => net.assertAllowed('https://boards-api.greenhouse.io./v1/boards/x/jobs'), /host not allowed/);
  await assert.rejects(net.guardedFetch('https://www.linkedin.com./in/x', {}, async () => ({})), /never-automated/);
});

test('46: J open refuses localhost with a dot, a name that carries a private address, and passes the parsed link', () => {
  for (const bad of ['https://localhost./', 'https://foo.localhost./', 'https://127.0.0.1.nip.io/', 'https://10-0-0-5.sslip.io/']) assert.ok(open.checkOpenUrl(bad), bad);
  assert.equal(open.checkOpenUrl('https://www.example.com/jobs/1'), null);
  const calls = [];
  open.openPage('https://Example.com:443/a b?x=1', { spawn: (bin, args) => { calls.push(args); return { status: 0 }; }, platform: 'darwin', env: {} });
  assert.equal(calls[0].at(-1), new URL('https://Example.com:443/a b?x=1').href);
});

// ---- 50 -----------------------------------------------------------------------------------------------------------
test('50: a fetch has a time limit, and a resume page or file passes only up to its size', async () => {
  let seen;
  await net.guardedFetch('https://boards-api.greenhouse.io/v1/boards/x/jobs', {}, async (u, o) => { seen = o; return {}; });
  assert.ok(seen.signal, 'a time limit');
  assert.equal(seen.redirect, 'manual', '54: no redirect is followed on the fixed hosts');
  const big = { arrayBuffer: async () => new ArrayBuffer(3 * 1024 * 1024) };
  assert.equal(await resume.readCapped(big, 1024), null);
  const stream = { body: { getReader: () => { let n = 0; return { read: async () => (n++ < 5 ? { done: false, value: new Uint8Array(1024) } : { done: true }), cancel: async () => { stream.cancelled = true; } }; } } };
  assert.equal(await resume.readCapped(stream, 2048), null);
  assert.equal(stream.cancelled, true, 'the stream is stopped once it passes the limit');
  assert.equal((await resume.readCapped({ arrayBuffer: async () => new Uint8Array([104, 105]).buffer }, 1024)).toString(), 'hi');
});
