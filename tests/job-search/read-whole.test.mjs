import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, reader, tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ing = await import(`${S}ingest.mjs`);
const hn = await import(`${S}hn.mjs`);
const work = await import(`${S}work.mjs`);
const { read } = await reader();
const NOW = Date.parse('2026-12-02T10:00:00Z');
const empty = { rules: [], lessons: [] };
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });
const filler = (n, seed = 'Go services and Kubernetes. ') => seed.repeat(Math.ceil(n / seed.length)).slice(0, n);
const items = () => work.buildWorkList(store.loadState(), empty, NOW, {}).items.filter((i) => i.reason === 'post_review');

test('a 20,000-character HN comment, X post and web result keep every character in body, and text stays the first 1,000', async () => {
  const long = `Acme hires a product manager. ${filler(20000)}END`;
  // an HN comment, through the thread read
  const AL = 'https://hn.algolia.com/api/v1';
  const f = async (url) => {
    const ok = (v) => ({ ok: true, status: 200, json: async () => v });
    if (url.startsWith(`${AL}/search_by_date?`)) return ok({ hits: [{ objectID: '9002', title: 'Ask HN: Who is hiring? (December 2026)', created_at_i: 1 }] });
    if (url.startsWith(`${AL}/search?`)) return ok({ hits: [{ objectID: '77', parent_id: 9002, author: 'poster', created_at_i: 5, comment_text: `<p>${long}</p>` }] });
    return { ok: false, status: 404, json: async () => null };
  };
  const r = await hn.readThread({ fetch: f, words: ['product manager'] });
  assert.equal(r.kept.length, 1);
  assert.equal(r.kept[0].body.length, long.length, 'the comment keeps every character');
  assert.equal(r.kept[0].text, long.slice(0, 1000));
  // an X post, through the reader
  const x = read('event_posts_x', { page: { items: [{ permalink: 'https://x.com/a/status/1', body: long, screenName: 'a', timestamp: 1795567571 }] } }).posts[0];
  assert.equal(x.text.length, long.length);
  // a web result: the reader keeps the snippet, and the queue keeps the whole of it as body
  const web = read('web_search', { results: [{ url: 'https://example.test/careers/pm', title: 'Careers', text: long }] }).results[0];
  assert.equal(web.snippet.length, long.length);
  reset();
  const out = await ing.ingest({ obj: { need: 'web_search', status: 'fulfilled', query: { role: 'pm', place: '', remote: false, since: null }, results: [{ url: 'https://x.com/acme/status/9', title: '', snippet: long, author: 'acme' }] }, state: store.loadState(), profile: {}, overlay: empty, fetch: fakeFetch({}), now: NOW });
  assert.equal(out.posts, 1);
  const post = store.loadState().posts[0];
  assert.equal(post.body.length, long.length);
  assert.equal(post.text.length, 1000);
});

test('100 short posts make one batch; three posts of 150,000 characters make three; a 250,000-character post goes alone; no post is cut', () => {
  const mk = (n, chars) => ({ url: `hn:${n}`, author: 'a', source: 'hn', status: 'new', text: filler(Math.min(chars, 1000)), ...(chars > 1000 ? { body: filler(chars) } : {}) });
  reset();
  store.updateState((s) => { s.posts = Array.from({ length: 100 }, (_, i) => mk(i, 800)); });
  assert.deepEqual(items().map((i) => i.posts.length), [100]);
  store.updateState((s) => { s.posts = Array.from({ length: 101 }, (_, i) => mk(i, 800)); });
  assert.deepEqual(items().map((i) => i.posts.length), [100, 1], 'the count still closes a batch at 100');
  store.updateState((s) => { s.posts = [0, 1, 2].map((i) => mk(i, 150000)); });
  assert.deepEqual(items().map((i) => i.posts.length), [1, 1, 1]);
  store.updateState((s) => { s.posts = [mk(1, 800), mk(2, 250000), mk(3, 800), mk(4, 800)]; });
  const got = items();
  assert.deepEqual(got.map((i) => i.posts.length), [1, 1, 2], 'the long post is alone, the short ones share');
  assert.equal(got[1].posts[0].text.length, 250000, 'the whole post is in the batch');
  assert.equal(new Set(got.flatMap((i) => i.posts.map((p) => p.url))).size, 4, 'no post is left out');
  assert.equal(got[1].key, 'posts:hn:2');
});
