import { normalizeQuestion } from './answers.mjs';
import { checkParts, hasParts, partsPhrase } from './parts.mjs';
import { isBound, isWork, sourceOf } from './sheet.mjs';
import { isProject, projectField, projectQuestion, projectReference, queueProject, withProject } from './projects.mjs';
import { applyOp, bump } from './store.mjs';

// The missing facts of every job prepared in a moment, merged into questions code builds: the same profile fact, or the same
// normalized label, is one question that names every job asking it. A question whose answer depends on its job (the right to work, pay,
// a referral, where the job was found) is never merged: each job asks its own, and the answer holds for that job only. So does a form's
// option picked for a saved fact that is not one of them (`perJob`). The one exception is the pay target when none is saved: one general
// question, asked once, whose answer is the target for every form that requires a pay (`PAY_QUESTION`). The model never writes a fact
// question list by hand.
const LIVE = ['shortlisted', 'prepared', 'apply_ready'];
// A card (one question-tool call) holds 4 pages; the rest come in the next card, right after.
export const CARD_PAGES = 4;
const NAMES_SHOWN = 3;
// A question that groups several forms names more of them: the person sees whom the answer covers.
const MERGED_NAMES_SHOWN = 8;
const DAY = 86400000;

// The groups: [{id, label, factKey, work, jobs: [{key, company, title, at, label, type, options, required}]}], from the sheets as they
// are.
export function collectFacts(state, { raw = false } = {}) {
  const groups = new Map();
  for (const job of Object.values(state.jobs)) {
    if (!LIVE.includes(job.status) || !job.sheet) continue;
    for (const u of job.sheet.unanswered || []) {
      if (u.ack || u.eeo || /^draft failed/.test(u.why || '')) continue;
      const form = (job.questions || []).find((x) => x.label === u.label) || {};
      // the pay target: one question for every form, so no job of its own and no form's options (a form's pay bucket is never the target)
      const target = u.factKey === 'salary_expectation';
      const options = target ? [] : (form.options || u.options || []).filter(Boolean);
      // A question with the form's own fixed options is a fact to ask, known or not; free writing is the writer's job.
      if (!u.factKey && !u.live && !u.ask && !options.length) continue;
      const work = isWork(job, { ...form, label: u.label });
      const bound = !target && isBound(job, { ...form, label: u.label });
      const id = u.project?.id || `${u.factKey ? `fact:${u.factKey}` : `q:${normalizeQuestion(u.label)}`}${bound ? `@${job.key}` : ''}`;
      // Group by the missing detail, keeping each field's own id for stale replies.
      const group = u.project ? u.project.key + ':' + u.project.missing : id;
      const g = groups.get(group) || { id, label: u.label, factKey: u.factKey || null, ...(u.project ? { project: u.project } : {}), ...(work ? { work } : {}), ...(bound ? { bound } : {}), jobs: [] };
      const parts = Array.isArray(form.parts) && form.parts.length ? form.parts : Array.isArray(u.parts) && u.parts.length ? u.parts : null;
      const at = [job.city, job.region].filter(Boolean).join(', ') || job.country || (job.remote ? 'Remote' : '');
      g.jobs.push({ key: job.key, ...(u.project ? { projectId: u.project.id } : {}), company: job.company, title: job.title, at, label: u.label, type: form.type || u.type || 'input_text', options, required: form.required !== false, ...(bound || u.perJob ? { perJob: true } : {}), ...(parts ? { parts } : {}) });
      groups.set(group, g);
    }
  }
  const list = [...groups.values()];
  return raw ? list : withMerges(list, state.factGroups);
}

// One question asked once. The model groups open questions by meaning (`J facts merge`): "Have you ever worked at Acme?" and "... at
// Beta?" are one question that names the companies. The group keeps each job's own question text, so code saves the person's answer for
// exactly those questions. A job named in `except` stays asked on its own.
function withMerges(list, fg = {}) {
  const merges = Object.entries(fg.merges || {});
  if (!merges.length) return list;
  const byId = new Map(list.map((g) => [g.id, g]));
  const used = new Set();
  const merged = [];
  const apart = [];
  for (const [id, m] of merges) {
    const parts = (m.ids || []).map((x) => byId.get(x)).filter(Boolean);
    const out = new Set(m.except || []);
    const jobs = parts.flatMap((p) => p.jobs.filter((j) => !out.has(j.key)));
    for (const p of parts) {
      used.add(p.id);
      const left = p.jobs.filter((j) => out.has(j.key));
      if (left.length) apart.push({ ...p, jobs: left });
    }
    if (jobs.length) merged.push({ id, label: m.label, factKey: null, merged: true, jobs });
  }
  return [...merged, ...list.filter((g) => !used.has(g.id)), ...apart];
}

