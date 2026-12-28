// The one document: the five lines that code reads, and the words that an answer quotes. Nothing else of it has a meaning for code.
import { documentFile, hashOf, readOr, resumeText } from './store.mjs';
import { onlyLegalForm } from './sites.mjs';

export const FIRST = 'CHECKED BEFORE EACH SEND AND PAYMENT';
export const LAST = 'END';
export const ALLOWED = {
  Send: 'show you first | on my own[, only the sure ones | , every job][, emails too] | paused',
  Most: '<number> a day or week | no number',
  Paid: 'free only | at most <n> USD a day, week or month [on searches, contacts, writing]',
  Never: '<company> (<its site>), <company>, <site>, or nothing. Only commas separate, and a name with "and" takes "&"',
  'Ask first': '<company> (<reason>), <company>, or nothing. Only commas separate, and a name with "and" takes "&"',
};
export const PAID_FOR = ['searches', 'contacts', 'writing'];
// What the person asked for, in the line `Send`, says how far the reader's `action` for a job counts.
const ALONE = { ', only the sure ones': 'sure', ', every job': 'every' };
function sendOf(v) {
  if (v === 'show you first' || v === 'paused') return { send: v };
  const m = /^on my own(, only the sure ones|, every job)?(, emails too)?$/.exec(v);
  return m && { send: `on my own${m[2] || ''}`, sendAs: v, alone: ALONE[m[1]] };
}
// The one rule for what goes out with no yes, and the jobs that a form is written for. A job with no action never goes alone.
export const goesAlone = (block, job) => (block.alone === 'every' ? Boolean(job.action) && !['prepare', 'show'].includes(job.action) : job.action === 'send' && (block.alone !== 'sure' || job.mark === 'fit'));
export const wantsForm = (block, job) => Boolean(job.ok || job.kept) || ['send', 'prepare'].includes(job.action) || (job.action === 'skip' && block.alone === 'every');
export const DEFAULTS = { send: 'show you first', most: null, paid: null, never: [], askFirst: [] };

const isSite = (s) => /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(s);
// "Acme (acme.com), Globex": commas inside brackets do not split. A site in the brackets is the company's, anything else there is a reason.
function companies(text) {
  if (!text || /^(nobody|none|nothing)$/i.test(text)) return [];
  // Only a comma separates. Another way to write a list would be read as one long name, and hold nobody.
  if (/;| and | or |\p{L}{4}\.\s+\p{L}/iu.test(text.replace(/\([^()]*\)/g, ''))) return null;
  const list = text.match(/(?:[^,()]|\([^()]*\))+/g) || [];
  if (list.join(',') !== text.replace(/,\s*$/, '')) return null;
  const out = list.map((x) => {
    const [, name, inside = ''] = /^([^()]*)(?:\(([^()]*)\))?\s*$/.exec(x) || [];
    if (name === undefined || !name.trim()) return null;
    const n = name.trim();
    const sites = inside.split(/[\s,;]+/).concat(isSite(n) ? [n] : []).filter(isSite).map((s) => s.toLowerCase().replace(/^www\./, ''));
    return !isSite(n) && onlyLegalForm(n) ? null : { name: n, sites };
  });
  return out.includes(null) ? null : out;
}
const READ = {
  Send: (v) => sendOf(v.toLowerCase()),
  Most: (v) => { if (/^no number$/i.test(v)) return { most: null }; const m = /^(\d+) a (day|week)$/i.exec(v); return m && { most: { n: Number(m[1]), per: m[2].toLowerCase() } }; },
  Paid: (v) => {
    if (/^free only$/i.test(v)) return { paid: null };
    const m = /^at most (\d+(?:\.\d+)?) USD a (day|week|month)(?: on ([a-z, ]+))?$/i.exec(v);
    const on = m && m[3] ? m[3].toLowerCase().split(/\s*,\s*|\s+and\s+/).map((x) => x.trim()) : PAID_FOR;
    return m && on.every((x) => PAID_FOR.includes(x)) ? { paid: { usd: Number(m[1]), per: m[2].toLowerCase(), on } } : null;
  },
  Never: (v) => { const never = companies(v); return never && { never }; },
  'Ask first': (v) => { const askFirst = companies(v); return askFirst && { askFirst }; },
};
const no = (line, problem, name) => ({ ok: false, line, problem, allowed: name ? { [name]: ALLOWED[name] } : { first: FIRST, ...ALLOWED, last: LAST } });

