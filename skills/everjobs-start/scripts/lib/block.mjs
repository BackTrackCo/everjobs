// The one document: the lines that code reads, and the words that an answer quotes. Nothing else of it has a meaning for code.
import { documentFile, hashOf, readOr, resumeText } from './store.mjs';
import { onlyLegalForm } from './sites.mjs';

export const FIRST = 'CHECKED BEFORE EACH SEND';
const isFirst = (l) => l.trim() === FIRST || l.trim() === `${FIRST} AND PAYMENT`; // how earlier documents have it
export const LAST = 'END';
export const ALLOWED = {
  Send: 'show you first | on my own[, emails too] | you press submit | paused',
  Most: '<number> an hour, a day or a week, or <number> every <n> minutes, hours or days | no number',
  Paid: 'free only | searches, contacts [, at most <n> USD a day, week or month]',
  Never: '<company> (<its site>), <company>, <site>, or nothing. Only commas separate, and a name with "and" takes "&"',
  'Ask first': '<company> (<reason>), <company>, or nothing. Only commas separate, and a name with "and" takes "&"',
  'First list': 'you pick, or no such line',
  'Show first': 'legal boxes, written answers, or nothing. With no such line: written answers',
  'Job site listings': 'you apply, ask me, or no such line',
};
const SHOW_FIRST = ['legal boxes', 'written answers']; // what goes out only after their yes, also with "on my own"
const sendOf = (v) => (/^(show you first|you press submit|paused|on my own(, emails too)?)$/.test(v) ? { send: v } : null);
export const perText = ({ n, per, every, first }) => `${first === undefined ? '' : `${first} now, then `}${every > 1 ? `${n} every ${every} ${per}s` : `${n} ${per === 'hour' ? 'an' : 'a'} ${per}`}`;
// The line "Job site listings" is about a job that has a page on a job site too, unless they chose the company's own page for it.
export const onJobSite = (job, block, choice) => Boolean(block.jobSites === choice && job.siteLinks?.length && !job.viaEmployer);
// The jobs that a form is written for.
export const wantsForm = (job) => Boolean(job.ok || job.kept) || ['send', 'prepare'].includes(job.action);
export const DEFAULTS = { send: 'show you first', most: { n: 5, per: 'day', first: 20 }, paid: null, never: [], askFirst: [], pick: true, showFirst: ['written answers'] };

const isSite = (s) => /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(s);
const hostPart = (s) => s.replace(/^https?:\/\//i, '').replace(/[/?#].*$/, ''); // a site may be written as a link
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
    const sites = inside.split(/[\s,;]+/).concat(n).map(hostPart).filter(isSite).map((s) => s.toLowerCase().replace(/^www\./, ''));
    return !isSite(n) && onlyLegalForm(n) ? null : { name: n, sites, ...(/\breferral\b/i.test(inside) ? { referral: true } : {}), ...(/\b(only fill|fill only)\b/i.test(inside) ? { fill: true } : {}) };
  });
  return out.includes(null) ? null : out;
}
const READ = {
  Send: (v) => sendOf(v.toLowerCase()),
  Most: (v) => { if (/^no number$/i.test(v)) return { most: null }; const m = /^(?:(\d+) now, then )?(\d+) (?:a (day|week)|an (hour)|every ([1-9]\d*) (minute|hour|day)s)$/i.exec(v); return m && { most: { n: Number(m[2]), per: (m[3] || m[4] || m[6]).toLowerCase(), ...(Number(m[5]) > 1 ? { every: Number(m[5]) } : {}), ...(m[1] ? { first: Number(m[1]) } : {}) } }; },
  Paid: (v) => ({ paid: /^(free only)?$/i.test(v) ? null : v }), // the person's words on paid work: handed on, never judged here
  Never: (v) => { const never = companies(v); return never && { never }; },
  'Ask first': (v) => { const askFirst = companies(v); return askFirst && { askFirst }; },
  'First list': (v) => (/^you pick$/i.test(v) ? { pick: true } : null),
  'Job site listings': (v) => (/^(you apply|ask me)$/i.test(v) ? { jobSites: v.toLowerCase() } : null),
  'Show first': (v) => { if (/^nothing$/i.test(v)) return { showFirst: [] }; const showFirst = v.toLowerCase().split(',').map((x) => x.trim()); return showFirst.every((x) => SHOW_FIRST.includes(x)) ? { showFirst } : null; },
};
const no = (line, problem, name) => ({ ok: false, line, problem, allowed: name ? { [name]: ALLOWED[name] } : { first: FIRST, ...ALLOWED, last: LAST } });

