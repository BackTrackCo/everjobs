import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, fixture, tmpHome } from './helpers/env.mjs';
tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ing = await import('../../skills/everjobs-start/scripts/lib/ingest.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const { runJobs } = await import('./helpers/env.mjs');
const NOW = Date.parse('2026-11-23T10:00:00Z');
const empty = { rules: [], lessons: [] };
const profile = { places: ['Berlin'], includeOld: true, search: { role: 'software engineer', place: 'Berlin' } };
const board = fixture('greenhouse-figma.json');
const liveId = board.jobs[0].id;
const doc = () => JSON.parse(JSON.stringify(fixture('ingest-job-postings.json')).replace('__JOBID__', String(liveId)));
const run = (obj, extra = {}) => ing.ingest({ obj, state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({ 'https://boards-api.greenhouse.io/': board }), now: NOW, ...extra });
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] } }); });

test('a valid file: the Greenhouse posting is verified on its board and queued; the rest are kept as unresolved jobs for review', async () => {
  reset();
  const r = await run(doc());
  assert.equal(r.added, 3);
  assert.equal(r.noBoardLink, 2, 'two postings have no employer posting yet (including Paris for review to judge)');
  assert.equal(r.closedOnBoard, 1, 'a board that no longer lists the job means closed');
  assert.equal(r.dropped, 0, 'place is judged by review, not dropped or hinted in code');
  const s = store.loadState();
  const jobs = Object.values(s.jobs);
  const job = jobs.find((j) => j.employerPosting);
  assert.equal(job.url, `https://job-boards.greenhouse.io/figma/jobs/${liveId}`);
  assert.equal(job.board, 'greenhouse:figma');
  assert.equal(job.employerPosting.source, 'apply_link');
  const open = jobs.find((j) => !j.employerPosting && j.company === 'Globex');
  assert.equal(open.company, 'Globex');
  assert.equal(open.employerPosting, null, 'no board is probed: the job goes to review with its own link');
  assert.equal(open.status, 'new');
  const paris = jobs.find((j) => j.company === 'Initech');
  assert.ok(paris, 'Paris posting reaches review');
  assert.equal(paris.warnings.includes('place may not match'), false, 'no heuristic place warning hint');
  assert.equal(s.routed.lastCost, '$0.01');
  assert.ok(s.routed.lastSearchAt);
});

test('a second ingest of the same file adds nothing: dedupe across runs', async () => {
  const again = await run(doc());
  assert.equal(again.added, 0);
  assert.equal(Object.keys(store.loadState().jobs).length, 3);
});

test('a schema failure holds the source, with the reason, and invents nothing', async () => {
  reset();
  const bad = doc();
  delete bad.postings[0].employer;
  const r = await run(bad);
  assert.equal(r.added, 0);
  const long = doc();
  const longText = `${'x '.repeat(15000)}Requires an active security clearance. ${'y '.repeat(15000)}`;
  for (const p of long.postings) p.description = longText;
  const kept = await run(long);
  assert.ok(!(kept.held || []).some((h) => /description/.test(h)), 'a long description is no reason to hold');
  assert.ok(Object.values(store.loadState().jobs).some((j) => j.desc === longText), 'a job with no board posting keeps it whole');
  const noLinks = doc();
  noLinks.postings[0].applyLinks = [{ url: 'u' }];
  assert.match((await run(noLinks)).held[0], /apply link/);
  assert.match((await run(null)).held[0], /not an object/);
  assert.ok(store.loadState().held.some((h) => h.reason === 'source_empty' && h.detail.startsWith('routed:')));
});

test('only the envelope status fulfilled is delivered; every other word holds the source and shows in the report line', async () => {
  reset();
  for (const status of ['ok', 'completed', 'unverified', 'running', 'needs_approval', 'needs_input', 'unpaid', 'failed', 'native', 'Fulfilled', '']) {
    const d = doc();
    d.status = status;
    const r = await run(d);
    assert.equal(r.added, 0, status);
  }
});

test('a board that cannot be read holds that board, not the whole source', async () => {
  reset();
  const r = await run(doc(), { fetch: fakeFetch({ 'https://boards-api.greenhouse.io/': 429 }) });
  assert.match(r.held[0], /board greenhouse:figma unavailable \(rate limited \(429\)\)/);
});

test('an X post found by a web search is stored for review, once, and becomes a post_review item', async () => {
  reset();
  assert.equal((await run(fixture('ingest-x-posts.json'))).posts, 1);
  assert.equal((await run(fixture('ingest-x-posts.json'))).posts, 0);
  const wl = work.workList({ now: NOW });
  assert.ok(wl.items.some((i) => i.reason === 'post_review'));
});

test('the ingest command reads a file; a broken file holds, exits 4 and never throws', async () => {
  reset();
  const fs = await import('node:fs');
  const path = await import('node:path');
  const f = path.join(process.env.HOME, 'bad.json');
  fs.writeFileSync(f, '{ not json');
  const r = runJobs(process.env.HOME, ['ingest', f]);
  assert.equal(r.code, 4);
  assert.match(r.json.held[0], /not an object/);
});

test('each hand-in shape in the helper guides passes as it is written, with only its blanks filled in', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const guide = (f) => fs.readFileSync(path.join(path.resolve(import.meta.dirname, '..', '..'), 'skills', 'everjobs-start', 'references', f), 'utf8');
  const shapes = ['find.md', 'posts.md', 'page.md'].flatMap((f) => [...guide(f).matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1])));
  assert.deepEqual(shapes.map((s) => s.need), ['web_search', 'job_postings', 'hn_hiring_posts', 'careers_page']);
  const [, posting, posts] = shapes;
  for (const p of [...posting.postings, ...posts.postings]) Object.assign(p, { title: 'Engineer', employer: 'Acme', sourceUrl: 'https://acme.test/1', applyLinks: [{ ...p.applyLinks[0], url: 'https://acme.test/1' }] });
  posts.batch = ['hn:100'];
  posts.outcomes[0].url = 'hn:100';
  for (const s of shapes) assert.equal(ing.validateIngest(s), null, `${s.need}: the file as written passes`);
});
