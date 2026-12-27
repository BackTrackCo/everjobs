import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, fixture, tmpHome } from './helpers/env.mjs';
tmpHome();
const hn = await import('../../skills/everjobs-start/scripts/lib/hn.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const net = await import('../../skills/everjobs-start/scripts/lib/net.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const FB = 'https://hacker-news.firebaseio.com/v0';
const AL = 'https://hn.algolia.com/api/v1';
const jobItems = fixture('hn-job-items.json');
const profile = { search: { role: 'software engineer', place: 'Berlin' } };
const hnFetch = ({ threadTitle } = {}) => {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const respond = (v) => ({ ok: true, status: 200, json: async () => v });
    if (url.startsWith(`${AL}/search_by_date?`)) return respond(threadTitle ? { hits: [{ objectID: '9002', title: threadTitle, created_at_i: 1 }] } : fixture('algolia-thread.json'));
    if (url.startsWith(`${AL}/search?`)) {
      const q = new URL(url).searchParams;
      const nf = q.get('numericFilters');
      const all = [...fixture('algolia-comments-software.json').hits, ...fixture('algolia-comments-engineer.json').hits];
      const min = nf ? Number(/created_at_i>(\d+)/.exec(nf)[1]) : 0;
      // Algolia matches a comment that holds every word of the query; the fake does the same.
      const words = String(q.get('query') || '').toLowerCase().split(/\s+/).filter(Boolean);
      return respond({ hits: all.filter((h) => h.created_at_i > min && words.every((w) => h.comment_text.toLowerCase().includes(w))) });
    }
    if (url === `${FB}/jobstories.json`) return respond(fixture('hn-jobstories.json'));
    const m = /\/item\/(\d+)\.json$/.exec(url);
    if (m && jobItems[m[1]]) return respond(jobItems[m[1]]);
    return { ok: false, status: 404, json: async () => null };
  };
  f.calls = calls;
  return f;
};
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });

test('the thread is searched by the caller\'s words: one request for each word, only matching top-level comments, deduped', async () => {
  const f = hnFetch();
  const r = await hn.readThread({ fetch: f, words: ['software', 'platform'] });
  assert.deepEqual(r.kept.map((p) => p.url).sort(), ['hn:9101', 'hn:9105', 'hn:9107', 'hn:9108'], 'replies are skipped, 9105 is deduped, role and place are left for review');
  assert.equal(r.kept[0].text.includes('<p>'), false);
  const searches = f.calls.filter((u) => u.startsWith(`${AL}/search?`));
  assert.equal(searches.length, 2, 'one request for each word');
  assert.deepEqual(searches.map((u) => new URL(u).searchParams.get('query')), ['software', 'platform']);
  for (const u of searches) {
    assert.match(u, /tags=comment,story_9002/);
    assert.doesNotMatch(u, /numericFilters/, 'the thread is read from its start');
  }
  assert.equal(f.calls.some((u) => /\/item\//.test(u)), false, 'no per-comment request');
});

test('a comment keeps the whole links that HN shows cut, so its board links reach the board step', async () => {
  const { boardLinksOf } = await import('../../skills/everjobs-start/scripts/lib/postinfo.mjs');
  const f = fakeFetch({ [`${AL}/search_by_date?`]: { hits: [{ objectID: '50716606', title: 'Ask HN: Who is hiring? (December 2026)', created_at_i: 1796140000 }] }, [`${AL}/search?`]: fixture('algolia-comment-duckduckgo.json') });
  const [post] = (await hn.readThread({ fetch: f, words: ['backend'] })).kept;
  assert.equal(post.url, 'hn:50720036');
  const links = boardLinksOf(post);
  assert.equal(links.length, 7, 'the seven DuckDuckGo jobs on Ashby');
  assert.ok(links.includes('https://jobs.ashbyhq.com/duck-duck-go/53022b02-da3d-4fda-8273-c897d27ed50d?utm_source=1DKZJgG9d9'));
  assert.ok(post.links.includes('https://duckduckgo.com/hiring'));
});

test('a cut-off job-story read keeps its seen ids and the next run continues; the thread is read from its start each time', async () => {
  reset();
  let t = 0;
  const sleep = async (ms) => { t += ms; };
  const words = ['software engineer'];
  const r1 = await hn.runHn({ fetch: hnFetch(), profile, state: store.loadState(), budgetMs: 1000, sleep, clock: () => t, now: Date.parse('2026-11-23T10:00:00Z'), words });
  assert.equal(r1.done, false);
  assert.equal(r1.remaining, 1);
  let s = store.loadState();
  assert.deepEqual(s.hn.seen, [9201, 9202], 'saved although the read did not finish');
  assert.equal(s.hn.lastAt, null, 'not complete');
  assert.equal(s.hn.thread, undefined, 'no thread cursor is kept');
  assert.equal(s.hn.words, undefined, 'no word memory is kept');
  const f2 = hnFetch();
  t = 0;
  const r2 = await hn.runHn({ fetch: f2, profile, state: s, budgetMs: 90000, sleep, clock: () => t, now: Date.parse('2026-11-23T10:02:00Z'), words });
  assert.equal(r2.done, true);
  assert.ok(f2.calls.every((u) => !/\/item\/920[12]\.json/.test(u)));
  assert.ok(f2.calls.filter((u) => u.includes('/search?')).every((u) => !/numericFilters/.test(decodeURIComponent(u))), 'the thread is read from its start');
  s = store.loadState();
  assert.equal(s.hn.remaining, 0);
  assert.ok(s.hn.lastAt);
});

test('only the allowed HN hosts are ever called', async () => {
  const f = hnFetch();
  await hn.runHn({ fetch: f, profile, state: store.emptyState(), sleep: async () => {}, words: ['software'] });
  assert.ok(f.calls.length > 4);
  for (const u of f.calls) assert.ok(['hn.algolia.com', 'hacker-news.firebaseio.com'].includes(new URL(u).hostname), u);
  for (const bad of ['https://news.ycombinator.com/item?id=1', 'https://www.workatastartup.com/jobs', 'https://hn.algolia.com.evil.test/x']) await assert.rejects(net.guardedFetch(bad, {}, async () => ({})), /host not allowed|never-automated host refused/);
});

test('kept posts are stored once, as one post_review batch', async () => {
  reset();
  const r = await hn.runHn({ fetch: hnFetch(), profile, state: store.loadState(), sleep: async () => {}, now: Date.parse('2026-11-23T10:00:00Z'), words: ['software engineer'] });
  assert.equal(r.kept, 5, '3 comments that match the words and 2 job stories');
  const again = await hn.runHn({ fetch: hnFetch(), profile, state: store.loadState(), sleep: async () => {}, now: Date.parse('2026-11-23T10:00:00Z'), words: ['software engineer'] });
  assert.equal(store.loadState().posts.length, 5, 'posts are stored once');
  const items = work.buildWorkList(store.loadState(), { rules: [], lessons: [] }, Date.parse('2026-11-23T11:00:00Z'), {}).items.filter((i) => i.reason === 'post_review');
  assert.equal(items.length, 1);
  assert.equal(items[0].posts.length, 5);
  assert.ok(again.done);
});
