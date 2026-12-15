import { normalizeQuestion } from './answers.mjs';
import { hasParts, matchParts, partsPhrase } from './parts.mjs';
import { isWork } from './sheet.mjs';
import { payShort } from './joblines.mjs';

// The missing facts of every job prepared in a moment, merged into questions code builds: the same profile fact, or the same
// normalized label, is one question that names every job asking it. A work question (the right to work, a visa, relocation) is never
// merged: its answer depends on the job's place, so each job asks its own. The model never writes a fact question list by hand.
const LIVE = ['shortlisted', 'prepared', 'apply_ready'];
// A card (one question-tool call) holds 4 pages; the rest come in the next card, right after.
export const CARD_PAGES = 4;
const NAMES_SHOWN = 3;
const DAY = 86400000;

// The groups: [{id, label, factKey, work, jobs: [{key, company, title, at, label, type, options, required}]}], from the sheets as they
// are.
export function collectFacts(state) {
  const groups = new Map();
  for (const job of Object.values(state.jobs)) {
    if (!LIVE.includes(job.status) || !job.sheet) continue;
    for (const u of job.sheet.unanswered || []) {
      if (u.ack || u.eeo || /^draft failed/.test(u.why || '')) continue;
      const form = (job.questions || []).find((x) => x.label === u.label) || {};
      const options = (form.options || u.options || []).filter(Boolean);
      // A question with the form's own fixed options is a fact to ask, known or not; free writing is the writer's job.
      if (!u.factKey && !u.live && !u.ask && !options.length) continue;
      const work = isWork(job, { ...form, label: u.label });
      const id = `${u.factKey ? `fact:${u.factKey}` : `q:${normalizeQuestion(u.label)}`}${work ? `@${job.key}` : ''}`;
      const g = groups.get(id) || { id, label: u.label, factKey: u.factKey || null, ...(work ? { work } : {}), jobs: [] };
      const parts = Array.isArray(form.parts) && form.parts.length ? form.parts : Array.isArray(u.parts) && u.parts.length ? u.parts : null;
      const at = [job.city, job.region].filter(Boolean).join(', ') || job.country || (job.remote ? 'Remote' : '');
      g.jobs.push({ key: job.key, company: job.company, title: job.title, at, label: u.label, type: form.type || u.type || 'input_text', options, required: form.required !== false, ...(parts ? { parts } : {}), ...(job.salary ? { salary: job.salary } : {}) });
      groups.set(id, g);
    }
  }
  return [...groups.values()];
}

const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const covers = (list, shown) => shown.every((o) => list.includes(o));

// Forms with different option lists for one question: one list is shown (the most common, else the one a required field uses), and a
// form whose options do not hold that list's answers is asked on its own, never guessed.
export function splitByOptions(group) {
  const withOpts = group.jobs.filter((j) => j.options.length);
  if (!withOpts.length) return [group];
  const counts = new Map();
  for (const j of withOpts) { const k = JSON.stringify([...j.options].sort()); counts.set(k, { n: (counts.get(k) ? counts.get(k).n : 0) + 1, job: counts.get(k) ? counts.get(k).job : j, req: (counts.get(k) ? counts.get(k).req : false) || j.required, list: j.options }); }
  const best = [...counts.values()].sort((a, b) => b.n - a.n || Number(b.req) - Number(a.req))[0];
  const shown = best.list;
  const fit = group.jobs.filter((j) => j.options.length && covers(j.options, shown));
  const rest = group.jobs.filter((j) => !fit.includes(j));
  const first = { ...group, shown, jobs: fit };
  if (!rest.length) return [first];
  const others = splitByOptions({ ...group, id: `${group.id}#${2}`, jobs: rest });
  return [first, ...others.map((g, i) => ({ ...g, id: `${group.id}#${i + 2}` }))];
}

