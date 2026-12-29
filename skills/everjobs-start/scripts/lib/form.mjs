// A form as a reader handed it in, the answers with the source of each, and the read-back of a filled form.
import fs from 'node:fs';
import path from 'node:path';
import { hashOf, home, readOr, Refused, resumeText, sha } from './store.mjs';
import { flat, hasWords } from './block.mjs';
import { draftProblems } from './draft.mjs';
import { isNever, isPage, hostsOf, postingOf, companyKey } from './sites.mjs';

// What a field is, the strictest first. The reader and the writer both name it, and the stricter name counts. `by` lists what may answer it.
const KINDS = {
  private: ['none'],
  ai_use: ['words', 'none'],
  legal: ['agree', 'decline', 'words', 'today', 'none'],
  demographic: ['words', 'today', 'none'],
  work_right: ['words', 'none'],
  other_pay: ['words', 'none'],
  pay: ['words', 'none'],
  attest: ['agree', 'words', 'today', 'none'],
  file: ['resume', 'letter', 'none'],
  fact: ['words', 'found', 'resume', 'today', 'none'],
  open: ['words', 'found', 'written', 'none'],
};
const ORDER = Object.keys(KINDS);
const GUARDED = ['private', 'ai_use', 'legal', 'demographic', 'work_right', 'other_pay', 'pay'];
// These hold only on the person's own document: no resume says them.
const OWN_WORDS = ['ai_use', 'legal', 'demographic', 'other_pay', 'pay'];
const isPay = (kind) => kind === 'pay' || kind === 'other_pay';
// This word pattern only ever stops: ID numbers, birth dates, bank details and passwords.
const PRIVATE = /\b(ssn|social security|social insurance|national insurance|sort code|national id|government id|passport|driver'?s? licen[cs]e|date of birth|birth ?date|birthday|\bdob\b|bank (account|name|details?|information)|routing number|account number|iban|password|tax id)\b|\bid number\b|\bid card\b|(?<![\p{L}\p{N}])(cpf|rg)(?![\p{L}\p{N}])/iu;

export const labelKey = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\((?:required|optional)\)|\*/g, ' ').replace(/\s+/g, ' ').trim().replace(/[\s?!.:;,]+$/g, '');
// The page script gives a long text in pieces of 1,000 characters and a long list in groups of 100.
const joined = (v) => (Array.isArray(v) && v.length > 1 && v.slice(0, -1).every((p) => String(p).length === 1000) ? v.join('') : v);
const ungrouped = (o) => (o.length > 1 && o.every(Array.isArray) && o[0].length === 100 ? o.flat() : o).map((x) => String(joined(x)));
const asked = (f) => labelKey([f.parent, f.label].filter(Boolean).join(' > '));
function whole(list) {
  if (!Array.isArray(list) || !list.length || !list.every((f) => f && typeof f === 'object')) throw new Refused('no_fields', 'Hand in the list of the whole form as a JSON array, as the page script gives it.');
  const n = {};
  return list.map((f) => {
    const g = { ...f, label: String(joined(f.label) ?? ''), text: flat(joined(f.text)), options: Array.isArray(f.options) ? ungrouped(f.options) : [], ...('value' in f ? { value: joined(f.value) } : {}) };
    n[asked(g)] = (n[asked(g)] || 0) + 1;
    return { ...g, nth: n[asked(g)] };
  });
}
const kindIn = (kinds) => ORDER.find((k) => kinds.includes(k));

