import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, fakeFetch, mkJob, tmpHome } from './helpers/env.mjs';
tmpHome();
const ing = await import('../../skills/everjobs-start/scripts/lib/ingest.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
const g = await import('../../skills/everjobs-start/scripts/lib/batch.mjs');
const NOW = Date.parse('2026-11-23T10:00:00Z');
const empty = { rules: [], lessons: [] };
const GH = 'https://boards-api.greenhouse.io/v1/boards';
const ghBoard = (name, jobs) => ({ jobs: jobs.map((j) => ({ id: j.id, title: j.title, company_name: name, location: { name: j.loc || 'Berlin, Germany' }, first_published: j.at || '2026-11-15T00:00:00Z', content: '' })) });
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });
const prof = { places: ['Berlin'], search: { role: 'software engineer', place: 'Berlin' } };
const webDoc = (results) => ({ need: 'web_search', query: { role: 'software engineer', place: 'Berlin', remote: false, since: null }, status: 'fulfilled', results });
const run = (obj, f, profile = prof) => ing.ingest({ obj, state: store.loadState(), profile, overlay: empty, fetch: f, now: NOW });

// ---- 1. free web searches ------------------------------------------------

test('web search: a LinkedIn or Indeed result is used from the result only, never fetched, and is kept for review', async () => {
  reset();
  const f = fakeFetch({ [`${GH}/acme/`]: ghBoard('Acme', [{ id: 5, title: 'Software Engineer' }]) });
  const r = await run(webDoc([
    { url: 'https://www.linkedin.com/jobs/view/123', title: 'Software Engineer', company: 'Acme', city: 'Berlin', postedAt: '2026-11-20T00:00:00Z' },
    { url: 'https://de.indeed.com/viewjob?jk=9', title: 'Backend Developer', company: 'Globex', city: 'Berlin', postedAt: '2026-11-20T00:00:00Z' },
  ]), f);
  assert.equal(r.added, 2);
  assert.ok(f.calls.every((u) => !/linkedin|indeed/.test(u)));
  const jobs = Object.values(store.loadState().jobs);
  const acme = jobs.find((j) => j.company === 'Acme');
  assert.equal(acme.employerPosting, null, 'a platform result is kept as it is: no board is probed');
  const globex = jobs.find((j) => j.company === 'Globex');
  assert.equal(globex.employerPosting, null);
  assert.ok(globex.warnings.includes('not confirmed open'));
});

test('web search: an X result is stored as a post for review, never fetched or opened', async () => {
  reset();
  const f = fakeFetch({});
  await run(webDoc([{ url: 'https://x.com/someone/status/1', author: 'someone', snippet: 'We are hiring a software engineer in Berlin' }]), f);
  assert.equal(f.calls.length, 0);
  const s = store.loadState();
  assert.equal(s.posts[0].source, 'x');
  assert.equal(s.posts[0].text, 'We are hiring a software engineer in Berlin');
  await run(webDoc([{ url: 'https://x.com/someone/status/1', snippet: 'again' }]), f);
  assert.equal(store.loadState().posts.length, 1, 'once');
});

// ---- 4 and 5. old postings, and open state --------------------------------

test('a job with no page code checked stays in the report and never enters the apply queue', () => {
  const j = mkJob({ status: 'apply_ready', fit: 90, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, employerPosting: null });
  const page = { url: 'https://jobs.acme.test/1', system: 'employer_site', token: null, jobId: null, source: 'browser' };
  const s = store.emptyState();
  s.jobs[j.key] = j;
  s.approvals[j.key] = { sheetHash: 'h' };
  const r = ap.applyNext({ state: s, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).' }, overlay: empty, mode: 'attended', now: NOW, batchOpen: true });
  assert.deepEqual(r.queue, [{ key: j.key, reason: 'no_apply_link' }]);
  assert.equal(r.handout, null);
  j.employerPosting = page;
  assert.ok(ap.applyNext({ state: s, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).' }, overlay: empty, mode: 'attended', now: NOW, batchOpen: true }).handout);
  const u = mkJob({ employerPosting: null, openConfirmed: false, lookup: { kind: 'no_apply', at: '2026-11-20T00:00:00Z', done: 'none' }, warnings: ['not confirmed open'], applyLinks: ['https://x.test/1'] });
  const s2 = store.emptyState();
  s2.jobs[u.key] = u;
  assert.deepEqual(report.reportFacts(s2, empty, { now: NOW }).applyThemselves.map((x) => x.key), [u.key]);
});

// ---- 12 and 13. the description, the credit, no decline rule ------------------
test('the description fits the listing limit', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'everjobs-start', 'SKILL.md'), 'utf8');
  const desc = /^description: >-\n((?:  .+\n)+)/m.exec(skill)[1].replace(/\n\s*/g, ' ').trim();
  assert.ok(desc.length < 1536, 'under the listing limit');
});