// The options the question tool shows (at most 4 and its own free-text field, which a typed answer uses): 2 or 3 as they are, 4 as they
// are, 5 or more the first 3 in the form's order plus the form's decline option when it has one, else the 4th. A form option named
// "Other" is never one of them.
const norm = (o) => normalizeQuestion(o);
const DECLINE = /^(prefer not to (say|answer|disclose|state)|decline( to (answer|state|say|self.?identify|disclose))?|i (do not|don'?t) wish to (answer|disclose|state|say)|i choose not to .*)$/;
export const isDecline = (o) => DECLINE.test(norm(o));
export function toolOptions(opts) {
  const list = opts.filter((o) => norm(o) !== 'other');
  if (list.length <= 4) return list;
  const decline = list.find(isDecline);
  const first = list.filter((o) => o !== decline).slice(0, decline ? 3 : 4);
  return decline ? [...first, decline] : first;
}

const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 3)}...` : String(s));
const listWords = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
// Who asks, by company: "OpenAI asks.", "Jane Street and OpenAI ask.", "A, B, C and 2 more ask.".
const companiesOf = (jobs) => [...new Set(jobs.map((j) => j.company).filter(Boolean))];
const namesOf = (jobs) => { const c = companiesOf(jobs); return c.length <= NAMES_SHOWN ? listWords(c) : `${c.slice(0, NAMES_SHOWN).join(', ')} and ${c.length - NAMES_SHOWN} more`; };
const asks = (jobs) => `${namesOf(jobs)} ask${companiesOf(jobs).length === 1 ? 's' : ''}.`;
// One answer for every job, or one for each job ({key: answer}) when the jobs differ (a date field takes a date, a text field the words).
const eachJob = (jobs, f) => { const v = Object.fromEntries(jobs.map((j) => [j.key, f(j)])); const all = [...new Set(Object.values(v))]; return all.length === 1 ? all[0] : v; };

// Each page's short name (the tab) and, for the facts every form asks the same way, the question in plain words.
const HEADERS = { first_name: 'First name', last_name: 'Last name', full_name: 'Name', email: 'Email', phone: 'Phone', linkedin: 'LinkedIn', github: 'GitHub', website: 'Website', current_company: 'Company', location: 'Location', salary_expectation: 'Pay', current_title: 'Job title', school: 'School', start_date: 'Start date', notice_period: 'Notice', student_status: 'Student' };
const ASKS = { start_date: 'When can you start?', notice_period: 'How much notice do you need to give?', salary_expectation: 'What pay should I give?' };
// Working now, from the resume: a role that runs to the present ("2022 - Present").
export const workingNow = (resume = '', facts = {}) => Boolean(facts.current_company) || /\b(?:19|20)\d{2}\s*(?:-|\u2013|\u2014|to)\s*(?:present|current|now|today)\b/i.test(String(resume));

// The likely answers to a typed question, most likely first, from the resume (working now or not) and the jobs (their posted pay). Each
// is {label, description, value, fact}: `value` is what each form gets, one text or one per job; `fact` is what is kept for later forms
// (none for a job's own pay range).
function likelyAnswers(g, { working = false, now = Date.now() } = {}) {
  if (g.factKey === 'start_date') {
    const dateIn = (days) => new Date(now + days * DAY).toISOString().slice(0, 10);
    const opt = (label, days, description) => ({ label, description, value: eachJob(g.jobs, (j) => (hasParts(j) ? dateIn(days) : label)), fact: label });
    const soon = opt('In 2 weeks', 14, working ? 'You are working now, so two weeks\' notice.' : 'Two weeks from today.');
    const free = opt('Right away', 0, working ? 'As soon as they want you.' : 'You are free to start now.');
    const later = opt('In a month', 30, 'About a month from today.');
    return working ? [soon, free, later] : [free, soon, later];
  }
  if (g.factKey === 'notice_period') {
    const two = { label: '2 weeks', description: working ? 'You are working now, so the usual two weeks.' : 'The usual two weeks.', value: '2 weeks', fact: '2 weeks' };
    const none = { label: 'None', description: working ? 'You can leave right away.' : 'You are free to start now.', value: 'None', fact: 'None' };
    return [...(working ? [two, none] : [none, two]), { label: '1 month', description: 'A month\'s notice.', value: '1 month', fact: '1 month' }];
  }
  if (g.factKey === 'salary_expectation') {
    const ranges = g.jobs.map((j) => payShort(j.salary));
    if (!ranges.every(Boolean)) return [];
    return g.jobs.length === 1
      ? [{ label: `The job's range, ${ranges[0]}`, description: 'The pay the posting gives.', value: ranges[0], fact: null }]
      : [{ label: 'Each job\'s own range', description: g.jobs.map((j, i) => `${j.company}: ${ranges[i]}`).join('; '), value: eachJob(g.jobs, (j) => payShort(j.salary)), fact: null }];
  }
  return [];
}