// A block that cannot be read is an error and never a guess: no older block and no default stands in for it.
export function parseBlock(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim());
  const starts = lines.flatMap((l, i) => (l === FIRST ? [i] : []));
  if (!starts.length) return no(null, 'the block is missing');
  if (starts.length > 1) return no(FIRST, 'the block is there twice');
  const end = lines.indexOf(LAST, starts[0]);
  if (end < 0) return no(null, `the block has no line "${LAST}"`);
  const out = {};
  const seen = new Set();
  for (const line of lines.slice(starts[0] + 1, end).filter(Boolean)) {
    const [, name, rest] = /^([^:]+):(.*)$/.exec(line) || [];
    if (!name || !Object.hasOwn(READ, name)) return no(line, 'I do not know this line');
    if (seen.has(name)) return no(line, 'this line is there twice', name);
    seen.add(name);
    // The template shows the allowed forms beside a line. Only that exact hint is dropped: any other words in brackets may change the meaning.
    const value = rest.replace(`(${ALLOWED[name]})`, '').trim();
    const got = READ[name](value);
    if (!got) return no(line, 'I cannot read this value', name);
    Object.assign(out, got);
  }
  const missing = Object.keys(READ).find((n) => !seen.has(n));
  return missing ? no(null, `the line "${missing}:" is missing`, missing) : { ok: true, ...out };
}
// Lines that look like the five but stand outside the block: they do nothing, and `J status` names them.
export function strayLines() {
  const lines = (readOr(documentFile()) || '').split(/\r?\n/).map((l) => l.trim());
  const first = lines.indexOf(FIRST);
  const end = lines.indexOf(LAST, first);
  return lines.filter((l, i) => (first < 0 || end < 0 || i < first || i > end) && Object.keys(READ).some((n) => l.toLowerCase().startsWith(`${n.toLowerCase()}:`)));
}
export function readBlock(anySends) {
  const text = readOr(documentFile());
  if (text !== null) return parseBlock(text);
  return anySends ? no(null, 'there is no document, and applications have gone out before') : { ok: true, ...DEFAULTS, defaults: true };
}
export const blockSay = (b) => `I stopped sending and paying. ${b.line ? `I cannot read the line "${b.line}" in your document: ${b.problem}.` : `In your document, ${b.problem}.`}`;

// ---- quoted words ----
// Comments of the template are ours, not the person's words. The block is for the gates, never a source for an answer.
export const flat = (s) => String(s || '').normalize('NFKC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ').trim();
export function sources() {
  const lines = (readOr(documentFile()) || '').replace(/<!--(?:(?!<!--)[\s\S])*?-->/g, ' ').split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim() === FIRST);
  const end = first < 0 ? -1 : lines.findIndex((l, i) => i > first && l.trim() === LAST);
  const document = flat(first < 0 ? lines.join('\n') : [...lines.slice(0, first), ...(end < 0 ? [] : lines.slice(end + 1))].join('\n'));
  // `wishes` names the person's words as they are now, without the block: answers made for other words are written again.
  return { document, resume: flat(readOr(resumeText())), wishes: hashOf(document) };
}
export function hasWords(text, quote) {
  const q = flat(quote);
  if (!/[\p{L}\p{N}]/u.test(q)) return false;
  for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) {
    const cut = (edge, side) => /[\p{L}\p{N}]/u.test(edge) && /[\p{L}\p{N}]/u.test(side);
    if (!cut(q[0], text[i - 1] || '') && !cut(q[q.length - 1], text[i + q.length] || '')) return true;
  }
  return false;
}
