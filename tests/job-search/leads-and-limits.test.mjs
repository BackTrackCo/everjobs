import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ing = await import('../../skills/everjobs-start/scripts/lib/ingest.mjs');
const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
const NOW = Date.parse('2026-11-23T10:00:00Z');
const empty = { rules: [], lessons: [] };
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });
const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', places: ['Berlin'], unattended: { minScore: 70 } };

// ---- ruling 16: outcomes and leads ----------------------------------------------------
const posts = () => [
  { url: 'https://x.com/ada_dev/status/111', author: 'ada_dev', postedAt: null, text: 'We are hiring a platform engineer in Berlin. DM me!', status: 'new', source: 'x' },
  { url: 'https://x.com/bo/status/222', author: 'bo', postedAt: null, text: 'Hiring: backend engineer, Berlin. Apply at https://boards.greenhouse.io/acme/jobs/77', status: 'new', source: 'x' },
  { url: 'hn:333', author: 'cy', postedAt: null, text: 'Initech (Berlin) | Software Engineer | email jobs@initech.test to apply', status: 'new', source: 'hn' },
  { url: 'hn:444', author: 'di', postedAt: null, text: 'Globex is hiring, onsite Berlin', status: 'new', source: 'hn' },
  { url: 'https://x.com/ed/status/555', author: 'ed', postedAt: null, text: 'Great weather today', status: 'new', source: 'x' },
];
const file = (over) => ({ need: 'hn_hiring_posts', query: { role: 'engineer', place: 'Berlin', remote: false, since: null }, status: 'fulfilled', batch: posts().map((p) => p.url), postings: [], outcomes: [], leads: [], ...over });
const run = (obj, f = fakeFetch({})) => ing.ingest({ obj, state: store.loadState(), profile: { places: ['Berlin'], includeOld: true }, overlay: empty, fetch: f, now: NOW });
const seed = () => { reset(); store.updateState((s) => { s.posts = posts(); }); };

test('a post with no outcome stays in the queue, the posts that have one are recorded, and an address that is not in the post is refused', async () => {
  seed();
  const r = await run(file({ outcomes: [{ url: posts()[0].url, outcome: 'no_fit' }] }));
  assert.deepEqual(r.held, []);
  assert.deepEqual(store.loadState().posts.map((p) => p.url), posts().slice(1).map((p) => p.url));
  assert.deepEqual(store.loadState().postOutcomes, { no_fit: 1 });
  seed();
  assert.match((await run(file({ outcomes: [...posts().map((p) => ({ url: p.url, outcome: 'no_fit' })), { url: posts()[0].url, outcome: 'job', fit: 60, why: 'a fit' }] }))).held[0], /two outcomes/);
  assert.match((await run(file({ outcomes: posts().map((p) => ({ url: p.url, outcome: 'maybe' })) }))).held[0], /one of job, lead, not_hiring, no_fit/);
  assert.equal(runJobs(home, ['posts', 'drop', 'x']).code, 2, 'J posts drop is gone');
  for (const url of [posts()[0].url, 'hn:333']) {
    const made = await run(file({ outcomes: posts().map((p) => ({ url: p.url, outcome: p.url === url ? 'lead' : 'no_fit', employer: 'Acme', role: 'Engineer', place: 'Berlin' })), leads: [{ url, email: 'made-up@acme.test' }] }));
    assert.match(made.held[0], /not an address that appears in the post/, url);
  }
});

test('a lead joins a job when employer and role later match exactly one job, and done or not interested is never shown again', async () => {
  seed();
  await run(file({ outcomes: posts().map((p, i) => ({ url: p.url, outcome: i === 0 ? 'lead' : 'no_fit', employer: 'Acme', role: 'Platform Engineer', place: 'Berlin' })), leads: [{ url: posts()[0].url }] }));
  assert.equal(store.loadState().leads[0].joinedJob, null);
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/88', company: 'Acme, Inc.', title: 'Platform Engineer', city: 'Berlin', status: 'reviewed' });
  store.updateState((s) => { s.jobs[j.key] = j; s.leads[0].intro = { channel: 'x', subject: null, text: 'Hi', writtenAt: 'x' }; ing.joinLeads(s); });
  const s = store.loadState();
  assert.equal(s.leads[0].joinedJob, j.key);
  assert.deepEqual(s.contacts[j.key].map((c) => [c.name, c.channel, c.intro.text]), [['ada_dev', 'x', 'Hi']]);
  assert.doesNotMatch(report.renderReport(s, empty, { now: NOW }), /People hiring/, 'a joined lead is a contact on the job');
  // two matching jobs: no join
  seed();
  await run(file({ outcomes: posts().map((p, i) => ({ url: p.url, outcome: i === 0 ? 'lead' : 'no_fit', employer: 'Acme', role: 'Platform Engineer', place: 'Berlin' })), leads: [{ url: posts()[0].url }] }));
  const a = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/1', company: 'Acme', title: 'Platform Engineer', city: 'Berlin' });
  const b = mkJob({ key: 'https://jobs.lever.co/acme/2', company: 'Acme', title: 'Platform Engineer', city: 'Berlin' });
  store.updateState((st) => { st.jobs[a.key] = a; st.jobs[b.key] = b; ing.joinLeads(st); });
  assert.equal(store.loadState().leads[0].joinedJob, null);
  // done and not interested stay as dedupe keys and are never shown again
  for (const state of ['done', 'not_interested']) {
    assert.equal(runJobs(home, ['leads', 'mark', 'https://x.com/ada_dev/status/111', state]).code, 0);
    assert.doesNotMatch(report.renderReport(store.loadState(), empty, { now: NOW }), /People hiring/);
    assert.equal(store.loadState().leads.length, 1, 'kept as a dedupe key');
  }
  assert.equal(runJobs(home, ['leads', 'mark', 'https://x.com/ada_dev/status/111', 'later']).code, 2);
});