// A block that cannot be read is an error and never a guess: no older block and no default stands in for it.
export function parseBlock(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim());
  const starts = lines.flatMap((l, i) => (isFirst(l) ? [i] : []));
  if (!starts.length) return no(null, 'the block is missing');
  if (starts.length > 1) return no(FIRST, 'the block is there twice');
  const end = lines.indexOf(LAST, starts[0]);
  if (end < 0) return no(null, `the block has no line "${LAST}"`);
  const out = { paid: null, showFirst: DEFAULTS.showFirst };
  const seen = new Set();
  for (const line of lines.slice(starts[0] + 1, end).filter(Boolean)) {
    const [, name, rest] = /^([^:]+):(.*)$/.exec(line) || [];
    if (!name || !Object.hasOwn(READ, name)) return no(line, 'I do not know this line');
    if (seen.has(name)) return no(line, 'this line is there twice', name);
    seen.add(name);
    // The template shows the allowed forms beside a line. Only that exact hint is dropped: any other words in brackets may change the meaning.
    const value = rest.replace(/\(free only \| at most <n>[^)]*\)/, '').replace(`(${ALLOWED[name]})`, '').trim();
    const got = READ[name](value);
    if (!got) return no(line, 'I cannot read this value', name);
    Object.assign(out, got);
  }
  const missing = Object.keys(READ).find((n) => !['Paid', 'First list', 'Show first', 'Job site listings'].includes(n) && !seen.has(n));
  return missing ? no(null, `the line "${missing}:" is missing`, missing) : { ok: true, ...out };
}
// Lines that look like those of the block but stand outside the block: they do nothing, and `J status` names them.
export function strayLines() {
  const lines = (readOr(documentFile()) || '').split(/\r?\n/).map((l) => l.trim());
  const first = lines.findIndex(isFirst);
  const end = lines.indexOf(LAST, first);
  return lines.filter((l, i) => (first < 0 || end < 0 || i < first || i > end) && Object.keys(READ).some((n) => l.toLowerCase().startsWith(`${n.toLowerCase()}:`)));
}
// Does a job wait for the person's pick from the first list? The line goes when they picked. With a block that cannot be read the pick stands.
export const waitsForPick = (job, block) => (block.ok ? Boolean(block.pick) : block.pick || theirLines().some((l) => /^\W*first list\b/i.test(l))) && wantsForm(job) && !job.kept && !job.ok;
export function readBlock(anySends) {
  const text = readOr(documentFile());
  if (text !== null) return parseBlock(text);
  return anySends ? no(null, 'there is no document, and applications have gone out before') : { ok: true, ...DEFAULTS, defaults: true };
}
export const blockSay = (b) => `I stopped sending. ${b.line ? `I cannot read the line "${b.line}" in your document: ${b.problem}.` : `In your document, ${b.problem}.`}`;

// ---- quoted words ----
// Comments of the template are ours, not the person's words. The block is for the gates, never a source for an answer.
export const flat = (s) => String(s || '').normalize('NFKC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ').trim();
// The report of a session that ran while they were away (references/wake.md) is not theirs either: its heading, and each line that carries its mark. Any other line stays theirs, wherever it stands.
const REPORT = /^(?:#+ since you were here|(?=[-* ]*>)(?:[-*> ]*claude:|[> ]+$))/i;
export const theirLines = () => (readOr(documentFile()) || '').replace(/<!--(?:(?!<!--)[\s\S])*?-->/g, ' ').split(/\r?\n/).filter((l) => !REPORT.test(l.trim()));
export function sources() {
  const lines = theirLines();
  const first = lines.findIndex(isFirst);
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