// The pages for the missing answers: one page per merged question, naming the companies that ask it. A question with the form's own
// options shows them word for word (at most 4, then "Skip" when there is room); a typed one shows the likely answers first. A page with
// fewer than 2 answers gets "Not now" (the jobs wait) and "Skip" (they are not applied to). The person can always type an answer of their own. `plan` holds, for
// each page, what `J facts answer` and `J facts skip` need, with each answer's saved value when it differs from its label.
export function factPages(groups, opts = {}) {
  const split = groups.flatMap(splitByOptions);
  const pages = [];
  let others = 0;
  for (const g of split) {
    const fixed = g.shown && g.shown.length >= 2 ? toolOptions(g.shown) : null;
    const reuse = g.work ? `For ${namesOf(g.jobs)} only: the job's place matters.` : 'Saved for later forms that ask this.';
    const answers = fixed ? fixed.map((o) => ({ label: clip(o, 60), description: reuse, value: o })) : likelyAnswers(g, opts);
    const whose = g.jobs.length > 1 ? 'these jobs' : namesOf(g.jobs);
    if (answers.length < 2) answers.push({ label: 'Not now', description: `${namesOf(g.jobs)} wait${companiesOf(g.jobs).length === 1 ? 's' : ''} for this answer. Tell me anytime.`, value: null });
    if (answers.length < 2 || (fixed && answers.length < 4)) answers.push({ label: g.jobs.length > 1 ? 'Skip these jobs' : clip(`Skip ${whose}`, 60), description: `Don't apply to ${whose}.`, skip: true });
    // A date, or a field made of several controls, says what to type when no likely answer fits it.
    const dated = g.jobs.find((j) => j.parts) || g.jobs.find((j) => hasParts(j));
    const typeHint = dated && !likelyAnswers(g, opts).length ? ` Give ${dated.parts ? partsPhrase(dated.parts) : 'a date'}.` : '';
    const header = g.factKey && HEADERS[g.factKey] ? HEADERS[g.factKey] : g.work ? clip(companiesOf(g.jobs)[0] || 'Work', 12) : (others += 1) > 1 ? `Question ${others}` : 'Question';
    const lead = (g.factKey && ASKS[g.factKey]) || (/[?.:!]$/.test(String(g.label).trim()) ? String(g.label).trim() : `${String(g.label).trim()}?`);
    const question = clip(`${lead} ${g.work ? `${namesOf(g.jobs)} asks${g.jobs[0].at ? `, for its job in ${g.jobs[0].at}` : ''}.` : asks(g.jobs)}${typeHint}`, 280);
    const values = Object.fromEntries(answers.filter((a) => !a.skip && a.value !== null && a.value !== a.label).map((a) => [a.label, a.value]));
    const facts = Object.fromEntries(answers.filter((a) => a.fact !== undefined && a.fact !== a.value).map((a) => [a.label, a.fact]));
    pages.push({
      id: g.id,
      question: { header, question, multiSelect: false, options: answers.map((a) => ({ label: a.label, description: a.description })) },
      plan: { label: g.label, factKey: g.factKey, ...(g.work ? { work: true } : {}), jobs: g.jobs, ...(Object.keys(values).length ? { values } : {}), ...(Object.keys(facts).length ? { facts } : {}), ...(answers.some((a) => a.skip) ? { skipLabel: answers.find((a) => a.skip).label } : {}), ...(answers.some((a) => a.value === null && !a.skip) ? { laterLabel: 'Not now' } : {}) },
    });
  }
  return pages;
}

