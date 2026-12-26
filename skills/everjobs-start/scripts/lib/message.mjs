// The draft check every message passes: the checks any draft gets (a link, an address or number not in the profile, a placeholder) and
// the checks a message to a person gets (who it greets, and how an email ends).
import { approvedSamples } from './samples.mjs';

export const PLACEHOLDER = /\[[^\]]*(path|insert|your|company|name|todo)[^\]]*\]|\bTODO\b|lorem ipsum|\{\{|<insert|\bXXX+\b|\[PATH TO/i;

export function checkDraft(text, { limit = null, profile = {} } = {}) {
  const problems = [];
  const t = String(text || '');
  if (!t.trim()) problems.push('empty');
  if (limit && t.length > limit) problems.push(`over the ${limit} character limit`);
  if (/https?:\/\/|www\./i.test(t)) problems.push('contains a link');
  const f = profile.facts || {};
  for (const m of t.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []) if (m.toLowerCase() !== String(f.email || '').toLowerCase()) problems.push('email not in the profile');
  for (const m of t.match(/\+?\d[\d\s().-]{7,}\d/g) || []) if (m.replace(/\D/g, '').length >= 9 && m.replace(/\D/g, '') !== String(f.phone || '').replace(/\D/g, '')) problems.push('phone not in the profile');
  if (PLACEHOLDER.test(t)) problems.push('placeholder text');
  return problems;
}

// Generated work may use only figures from the person's evidence. Check the
// value and explicit notation. The writer judges what the figure measures.
const PLACES = { k: 3, thousand: 3, m: 6, million: 6, b: 9, billion: 9 };
const QUANTITY = /(?<![\p{L}\d])((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?: ?(thousand|million|billion|[kmb])\b)?\+?(?: ?(%|percent\b|[x×](?!\p{L})))?(?![\p{L}\d])/giu;
// Move the decimal point as text. Multiplying 4.1 by a million in floating point loses precision.
function metricValue(amount, scale = '') {
  const places = PLACES[scale.toLowerCase()] || 0;
  const [whole, fraction = ''] = amount.replaceAll(',', '').split('.');
  const integer = (whole || '0') + fraction.slice(0, places).padEnd(places, '0');
  const rest = fraction.slice(places).replace(/0+$/, '');
  return integer.replace(/^0+(?=\d)/, '') + (rest ? '.' + rest : '');
}
function metrics(text) {
  const results = new Set();
  const normalized = text.replace(/\s+/g, ' ');
  for (const m of normalized.matchAll(QUANTITY)) {
    const money = /(\p{Sc}) ?$/u.exec(normalized.slice(Math.max(0, m.index - 3), m.index))?.[1] || '';
    const value = metricValue(m[1], m[2]);
    const suffix = (m[3] || '').toLowerCase().replace('percent', '%').replace('×', 'x');
    results.add(money + value + suffix);
  }
  return results;
}

function runs(text) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const spans = new Set();
  for (let i = 0; i + 8 <= words.length; i++) spans.add(words.slice(i, i + 8).join(' '));
  return spans;
}

// `said`: the person's own words for this one field, which may hold a number that nothing else does.
export function checkWriterDraft(text, { profile = {}, limit = null, samples = approvedSamples(), said = null } = {}) {
  if (typeof text !== 'string') return ['expected plain text'];
  const problems = checkDraft(text, { limit, profile });
  const facts = [profile.resumeText, ...Object.values(profile.facts || {}), said].filter(Boolean).join('\n');
  const claimed = metrics(text);
  if (claimed.size) {
    const known = metrics(facts);
    if ([...claimed].some((key) => !known.has(key))) problems.push('number or unit missing from the resume and profile');
  }
  if (Object.keys(samples).length) {
    const written = runs(text);
    const copied = Object.values(samples).flatMap((sample) => [...runs(sample)].filter((span) => written.has(span)));
    if (copied.length) {
      const known = runs(facts);
      if (copied.some((span) => !known.has(span))) problems.push('copies eight or more words from a writing example');
    }
  }
  return problems;
}

const GREETING = /^\s*(?:hi|hello|hey|dear|greetings)\b[ \t]*([^,\n!]*)/i;
const GENERIC = new Set(['there', 'all', 'everyone', 'folks', 'team', 'and', '&', 'the', 'hiring', 'recruiting', 'people', 'manager']);
const words = (s) => String(s || '').toLowerCase().match(/[\p{L}][\p{L}'-]*/gu) || [];

// The names a greeting may use: `text` is the post the person wrote (the whole post of a lead), `name` a contact's own name from a people
// search or a team page. `handles` are usernames and handles, which are never names. A contact made from a post has only its username.
export const recordOf = ({ text = '', name = '', handles = [] } = {}) => ({ text: String(text || ''), name: String(name || ''), handles: handles.map((h) => String(h || '').replace(/^@/, '').toLowerCase()).filter(Boolean) });

// Problems with a message from the person. `record` is who it goes to (see recordOf); the first name comes from the profile facts. An
// email must end with that name; a greeting names only a person whose name is in the record.
export function checkMessage(text, { channel = null, subject = null, profile = {}, record = recordOf() } = {}) {
  const samples = approvedSamples();
  const problems = checkWriterDraft(text, { profile, samples });
  if (channel === 'email' && subject !== null) {
    if (/[\r\n]/.test(subject)) problems.push('the subject must be one line');
    problems.push(...checkWriterDraft(subject, { profile, samples }).map((reason) => `subject: ${reason}`));
  }
  const t = String(text || '');
  const g = GREETING.exec(t);
  if (g) {
    const raw = g[1].trim();
    if (/[@_\d]/.test(raw)) problems.push('the greeting uses a handle, not a name');
    else {
      const known = new Set([...words(record.name), ...words(record.text)]);
      // a greeting that ends in "team" ("Hi Acme team", "Hi Maria and the Acme team") names a person only before its "and" or "&"
      const teamGreeting = /\bteam\s*$/i.test(raw);
      const named = teamGreeting ? (/\band\b|&/i.test(raw) ? raw.split(/\band\b|&/i)[0] : '') : raw;
      if (named) {
        for (const w of words(named)) {
          if (GENERIC.has(w)) continue;
          if (record.handles.includes(w) && !words(record.text).includes(w)) problems.push('the greeting uses a handle, not a name');
          else if (!known.has(w)) problems.push(`the greeting name "${w}" is not in the record of that person`);
        }
      }
    }
  }
  const first = String((profile.facts || {}).first_name || '').trim();
  if (channel === 'email' && first) {
    const last = t.trim().split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
    if (!` ${words(last).join(' ')} `.includes(` ${words(first).join(' ')} `)) problems.push(`an email ends with the first name of the person ("${first}")`);
  }
  return [...new Set(problems)];
}
