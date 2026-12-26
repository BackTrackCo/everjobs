import { boardTarget } from './boards.mjs';

// What code can read from a hiring post's own text, word for word: links, board links, email addresses and the author's
// handle. The model never has to find these, and a lead's contact comes only from here.
const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

// A link that ends with an ellipsis was cut in the post: it is no link.
export const linksIn = (text) => [...new Set((String(text || '').match(URL_RE) || []).filter((u) => !/(\.\.\.|\u2026)$/.test(u)).map((u) => u.replace(/[.,;:!?]+$/, '')))];
export const emailsIn = (text) => [...new Set(String(text || '').match(EMAIL_RE) || [])].filter((e) => !/\.(png|jpe?g|gif|svg)$/i.test(e));
export const isBoardLink = (u) => Boolean(boardTarget([{ url: u }]));
// The whole text of a post: `body` when the post is longer than its `text` key (the first 1,000 characters, which only keys the duplicate
// check and the seen-post hash), else `text`. The review, the lead checks and the links all read this, never a cut of it.
export const postTextOf = (post) => String((post && (post.body || post.text)) || '');
// Every link of the post: the ones its record carries (an X post's expanded entities, the hrefs of an HN post) and the ones in the whole text.
export const postLinks = (post) => [...new Set([...(post.links || []), ...linksIn(postTextOf(post))])];
export const boardLinksOf = (post) => postLinks(post).filter(isBoardLink);
export const handleOf = (post) => (post.source === 'x' || /^https?:\/\/(x|twitter)\.com\//i.test(post.url || '') ? String(post.author || '').replace(/^@/, '') || null : null);
// What an item gives the review step for one post.
// A post past READ_POST_MAX is read on its first READ_POST_MAX characters and says so; its links and its emails come from the whole post.
export function postFacts(post) {
  const whole = postTextOf(post);
  return { url: post.url, author: post.author, text: whole.slice(0, READ_POST_MAX), ...(whole.length > READ_POST_MAX ? { textCutAt: READ_POST_MAX, textChars: whole.length } : {}), boardLinks: boardLinksOf(post), handle: handleOf(post), emails: emailsIn(whole) };
}

// Packing, not a cap: a batch of posts or a group of jobs for one subagent closes at its count or when its text passes READ_BATCH_CHARS
// (about 50,000 tokens, a quarter of the 200,000-token context of Haiku 4.5, which leaves the rest for the prompt, the reasoning and the
// ingest file). A text longer than that goes alone. No post is cut or left out; the number only decides how many share one subagent.
export const READ_BATCH_CHARS = 200000;
// The one limit of the model itself. A single post or posting too long for one subagent (past about 500,000 characters, after its prompt
// and its reasoning) is read on its first READ_POST_MAX characters; the state keeps all of it for the writer and the job record.
export const READ_POST_MAX = 400000;
export function packGroups(list, sizeOf, maxCount) {
  const groups = [];
  let cur = [];
  let chars = 0;
  for (const x of list) {
    const n = Math.min(sizeOf(x), READ_POST_MAX);
    if (cur.length && (cur.length >= maxCount || chars + n > READ_BATCH_CHARS)) { groups.push(cur); cur = []; chars = 0; }
    cur.push(x);
    chars += n;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

// The slices of a wave: G = ceil(n / max) groups, and a G above 8 is rounded up to the next multiple of 8 (a Workflow call runs 8 agents
// at once), with the keys spread evenly (sizes differ by at most 1, none above `max`).
export function evenGroups(list, max = 20, per = 8) {
  const n = list.length;
  if (!n) return [];
  let g = Math.ceil(n / max);
  if (g > per) g = Math.ceil(g / per) * per;
  g = Math.min(g, n);
  const out = [];
  for (let i = 0, at = 0; i < g; i++) { const len = Math.floor(n / g) + (i < n % g ? 1 : 0); out.push(list.slice(at, at + len)); at += len; }
  return out;
}
// Lists of at most `per` items, each filled before the next starts.
export const chunkCalls = (items, per = 8) => Array.from({ length: Math.ceil(items.length / per) }, (_, i) => items.slice(i * per, (i + 1) * per));
