import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeFetch, tmpHome } from './helpers/env.mjs';

// A job made from a post carries the post's own text.
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ing = await import(`${S}ingest.mjs`);
const info = await import(`${S}postinfo.mjs`);
const NOW = Date.parse('2026-12-01T10:00:00Z');
const empty = { rules: [], lessons: [] };
const profile = { places: ['Toronto'], includeOld: true, hn: false, yc: false, search: { role: 'backend engineer', place: 'Toronto' } };
const reset = () => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
};
const file = (url, postings, outcomes) => ({ need: 'hn_hiring_posts', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, batch: outcomes.map((o) => o.url), outcomes, postings });
const posting = (url, over = {}) => ({ title: 'Backend Engineer', employer: 'Acme', city: 'Toronto', region: '', country: 'CA', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: [{ url, publisher: 'X' }], description: 'A short line from the model.', sourceUrl: url, ...over });
const run = (obj) => ing.ingest({ obj, state: store.loadState(), profile, overlay: empty, fetch: fakeFetch({}), now: NOW });

test('a job that the post review makes from a post carries the post\'s own whole text, with no model copy', async () => {
  reset();
  const long = `We are hiring a senior backend engineer. ${'Go services and Kubernetes. '.repeat(120)}Pay 180k to 220k, Toronto or remote Canada.`;
  const url = 'https://x.com/acme/status/1';
  const out = await run({ need: 'web_search', status: 'fulfilled', query: { role: 'b', place: '', remote: false, since: null }, results: [{ url, title: '', snippet: long, author: 'acme' }] });
  assert.equal(out.posts, 1);
  const post = store.loadState().posts[0];
  assert.equal(post.text.length, 1000, 'text, the first 1,000 characters, is only the key of the duplicate check');
  assert.equal(post.body, long, 'body is the whole post');
  assert.equal(info.postFacts(post).text, long, 'and the post review reads all of it');
  await run(file(url, [posting(url)], [{ url, outcome: 'job', fit: 60, why: 'a fit' }]));
  const job = Object.values(store.loadState().jobs).find((j) => j.company === 'Acme');
  assert.equal(job.desc, long.replace(/\s+/g, ' ').trim(), 'the whole post: the review reads all of it');
  assert.doesNotMatch(job.desc, /A short line from the model/);
});