// The open questions the model has not looked at yet: a typed or chosen question of the form with no fact name and no job of its own.
const groupable = (g) => g.id.startsWith('q:') && !g.id.includes('@') && !g.bound && !g.factKey;
export function openToGroup(state) {
  const fg = state.factGroups || {};
  const inMerge = new Set(Object.values(fg.merges || {}).flatMap((m) => m.ids || []));
  const seen = new Set(fg.considered || []);
  return collectFacts(state, { raw: true }).filter((g) => groupable(g) && !inMerge.has(g.id) && !seen.has(g.id));
}

// Saves the model's grouping: [{label, ids: [...]}, ...]. Every id must be a question that is open now and not yet grouped. Every open
// question is then marked as looked at, so a question it left out is asked on its own. `[]` means none of them ask the same thing.
export function mergeFacts(state, list) {
  if (!Array.isArray(list)) throw new Error('merge takes a list: [{"label": "<one question for all>", "ids": ["q:...", "q:..."]}]');
  const open = new Map(openToGroup(state).map((g) => [g.id, g]));
  const fg = (state.factGroups ||= { considered: [], merges: {} });
  const taken = new Set();
  const made = [];
  for (const m of list) {
    const label = String((m && m.label) || '').trim();
    const ids = Array.isArray(m && m.ids) ? [...new Set(m.ids)] : [];
    if (!label || ids.length < 2) throw new Error('each group needs a label (one question for all) and 2 or more ids');
    for (const id of ids) {
      if (!open.has(id)) throw new Error(`not an open question that can be grouped: ${id}; run J ask facts again`);
      if (taken.has(id)) throw new Error(`in two groups: ${id}`);
      taken.add(id);
    }
    const id = `m:${normalizeQuestion(label)}`;
    if (fg.merges[id] || made.includes(id)) throw new Error(`a group has this label already: ${label}`);
    made.push(id);
    fg.merges[id] = { label, ids, except: [] };
  }
  // A question that is no longer open is forgotten, so the same question on a later form is looked at again.
  const now = new Set(collectFacts(state, { raw: true }).map((g) => g.id));
  fg.considered = [...new Set([...(fg.considered || []), ...open.keys()])].filter((id) => now.has(id));
  for (const [id, m] of Object.entries(fg.merges)) if (!m.ids.some((x) => now.has(x))) delete fg.merges[id];
  return made.map((id) => ({ id, label: fg.merges[id].label, questions: fg.merges[id].ids.length }));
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
const namesOf = (jobs, shown = NAMES_SHOWN) => { const c = companiesOf(jobs); return c.length <= shown ? listWords(c) : `${c.slice(0, shown).join(', ')} and ${c.length - shown} more`; };
const asks = (jobs, shown) => `${namesOf(jobs, shown)} ask${companiesOf(jobs).length === 1 ? 's' : ''}.`;
// One answer for every job, or one for each job ({key: answer}) when the jobs differ (a date field takes a date, a text field the words).
const eachJob = (jobs, f) => { const v = Object.fromEntries(jobs.map((j) => [j.key, f(j)])); const all = [...new Set(Object.values(v))]; return all.length === 1 ? all[0] : v; };

// Each page's short name (the tab) and, for the facts every form asks the same way, the question in plain words.
const HEADERS = { first_name: 'First name', last_name: 'Last name', full_name: 'Name', email: 'Email', phone: 'Phone', linkedin: 'LinkedIn', github: 'GitHub', website: 'Website', current_company: 'Company', location: 'Location', salary_expectation: 'Pay', current_title: 'Job title', school: 'School', start_date: 'Start date', notice_period: 'Notice', student_status: 'Student' };
// The pay target, asked once when none is saved: it names no job, and the answer is saved as the target (`salary_expectation`).
export const PAY_QUESTION = 'What yearly pay should I put on forms that require one? Give one amount with its currency. I\'ll use it on every form, and leave the pay blank where it\'s optional.';
const ASKS = { start_date: 'When can you start?', notice_period: 'How much notice do you need to give?', salary_expectation: PAY_QUESTION };
// Working now, from the resume: a role that runs to the present ("2022 - Present").
export const workingNow = (resume = '', facts = {}) => Boolean(facts.current_company) || /\b(?:19|20)\d{2}\s*(?:-|\u2013|\u2014|to)\s*(?:present|current|now|today)\b/i.test(String(resume));

// The likely answers to a typed question, most likely first, from the resume (working now or not). Each is {label, description, value,
// fact}: `value` is what each form gets, one text or one per job; `fact` is what is kept for later forms.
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
    const reuse = g.work ? `For ${namesOf(g.jobs)} only: the job's place matters.` : g.bound || g.jobs.some((j) => j.perJob) ? `For ${namesOf(g.jobs)} only.` : 'Saved for later forms that ask this.';
    const answers = fixed ? fixed.map((o) => ({ label: clip(o, 60), description: reuse, value: o })) : likelyAnswers(g, opts);
    const whose = g.jobs.length > 1 ? 'these jobs' : namesOf(g.jobs);
    if (answers.length < 2) answers.push({ label: 'Not now', description: `${namesOf(g.jobs)} wait${companiesOf(g.jobs).length === 1 ? 's' : ''} for this answer. Tell me anytime.`, value: null });
    if (answers.length < 2 || (fixed && answers.length < 4)) answers.push({ label: g.jobs.length > 1 ? 'Skip these jobs' : clip(`Skip ${whose}`, 60), description: `Don't apply to ${whose}.`, skip: true });
    // A date, or a field made of several controls, says what to type when no likely answer fits it.
    const dated = g.jobs.find((j) => j.parts) || g.jobs.find((j) => hasParts(j));
    const typeHint = dated && !likelyAnswers(g, opts).length ? ` Give ${dated.parts ? partsPhrase(dated.parts) : 'a date'}.` : '';
    const header = g.factKey && HEADERS[g.factKey] ? HEADERS[g.factKey] : g.work ? clip(companiesOf(g.jobs)[0] || 'Work', 12) : (others += 1) > 1 ? `Question ${others}` : 'Question';
    const lead = g.project ? projectQuestion(g.project) : (g.factKey && ASKS[g.factKey]) || (/[?.:!]$/.test(String(g.label).trim()) ? String(g.label).trim() : `${String(g.label).trim()}?`);
    const who = g.factKey === 'salary_expectation' ? '' : ` ${g.work ? `${namesOf(g.jobs)} asks${g.jobs[0].at ? `, for its job in ${g.jobs[0].at}` : ''}.` : asks(g.jobs, g.merged ? MERGED_NAMES_SHOWN : NAMES_SHOWN)}`;
    const question = clip(`${lead}${who}${typeHint}`, 280);
    const values = Object.fromEntries(answers.filter((a) => !a.skip && a.value !== null && a.value !== a.label).map((a) => [a.label, a.value]));
    const facts = Object.fromEntries(answers.filter((a) => a.fact !== undefined && a.fact !== a.value).map((a) => [a.label, a.fact]));
    pages.push({
      id: g.id,
      ...(g.merged ? { covers: companiesOf(g.jobs) } : {}),
      question: { header, question, multiSelect: false, options: answers.map((a) => ({ label: a.label, description: a.description })) },
      plan: { label: g.label, factKey: g.factKey, ...(g.project ? { project: g.project } : {}), ...(g.work ? { work: true } : {}), ...(g.merged ? { merged: true } : {}), jobs: g.jobs, ...(Object.keys(values).length ? { values } : {}), ...(Object.keys(facts).length ? { facts } : {}), ...(answers.some((a) => a.skip) ? { skipLabel: answers.find((a) => a.skip).label } : {}), ...(answers.some((a) => a.value === null && !a.skip) ? { laterLabel: 'Not now' } : {}) },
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
    cards.push({ questions, ids: part.map((p) => p.id), ...(part.some((p) => p.covers) ? { covers: part.map((p) => p.covers || null) } : {}) });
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

// A reply to a project question and a correction to a visible draft use the same
// rewrite. A correction identifies the exact job and field. A fact reply uses
// the still-open question, including the id of the project the person saw.
export function recordProjectReply(state, profile, id, value, flags, reviewing = false) {
  const plan = !reviewing && state.factPlan?.[id];
  const targets = reviewing ? [{ key: id, label: flags.label }] : (plan?.jobs || []).filter((t) =>
    (flags.job === undefined || t.key === flags.job) && (flags.label === undefined || t.label === flags.label));
  if (!targets.length || (targets.length > 1 && (flags.once || !plan.project))) {
    throw new Error('Select the exact field with --job <job> and --label <field>. Run J ask facts for the current questions.');
  }
  const ref = flags.project ?? plan?.project?.key;
  const existing = projectReference(ref, profile) ||
    (ref === plan?.project?.key && projectReference(plan?.project?.name, profile));
  const key = existing?.key ?? ref;
  if (!isProject(key)) throw new Error('Use --project with a project_<short_name> key or an exact resume title.');
  if (flags.once && flags.replace) throw new Error('A one-time detail cannot replace a saved fact.');
  if (flags.reuse && (value || flags.once || flags.replace || !existing)) throw new Error('Use --reuse alone with an existing project.');
  const next = flags.once || flags.reuse ? profile : withProject(profile, key, value, { replace: flags.replace });
  for (const target of targets) {
    const job = state.jobs[target.key];
    const q = job?.questions?.find((x) => x.label === target.label);
    const open = job?.sheet?.unanswered?.find((u) => u.label === target.label);
    const isDraft = job?.sheet?.fields?.some((f) => f.label === target.label && f.tag === 'new_writing');
    const waiting = open?.ask && !open.live && job.drafts?.[target.label] === null && open.project?.id === target.projectId;
    if (!job || !['prepared', 'apply_ready'].includes(job.status) || job.inFlight || job.mayAt || job.fillReady ||
        !projectField(q) || sourceOf(job, q)?.source !== 'none' || !(reviewing ? isDraft : waiting)) {
      throw new Error('Expected a pending free-text question or a current draft. Check the sheet again.');
    }
    if (job.status === 'apply_ready') applyOp(state, { op: 'transition', key: job.key, to: 'prepared' });
    job.drafts[q.label] = null;
    queueProject(job, q.label, key, flags.once ? value : null);
    delete state.approvals[job.key];
    job.approvalShown = job.submitNow = null;
    bump(job);
  }
  if (!reviewing) delete state.factPlan[id];
  state.answerV = (state.answerV || 0) + 1;
  return { profile: next, key, targets };
}

// Records one answer for the merged question: the profile fact (when it is one) and each job's own question as an earlier answer (for
// that job only, when its answer depends on the job), then the sheets are rebuilt. A form whose own options do not hold the answer is named: its
// browser step maps it, it is never guessed.
export function applyFactAnswer(state, profile, plan, id, given, addAnswer, givenParts = null) {
  const g = plan[id];
  if (!g) throw new Error(`no such question: ${id}; run J ask facts again`);
  const needsMapping = [];
  // The pay target is saved as the fact only (factValueOf): each form takes it from there, and no form keeps a copy as its own answer.
  if (g.factKey === 'salary_expectation') return { jobs: g.jobs.map((j) => j.key), needsMapping, factKey: g.factKey };
  // A likely answer the page showed is saved as its value (one per job when the jobs differ); anything else as the person said it.
  const mapped = (g.values || {})[given];
  for (const j of g.jobs) {
    const value = mapped === undefined ? given : typeof mapped === 'object' ? mapped[j.key] : mapped;
    // A typed answer is matched to the form's full list by the exact normalization; one that matches no option is never guessed.
    if (j.parts) {
      // A field made of several controls: the model gives each part as one of its own options (--parts), and code checks that and records it
      // as the form spells it. With no parts, or a value that is no option, the job goes to its form's own mapping, never a guess.
      const pv = checkParts(j.parts, givenParts);
      if (!pv) { needsMapping.push(j.key); continue; }
      // the parts are this form's own spelling of the answer: they fill this form only
      addAnswer({ question: j.label, answer: pv.map((p) => p.value).join(' '), how: 'typed', source: j.key, type: j.type, options: null, parts: pv, perJob: true });
      continue;
    }
    const mine = j.options.length ? j.options.find((o) => o === value) || j.options.find((o) => norm(o) === norm(value)) : value;
    if (!mine) { needsMapping.push(j.key); continue; }
    addAnswer({ question: j.label, answer: mine, how: 'typed', source: j.key, type: j.type, options: j.options.length ? j.options : null, perJob: Boolean(j.perJob) || typeof mapped === 'object' });
  }
  return { jobs: g.jobs.map((j) => j.key), needsMapping, factKey: g.factKey };
}
// The value kept as the profile fact for an answer: a likely answer's own fact, else the answer as given.
export function factValueOf(g, given) {
  if (g.facts && Object.prototype.hasOwnProperty.call(g.facts, given)) return g.facts[given];
  const mapped = (g.values || {})[given];
  return mapped === undefined ? given : typeof mapped === 'object' ? null : mapped;
}