export function makeForm(job, url, list) {
  if (!isPage(url)) throw new Refused('no_page', 'Give the address of the page that holds the form (--url https://...).');
  if (isNever(url)) throw new Refused('site_not_allowed', 'I never fill a form on this site.');
  const [own, its] = [postingOf(job.url), postingOf(url)];
  if (own && own.id && its && its.id && own.id !== its.id) throw new Refused('other_job', 'This page is the form of another job.');
  const ids = new Set();
  // A list that the page draws itself, or one too long to hand on, comes without its options on a later read: the ones read before stay.
  const before = job.form?.fields || [];
  const fields = whole(list).map((g) => {
    const had = (g.drawn || g.many) && !g.options.length && before.find((x) => asked(x) === asked(g) && x.nth === g.nth);
    const f = had ? { ...g, options: had.options } : g;
    if (f.kind !== undefined && !KINDS[f.kind]) throw new Refused('unknown_kind', `A field's kind is one of ${ORDER.join(', ')}.`, { label: f.label });
    if (![true, false, 'unseen'].includes(f.required)) throw new Refused('required_not_said', 'Look at the mark of each field and set required to true or false. Where nobody can see a mark, set "unseen".', { label: f.label });
    if (!labelKey(f.label)) throw new Refused('no_question', 'A field has no question. Read it on the page and add its label.', { id: f.id || null });
    let id = String(f.id || '').trim() || `${asked(f)} ${f.nth}`;
    if (ids.has(id)) id = `${id} (${asked(f)} ${f.nth})`;
    ids.add(id);
    const file = /file/i.test(f.type || '');
    const kind = PRIVATE.test(asked(f)) || PRIVATE.test(f.label) ? 'private' : kindIn([f.kind, file && 'file', (job.named || {})[asked(f)]]);
    // What a box stands for is kept in full: the person must be able to see later what was agreed to in their name.
    if ((isBox(f) || ['legal', 'attest'].includes(kind)) && !f.text) throw new Refused('text_not_given', 'Give `text`: all the words on the page that this box or agreement stands for, not only its label.', { label: f.label });
    if (![true, false, isPay(kind) && !f.options.length && !isBox(f) ? null : undefined].includes(f.number)) throw new Refused('number_not_said', 'Set `number`: true when this field takes an amount or a count, false when it takes words.', { label: f.label });
    return { id, label: f.label, ...(f.text ? { text: f.text } : {}), ...(f.number === undefined ? {} : { number: f.number }), ...(f.parent ? { parent: String(f.parent) } : {}), nth: f.nth, required: f.required, type: f.type || 'input_text', options: f.options, ...(f.maxLength ? { maxLength: f.maxLength } : {}), ...(kind ? { kind } : {}) };
  });
  return { url, hosts: hostsOf(url), fields, hash: hashOf([url, fields]) }; // the yes of the person covers the page too
}
// An email to an address in the hiring post itself: a form of two texts.
export function emailForm(job, to) {
  const address = String(to || '').trim().toLowerCase();
  const inPost = (String(job.desc || '').toLowerCase().match(/[\p{L}\p{N}._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gu) || []).includes(address);
  if (!inPost) throw new Refused('address_not_in_post', 'This address is not in the stored post, so no email goes there.');
  const fields = ['subject', 'text'].map((id) => ({ id, label: id, nth: 1, required: true, type: 'textarea', options: [], kind: 'open' }));
  return { email: address, fields, hash: hashOf([address, fields]) };
}

const blank = (v) => v === '' || v === false || (Array.isArray(v) && !v.length);
const DATE = /^(\d{4}-\d\d-\d\d|\d\d?[/.-]\d\d?[/.-]\d{4}|\d\d?\/\d{4})$/;
const MONEY = /\p{Sc} ?\d|\b[A-Z]{3} ?\d|\d ?(?:\p{Sc}|[A-Z]{3}\b|k\b)|\d[\d,. ]{3,}/u;
const AMOUNT = /^(?:[A-Z]{3} )?[^\p{L}]*\d[^\p{L}]*(?:k\b[^\p{L}]*)?(?:\p{L}+[^\p{L}\d]*){0,4}$/u; // "179,000 USD a year", not a sentence
const COUNTS = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
const counts = (s) => s.replace(/\p{L}+/gu, (w) => { const n = COUNTS.indexOf(w.toLowerCase()); return n < 0 ? w : n; }); // "five years" says 5
const isBox = (f) => /check|bool/i.test(f.type);
// One answer: `by` says where it comes from, and code looks for that. It never judges what an answer means.
// These only stop a file in the wrong field. Which field is which the writer says.
const LETTER = /cover[\s-]*letter/i;
const RESUME_NAMED = /resume|résumé|\bcv\b/i;
function answerOne(f, a, text) {
  const named = [f.parent, f.label].join(' ');
  if (a.by === 'resume' && LETTER.test(named) && !RESUME_NAMED.test(named)) return { bad: 'this field takes a cover letter, so no resume goes there: use by letter, written or none' };
  if (a.by === 'letter' && RESUME_NAMED.test(named) && !LETTER.test(named)) return { bad: 'this field takes a resume, so no letter goes there' };
  if (a.kind !== undefined && !KINDS[a.kind]) return { bad: `kind is one of ${ORDER.join(', ')}` };
  // A box for text takes no file, whatever it is called.
  const textBox = /text/i.test(f.type) && !/file/i.test(f.type);
  const kind = kindIn([...[f.kind, a.kind].filter((k) => !(textBox && k === 'file')), /file/i.test(f.type) && 'file']) || 'fact';
  const by = a.by;
  if (!KINDS[kind].includes(by)) return { bad: `a field of the kind ${kind} takes only ${KINDS[kind].join(', ')}` };
  const base = { id: f.id, kind, by };
  const forThisOne = () => by === 'words' && ` ${companyKey({ company: a.words })} `.includes(` ${text.employer} `);
  // A pay that the form does not ask for stays blank, whatever rule they gave for pay. Only words of theirs for this company fill it.
  if (kind === 'pay' && f.required !== true && by !== 'none' && !forThisOne()) return { bad: 'an optional pay field stays empty (none). Only their words for this company fill it' };
  if (by === 'none') return f.required && !(kind === 'private' && f.required !== true) ? { wait: { id: f.id, label: f.label, kind, ...(f.parent ? { parent: f.parent } : {}), ...(f.options.length ? { options: f.options } : {}), ...(f.text ? { text: f.text } : {}), ask: String(a.ask || f.label) } } : { item: base };
  if (by === 'letter') { // a written text that goes up as a file
    const letter = String(a.value ?? '').trim(), name = flat(a.name);
    if (!letter) return { bad: 'the value is empty' };
    if (!name || ![text.resume, text.document].some((t) => hasWords(t, name))) return { bad: 'name is the name of the person, as the resume or the document has it: the file is named after it' };
    const wrong = draftProblems(letter, `${text.document}\n${text.resume}`);
    return wrong.length ? { bad: wrong.join('; ') } : { item: { ...base, value: '<letter>', letter, name, ...(a.gap ? { gap: String(a.gap) } : {}) } };
  }
  // Employers would get the plain text file, so it goes up only by the person's words for it.
  if (by === 'resume' && kind === 'file' && text.onlyText) return hasWords(text.document, a.words) ? { item: { ...base, value: '<resume>', words: String(a.words), in: 'document' } } : { bad: 'their resume on file is only a text file. Quote in words where the document says that it may go to employers, else use none and ask for the PDF or Word file' };
  if (by === 'resume') return kind === 'file' ? { item: { ...base, value: '<resume>' } } : fits(f, text.whole) || { item: { ...base, value: text.whole } };
  if (by === 'today') return fits(f, '<today>') || { item: { ...base, value: '<today>' } }; // the day of signing: J start gives the date
  // A box is the person's own act: legal ones only with their words. "This is true" needs none when the reader too saw it as that.
  const quoted = by === 'words' || by === 'found' || by === 'decline' || (by === 'agree' && !(kind === 'attest' && f.kind === 'attest'));
  if (by === 'agree' && f.required !== true) return { bad: 'agree is only for a box that the form is seen to require: leave it empty (none), or quote the words of the person' };
  let { value } = a;
  if (value === undefined && isBox(f) && by === 'agree') value = f.options.length === 1 ? [f.options[0]] : true;
  if (value === undefined || value === null || blank(value) || String(value).trim() === '') return { bad: 'the value is empty' };
  if (![].concat(value).every((v) => ['string', 'number', 'boolean'].includes(typeof v))) return { bad: 'a value is a text, true, or a list of options' };
  if (['legal', 'attest'].includes(kind) && !f.text) return { again: { [asked(f)]: kind }, bad: 'nobody gave the full text that this stands for. The form has to be read again (J form) with its `text`' };
  // A rule of the person ("the middle of the range") is worked out before it goes into a field that takes a number.
  const number = !f.options.length && !isBox(f) && (f.number ?? isPay(kind));
  if (number && !/\d/.test([].concat(value).join(' '))) return { bad: 'this field takes a number: work it out from the person\'s words, or use none and ask' };
  if (by === 'written' && f.options.length) return { bad: 'a choice is not an open question: quote the words that decide it, or use none' };
  if (by === 'decline' && f.required === false) return { bad: 'an optional box stays empty (none)' };
  if (by === 'decline' && !f.options.length) return { bad: 'decline takes the form\'s own option for it' };
  if (by === 'written') {
    const wrong = draftProblems(String(value), `${text.document}\n${text.resume}`);
    if (wrong.length) return { bad: wrong.join('; ') };
  }
  // Pay by a rule: `posting` quotes the figures of the posting that the number was worked out from.
  const worked = kind === 'pay' && by === 'words' && a.posting !== undefined;
  if (worked && !(MONEY.test(a.posting) && hasWords(flat(text.posting), a.posting))) return { bad: 'posting quotes the words of the posting that hold its pay figures' };
  // Current or past pay, or whether a range suits them: asked for each job, so the words that answer it name the company of this one.
  if (kind === 'other_pay' && by === 'words' && !forThisOne()) return { bad: 'this pay question is answered for this job alone: quote words that they gave for it, which name the company, else use none and ask' };
  if (quoted) {
    const places = by === 'found' ? ['found'] : OWN_WORDS.includes(kind) ? ['document'] : ['document', 'resume'];
    if (!places.some((p) => hasWords(text[p], a.words))) return { bad: `these words are not in the ${by === 'found' ? 'record of where this job was found' : places.join(' or the ')}: ${JSON.stringify(a.words ?? null)}` };
    // A free text beside a quote still brings no figure, address or link of its own. A plain date may be written the way the box takes it.
    const plain = [].concat(value).join(' ');
    const wrong = f.options.length || value === true || DATE.test(plain) ? [] : draftProblems(plain, `${text.document}\n${text.resume}\n${by === 'found' ? text.found : ''}${number ? counts(`\n${text.document}\n${text.resume}`) : ''}`).filter((p) => !(worked && AMOUNT.test(plain) && p.startsWith('the number ')));
    if (wrong.length) return { bad: wrong.join('; ') };
  }
  return fits(f, value) || { item: { ...base, value, ...(quoted && !f.options.length && typeof value === 'string' && !(by === 'found' ? [text.found] : kind === 'open' ? [text.document] : [text.document, text.resume]).some((t) => hasWords(t, value)) ? { own: true } : {}), ...(worked ? { posting: String(a.posting) } : {}), ...(quoted ? { words: String(a.words), in: by === 'found' ? 'found' : hasWords(text.document, a.words) ? 'document' : 'resume' } : {}), ...(by === 'written' && a.gap ? { gap: String(a.gap) } : {}) } };
}
function fits(f, value) {
  if (f.options.length && ![].concat(value).every((v) => f.options.includes(v))) return { bad: `the value is not one of the form's options: ${f.options.slice(0, 30).join(' | ')}. When none of them is true, use none and ask` };
  return f.maxLength && String(value).length > f.maxLength ? { bad: `at most ${f.maxLength} characters` } : null;
}
export function makeAnswers(job, given, text, resume, { place = null, showFirst = null } = {}) {
  if (!Array.isArray(given)) throw new Refused('no_answers', 'Give a JSON array with one entry for each field: {"id", "kind", "by", "words", "value", "ask"}.');
  // A hold from the person's words stays while the words stand in the document.
  const was = (job.answers || {}).showFirst;
  if (showFirst === null && was && hasWords(text.document, was)) showFirst = was;
  if (showFirst !== null && !hasWords(text.document, showFirst)) throw new Refused('words_not_there', 'The words that hold this job are not in the document. Quote them exactly.');
  if (resume?.for) text = { ...text, resume: flat(readOr(textFile(resume))) };
  text = { ...text, onlyText: /\.txt$/i.test(resume?.name || '') };
  const { fields } = job.form;
  const stray = given.find((a) => !a || !fields.some((f) => f.id === a.id));
  if (stray !== undefined) throw new Refused('unknown_field', 'This form has no such field.', { id: stray && stray.id });
  const got = fields.map((f) => ({ f, ...answerOne(f, given.findLast((a) => a.id === f.id) || { by: 'none' }, { ...text, employer: companyKey(job), found: flat(job.found), whole: readOr(textFile(resume)) || '', posting: [job.desc, job.salary, ...fields.flatMap((x) => [x.label, x.text])].filter(Boolean).join('\n') }) }));
  const bad = got.filter((g) => g.bad).map((g) => ({ id: g.f.id, label: g.f.label, problem: g.bad }));
  const items = got.flatMap((g) => (g.item ? [g.item] : []));
  if (!resume && items.some((x) => x.by === 'resume')) throw new Refused('no_resume', 'There is no resume on file yet (J resume).');
  // The place, the hold and what the answers were made from are part of what the person says yes to.
  const from = { posting: job.hash, form: job.form.hash, resume: resume ? resume.sha : null, place: place || job.place || null, jobPlace: job.place || null, office: job.office || null, showFirst };
  return { bad, again: Object.assign({}, ...got.map((g) => g.again)), answers: { items, waits: got.flatMap((g) => (g.wait ? [g.wait] : [])), ...from, wishes: text.wishes, hash: hashOf([from, items]) } };
}
// The words that an answer rests on are looked up again before each send: an edit of the document takes back what was built on it.
export const wordsGone = (items, text) => items.filter((x) => x.words && !hasWords(text[x.in], x.words)).map((x) => x.words);

// A yes from before the update holds while the new form takes the same answers, by question, with the same resume file. What differs
// is named, so that the person sees why they are asked again. The date of signing is made at the send, so it is not compared.
const same = (v) => JSON.stringify([].concat(v).map((x) => (x === true ? 'yes' : flat(x).toLowerCase())).sort());
export function changedSince(before, fields, answers) {
  const was = new Map(before.fields.map((f) => [asked(f), f]));
  const out = [];
  for (const x of answers.items) {
    if (x.by === 'none' || x.by === 'today') continue;
    const f = fields.find((y) => y.id === x.id), old = was.get(asked(f));
    was.delete(asked(f));
    const file = x.value === '<resume>';
    if (!old || (file ? !answers.resume || answers.resume !== before.resume : same(x.value === '<letter>' ? x.letter : x.value) !== same(old.value))) out.push(f.label);
  }
  return [...out, ...[...was.values()].map((f) => f.label)];
}

// ---- the read-back ----
// An optional list that does not offer the answer stays empty, and the person is told.
const skipped = (f, x) => Boolean(x && flat(x.notOffered) && blank(x.value) && f.required === false && x.required !== true);
const PROMPT = /^\W*(?:please\s+)?(?:select|choose)\b/i;
export function readBack(job, items, list, file, letter) {
  // The first line of a list that asks to choose is no value: there is nothing to clear, and nothing was chosen.
  const live = whole(list).map((x) => (PROMPT.test(x.value) && x.options[0] === x.value ? { ...x, value: '' } : x));
  const used = new Set();
  // A follow-up with a new id on each load comes with no parent: its label finds it, when exactly one field has it on both sides.
  const only = (free, f) => { const same = (y) => labelKey(y.label) === labelKey(f.label); return job.form.fields.filter(same).length === 1 && free.filter(same).length === 1 ? free.find(same) : null; };
  const pairs = job.form.fields.map((f) => {
    const free = live.filter((x) => !used.has(x));
    const hit = free.find((x) => x.id === f.id && asked(x) === asked(f)) || free.find((x) => asked(x) === asked(f) && x.nth === f.nth) || free.find((x) => x.id === f.id) || only(free, f);
    if (hit) used.add(hit);
    return { f, item: items.find((x) => x.id === f.id) || null, x: hit || null };
  });
  const more = live.filter((x) => !used.has(x));
  const problems = [];
  const add = (f, why, item) => problems.push({ id: f.id || null, label: f.label, why, ...(item && ['<resume>', '<letter>'].includes(item.value) ? { file: item.value === '<letter>' ? 'letter' : 'resume' } : {}) }); // `file`: only its file is missing
  for (const { f, item, x } of pairs) {
    const guarded = (!item || item.by === 'none') && GUARDED.includes(kindIn([f.kind, x && x.kind, item && item.kind]));
    const must = guarded || f.required || (x && x.required === true) || (item && item.by !== 'none' && x);
    if (must && (!x || x.value === undefined || x.value === null)) add(f, x ? 'not read' : 'not on the page', x && item);
    else if (must && (!guarded || f.required === true || x.required === true) && blank(x.value) && !skipped(f, x)) add(f, 'blank', item);
    else if (guarded && !blank(x.value)) add(f, 'must stay empty: clear it');
    // A choice has to show its answer word for word. Text boxes stay with the helper: sites write them their own way.
    const same = (v) => JSON.stringify([].concat(v).map((s) => flat(String(s))).sort());
    // A form read without its options still has a choice when the answer is one that the page lists.
    const choice = item && (f.options.length || (x && [].concat(item.value).every((v) => x.options.includes(String(v)))));
    if (item && item.by !== 'none' && choice && x && x.value !== undefined && x.value !== null && !blank(x.value) && same(x.value) !== same(item.value)) add(f, `must say ${item.value}, the page shows ${x.value}`);
    const named = (v) => flat(path.basename(String(v).replace(/\\/g, '/'))).replace(/[_ ]+/g, ' '); // as a site shows a file name
    if (item && item.value === '<resume>' && x && x.value && ![].concat(x.value).every((v) => named(v) === named(file))) add(f, `another file than ${file}`);
    if (item && item.value === '<letter>' && x && x.value && ![].concat(x.value).every((v) => named(v) === named(letter))) add(f, `another file than ${letter}`);
  }
  const fresh = more.filter((x) => x.required !== false && (x.value === undefined || x.value === null || blank(x.value)));
  for (const x of more) {
    if (fresh.includes(x)) { add(x, 'a required field that nobody answered'); problems.at(-1).fresh = true; }
    else if ((PRIVATE.test(x.label) || GUARDED.includes(x.kind)) && x.value !== undefined && x.value !== null && !blank(x.value)) add(x, 'must stay empty: clear it');
  }
  const shown = pairs.map(({ f, item, x }) => ({ label: f.label, ...(f.text ? { text: f.text } : {}), ...(f.parent ? { parent: f.parent } : {}), kind: item ? item.kind : f.kind, by: item ? item.by : 'none', ...(item && item.words ? { words: item.words } : {}), ...(item && item.posting ? { posting: item.posting } : {}), ...(item && item.gap ? { gap: item.gap } : {}), ...(item && item.own ? { own: true } : {}), ...(item && item.letter ? { letter: item.letter } : {}), ...(item && item.by !== 'none' && skipped(f, x) ? { notOffered: flat(x.notOffered) } : {}), value: x ? x.value ?? null : null, ...(item && item.by !== 'none' ? { answer: item.value } : {}) }));
  const onPage = Object.fromEntries(pairs.filter(({ item, x }) => item && item.by !== 'none' && x && x.value !== undefined && x.value !== null && !blank(x.value)).map(({ f, x }) => [f.id, x.value]));
  return { problems, fresh, onPage, fields: [...shown, ...more.map((x) => ({ label: x.label, by: 'the page', value: x.value ?? null }))] };
}

// ---- the resume file ----
export const shaFile = (file) => { try { return sha(fs.readFileSync(file)); } catch { return null; } };
export const resumeFile = (r) => path.join(home(), 'resume', r.name);
// The main resume, and one more for each kind of job that the person gave one for (`for`: their words). The writer picks it by the document.
export const resumes = (state) => [state.resume, ...(state.resumes || [])].filter(Boolean);
export const textFile = (r) => (r && r.for ? `${resumeFile(r)}.plain` : resumeText());
export const resumeOf = (state, job) => resumes(state).find((r) => r.sha === job.answers?.resume) || null;
// The browser takes a file only from the session's own folder, so each step gets a copy there, under the file's own name.
const stageRoot = () => path.join(process.env.CLAUDE_PROJECT_DIR || process.cwd(), '.everjobs-upload');
function staged(step, name) {
  const root = stageRoot();
  const st = fs.lstatSync(root, { throwIfNoEntry: false });
  if (st && !st.isDirectory()) throw new Refused('no_upload_folder', '.everjobs-upload in the working folder is not a folder.');
  const file = path.join(root, step, name);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(root, '.gitignore'), '*\n');
  return file;
}
export function stage(step, r) { const file = staged(step, r.name); fs.copyFileSync(resumeFile(r), file); return file; }
export function stageLetter(step, { name, letter }) { const file = staged(step, `${name.replace(/[\\/:]/g, ' ')} cover letter.txt`); fs.writeFileSync(file, letter, { mode: 0o600 }); return file; }
export const unstage = (file) => { if (file && path.basename(path.dirname(path.dirname(file))) === '.everjobs-upload') fs.rmSync(path.dirname(file), { recursive: true, force: true }); };