// The Referrals page: the companies of the jobs being got ready, at most 3 a page with "None of them", and several picks allowed. The
// person can also type companies with who can refer them. `sends` is false when the person sends nothing through the skill (they fill or
// open the forms themselves): a referral is then noted beside the job, never waited for.
export function referralPages(companies, { sends = true } = {}) {
  const pages = [];
  for (let i = 0; i < companies.length; i += 3) {
    const part = companies.slice(i, i + 3);
    pages.push({
      id: 'referral',
      question: { header: pages.length ? `Referrals ${pages.length + 1}` : 'Referrals', question: `Can you get a referral at any of these? A referral often helps most. ${sends ? 'I\'ll wait for it before I send that one.' : 'I\'ll note it next to that job.'} Or type the companies, with who can refer you.`, multiSelect: true, options: [...part.map((c) => ({ label: clip(c, 60), description: `Someone at ${clip(c, 60)} can refer you.` })), { label: 'None of them', description: 'No referral at these companies.' }] },
      companies: part,
    });
  }
  return pages;
}

// The pages in cards of at most 4, in the order given. Two pages of one card never share a tab name: the second gets a number.
export const cardsOf = (pages) => {
  const cards = [];
  for (let i = 0; i < pages.length; i += CARD_PAGES) {
    const part = pages.slice(i, i + CARD_PAGES);
    const seen = new Map();
    const questions = part.map((p) => {
      const n = (seen.get(p.question.header) || 0) + 1;
      seen.set(p.question.header, n);
      return n === 1 ? p.question : { ...p.question, header: `${clip(p.question.header, 9)} ${n}` };
    });
    cards.push({ questions, ids: part.map((p) => p.id) });
  }
  return cards;
};

// The pages the question tool can show, and the ones set aside with the reason: one page that cannot be shown never blocks the others.
export function splitShowable(pages, validate) {
  const shown = [];
  const setAside = [];
  for (const p of pages) {
    const bad = validate(p);
    if (bad.length) setAside.push({ id: p.id, question: p.question.question, why: bad.join('; '), jobs: ((p.plan || {}).jobs || []).map((x) => x.key) });
    else shown.push(p);
  }
  return { shown, setAside };
}

// How many questions wait, for the push: no mutation, the sheets as they are.
export const waitingFactCount = (state) => collectFacts(state).flatMap(splitByOptions).length;

// Records one answer for the merged question: the profile fact (when it is one) and each job's own question as an earlier answer (for
// that job only, for a work question), then the sheets are rebuilt. A form whose own options do not hold the answer is named: its
// browser step maps it, it is never guessed.
export function applyFactAnswer(state, profile, plan, id, given, addAnswer) {
  const g = plan[id];
  if (!g) throw new Error(`no such question: ${id}; run J ask facts again`);
  const needsMapping = [];
  // A likely answer the page showed is saved as its value (one per job when the jobs differ); anything else as the person said it.
  const mapped = (g.values || {})[given];
  for (const j of g.jobs) {
    const value = mapped === undefined ? given : typeof mapped === 'object' ? mapped[j.key] : mapped;
    // A typed answer is matched to the form's full list by the exact normalization; one that matches no option is never guessed.
    if (j.parts) {
      // A field made of several controls: each part is matched to its own options and recorded as the form spells it; a part code cannot
      // match sends the job to its form's own mapping, never a guess.
      const pv = matchParts(j.parts, value);
      if (!pv) { needsMapping.push(j.key); continue; }
      addAnswer({ question: j.label, answer: pv.map((p) => p.value).join(' '), how: 'typed', source: j.key, type: j.type, options: null, parts: pv, perJob: Boolean(g.work) || typeof mapped === 'object' });
      continue;
    }
    const mine = j.options.length ? j.options.find((o) => o === value) || j.options.find((o) => norm(o) === norm(value)) : value;
    if (!mine) { needsMapping.push(j.key); continue; }
    addAnswer({ question: j.label, answer: mine, how: 'typed', source: j.key, type: j.type, options: j.options.length ? j.options : null, perJob: Boolean(g.work) || typeof mapped === 'object' });
  }
  return { jobs: g.jobs.map((j) => j.key), needsMapping, factKey: g.factKey };
}
// The value kept as the profile fact for an answer: a likely answer's own fact (none for a job's pay range), else the answer as given.
export function factValueOf(g, given) {
  if (g.facts && Object.prototype.hasOwnProperty.call(g.facts, given)) return g.facts[given];
  const mapped = (g.values || {})[given];
  return mapped === undefined ? given : typeof mapped === 'object' ? null : mapped;
}
