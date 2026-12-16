import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, fakeFetch, fixture, runJobs, tmpHome } from './helpers/env.mjs';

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

test('the thread is the newest "Who is hiring?" story of whoishiring, found through Algolia', async () => {
  const f = hnFetch();
  assert.equal((await hn.latestHiringThread(f)).id, '9002');
  assert.match(f.calls[0], /search_by_date\?tags=story,author_whoishiring&query=%22who%20is%20hiring%22&hitsPerPage=1$/);
  assert.equal(await hn.latestHiringThread(hnFetch({ threadTitle: 'Ask HN: Who wants to be hired?' })), null);
});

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

test('only a comment that matches a word reaches review: the full thread is never read', async () => {
  const f = hnFetch();
  const r = await hn.readThread({ fetch: f, words: ['tokyo'] });
  assert.deepEqual(r.kept.map((p) => p.url), ['hn:9107'], 'the other posts of the thread are not kept');
  assert.deepEqual((await hn.readThread({ fetch: hnFetch(), words: ['nothing-matches-this'] })).kept, []);
  const none = hnFetch();
  assert.deepEqual((await hn.readThread({ fetch: none, words: [] })).kept, [], 'no words, no search');
  assert.equal(none.calls.filter((u) => u.startsWith(`${AL}/search?`)).length, 0);
});

test('words are cleaned: split on commas, de-duplicated, and at most ten', () => {
  assert.deepEqual(hn.cleanWords(['Go, kubernetes', 'go', ' machine   learning ', '', null]), ['Go', 'kubernetes', 'machine learning']);
  assert.equal(hn.cleanWords(Array.from({ length: 30 }, (_, i) => `w${i}`)).length, 10);
});

test('job stories: new ids only, dead items skipped, one request at a time with a gap, saved as it goes', async () => {
  const sleeps = [];
  const saves = [];
  const r = await hn.readJobStories({ fetch: hnFetch(), seen: [], profile, sleep: async (ms) => sleeps.push(ms), save: (c) => saves.push(c.newIds.length) });
  assert.deepEqual(r.newIds, [9201, 9202, 9203]);
  assert.deepEqual(r.kept.map((p) => p.url), ['hn:9201', 'hn:9202'], 'dead items skipped; live job stories pass to review');
  assert.equal(sleeps.length, 2);
  assert.ok(sleeps.every((ms) => ms === 1000));
  assert.deepEqual(saves, [3]);
  const f2 = hnFetch();
  assert.deepEqual((await hn.readJobStories({ fetch: f2, seen: [9201, 9202, 9203], profile, sleep: async () => {} })).newIds, []);
  assert.ok(f2.calls.every((u) => !/\/item\//.test(u)), 'no item is fetched twice');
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

test('the network check: no script fetches news.ycombinator.com or workatastartup.com, and no careers-page fetch exists', () => {
  const dir = path.join(ROOT, 'skills', 'everjobs-start', 'scripts');
  const files = [path.join(dir, 'jobs.mjs'), ...fs.readdirSync(path.join(dir, 'lib'), { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => path.join(dir, 'lib', f))];
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /https?:\/\/[^'"`\s]*(news\.ycombinator\.com|workatastartup\.com)/i, path.basename(f));
  assert.equal(net.fetchPublicPage, undefined);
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

test('an hn_hiring_posts ingest uses the posting shape and the same employer steps', async () => {
  const ing = await import('../../skills/everjobs-start/scripts/lib/ingest.mjs');
  reset();
  const obj = { need: 'hn_hiring_posts', query: { role: 'software engineer', place: 'Berlin', remote: false, since: null }, status: 'fulfilled', fullResultPath: '/x', postings: [{ title: 'Software Engineer', employer: 'Acme', city: 'Berlin', region: '', country: 'DE', remote: false, postedAt: null, employmentType: 'Full-time', salary: null, applyLinks: [{ url: 'https://jobs.lever.co/acme/abc-1/apply', publisher: 'Lever' }], description: 'x', sourceUrl: 'hn:9101' }] };
  const lever = [{ id: 'abc-1', text: 'Software Engineer', categories: { location: 'Berlin', commitment: 'Full-time' }, createdAt: Date.parse('2026-11-15'), workplaceType: 'onsite' }];
  const r = await ing.ingest({ obj, state: store.loadState(), profile: { places: ['Berlin'], includeOld: true }, overlay: { rules: [], lessons: [] }, fetch: fakeFetch({ 'https://api.lever.co/v0/postings/acme': lever }), now: Date.parse('2026-11-23T10:00:00Z') });
  assert.equal(r.added, 1);
  assert.equal(Object.values(store.loadState().jobs)[0].via, 'hn');
});

test('J hn --words needs at least one word, and gives a plain error when it has none', () => {
  const home = tmpHome();
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'software engineer' } })]);
  const none = runJobs(home, ['hn', '--words']);
  assert.equal(none.code, 2);
  assert.match(none.json.error, /hn --words <word\.\.\.>/);
  assert.equal(runJobs(home, ['hn', '--words', ' , ,']).code, 2, 'only separators: no word');
});

test('the post review batch file carries the role of the person and not the note, the same role as the job check file', () => {
  const home = tmpHome();
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'product manager', roleWords: ['product owner'], variants: ['head of product'] } })]);
  const noteFile = path.join(home, 'note.txt');
  fs.writeFileSync(noteFile, 'Product roles only, no people management.');
  assert.equal(runJobs(home, ['prefs', 'set', '--file', noteFile]).code, 0);
  const posts = [1, 2].map((n) => ({ url: `hn:${n}`, author: `u${n}`, text: `Acme hires a product manager, mail jobs${n}@acme.test`, status: 'new', source: 'hn' }));
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.posts = posts; s.jobs.k1 = { key: 'k1', url: 'https://boards.greenhouse.io/acme/jobs/1', title: 'Product Manager', company: 'Acme', status: 'new', text: 'x' }; });
  const wl = runJobs(home, ['work']).json;
  const item = wl.items.find((i) => i.reason === 'post_review');
  const batch = JSON.parse(fs.readFileSync(item.file, 'utf8'));
  assert.equal(batch.note, undefined, 'the post review judges the role only: the note stays out of its file');
  assert.deepEqual(batch.person, { role: 'product manager', roleWords: ['product owner', 'head of product'] });
  assert.match(batch.gate, /other_role/);
  const show = runJobs(home, ['review', 'show', 'k1']);
  const check = JSON.parse(fs.readFileSync(show.json.file, 'utf8'));
  assert.equal(check.person.role, batch.person.role);
  assert.deepEqual(check.person.roleWords, batch.person.roleWords);
});
