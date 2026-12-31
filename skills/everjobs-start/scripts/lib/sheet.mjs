import { canonical, loadOverlay, ruleValue } from './overlay.mjs';
import { missingFromResume } from './personal.mjs';
import { isFillOnly } from './fillonly.mjs';
import { eeoTextOf, placesOf, remoteOf } from './profile.mjs';
import { sha } from './dedupe.mjs';
import { recordOf } from './referral.mjs';
import { fieldsOf, forget, keepField, labelKey, matchField, reworded, unclearLabels, wholeFields, withIds } from './fields.mjs';
import { ownAnswer } from './answers.mjs';
import { checkParts, hasParts } from './parts.mjs';
import { allows } from './modes.mjs';
import { noteOf } from './prefs.mjs';

// A box that can bind the person: terms, a consent, an attestation. What kind it is, is the model's call ("attest", "legal" or "ai_use": the
// writer's, or the helper's that read the live form). A legal acknowledgment needs the person's own yes, or termsTick's. An attestation (the application's own information is true, accurate or complete) is
// covered by the approval in the submit modes; in fill-only (the mode, the job's switch or a fill_only rule), which has no per-job yes,
// it is asked with the acknowledgments, because the person may submit later, or from the phone, without rereading.
export const ACK_KINDS = ['attest', 'legal'];
const ackKindOf = (is) => (ACK_KINDS.includes(is) ? is : null);
// Fill-only as the person set it for this job (fillonly.mjs). "Submit it now" does not lift it here: the attestation was asked before
// that fill, and a lift tied to the sheet's hash must not decide what goes on the sheet.
const attestAsked = (job, profile, overlay) => isFillOnly({ ...job, submitNow: null }, overlay, profile);
// The form showed that it requires this field. A field with no seen mark (unknownIsRequired) still needs an answer before the fill, but
// nothing is ticked or put there on the ground that the form requires it.
const seenRequired = (q) => q.required === true && !q.requiredUnknown;
// Send automatically's terms permission, the one rule for a legal box the person has not answered: true ticks a box the form requires,
// false leaves an optional one (marketing emails, keeping their data) empty, null (off, a fill-only job, or a mark nobody saw) leaves it to
// the person.
// A box the person declined (`J agree --decline`) is never ticked by the setting: their own answer comes first.
const termsTick = (job, profile, overlay, f) => (allows(profile, 'terms') && !attestAsked(job, profile, overlay) && !((job.declined || {})[f.id]) && !f.requiredUnknown ? seenRequired(f) : null);
// The value an acknowledgment takes: a checkbox is ticked; a list of one or two options takes the one that agrees, as the writer named it
// (`agree`). Both only after the same yes. `decline` is the form's other option ("No"), if any. Null for any other field: a question with an
// answer of its own.
export function ackOf(q) {
  if (/check|boolean|bool/i.test(q.type || 'checkbox')) return { value: 'checked', decline: null };
  const opts = (q.options || []).filter(Boolean);
  const yes = /select/i.test(q.type) && opts.length <= 2 ? (opts.length === 1 ? opts[0] : optionOf(q, q.agree)) : null;
  return yes ? { value: yes, decline: opts.find((o) => o !== yes) || null } : null;
}
// A box that says the person did not use AI ("ai_use", the writer's reading, or the live read's `kind`). Only the person's own choice
// decides it (`J rules add --effect ai_use --value always|never`): "always" takes the form's own agreeing option. "never" takes the
// form's own decline ("No") on a required field that has one; a required box with no decline is not sent (the person can apply there
// themselves). An optional one stays blank, with "never" or no choice yet. With no choice yet, a required one asks the person once. A
// yes for one job (`J agree`), the approval and the terms setting never tick it.
export const AI_USE = 'ai_use';
const AI_USE_WHY = 'the person has not said whether to tick a box that says they did not use AI';
function aiUseOf(q, ack, overlay) {
  const said = ruleValue(overlay, AI_USE);
  if (said === 'always') return { value: ack.value };
  if (q.required !== true) return {};
  if (said === 'never' && ack.decline) return { value: ack.decline };
  return said ? { hold: true } : { ask: true };
}

// ---- the form as the writer filled it out ------------------------------------------------------------------------------
// The round's writer call reads each form once, with everything the person said, and gives every field its answer and where that comes from
// (writing.mjs FORM_RULE). It is saved as it came (`job.form`, by field id), and code picks nothing again: it copies a saved fact into the
// field that asks for it, holds what needs the person's yes, and asks what the writer could not settle.
export const FACT_KEYS = ['first_name', 'last_name', 'full_name', 'email', 'phone', 'linkedin', 'github', 'website', 'current_company', 'location', 'current_title', 'school', 'start_date', 'notice_period', 'student_status'];
// The pay the person wants in this job.
export const WANTED_PAY = 'wanted_pay';
// What the writer can say a field is.
export const KINDS = [...FACT_KEYS, 'resume', 'referral', 'heard_about', WANTED_PAY, ...ACK_KINDS, AI_USE];
// Greenhouse's own field names for its standard fields (the questions API's fields[].name) name the fact exactly.
const GREENHOUSE_FIELDS = { first_name: 'first_name', last_name: 'last_name', email: 'email', phone: 'phone', resume: 'resume' };
export const isFile = (q) => /file/i.test(String(q.type || ''));
const same = (a, b) => String(a).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() === String(b).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
// A question that takes more than one of its options.
export const several = (q) => q.type === 'multi_value_multi_select';
// The form's own option that says this, as the form spells it. A question that takes several gets a list, and every one must be there.
export const optionOf = (q, said) => {
  const picks = [].concat(said).map((x) => (q.options || []).find((o) => o && same(o, x)));
  return picks.length && picks.every(Boolean) && (picks.length === 1 || several(q)) ? picks.join(', ') : undefined;
};

// What a field asks for: a Greenhouse standard field says so itself, any other one is the writer's call.
export const kindOf = (job, q) => GREENHOUSE_FIELDS[q.ghField] || ((job?.form || {})[q.id] || {}).is || null;

// The job's place as the writer and the person read it: the office the reader picked for them, else every place the board lists (else the city
// and region), the country, remote.
export const placeText = (job) => job.office || [job.rawLocation || [job.city, job.region].filter(Boolean).join(', '), job.country, job.remote ? 'remote' : null].filter(Boolean).join(', ');

// Where the skill found the job, from the URLs and the record it keeps (a fact): the writer's answer to "where did you hear about us".
export function recordedSource(job) {
  const from = String(job.fromPost || job.sourceUrl || '');
  if (/(^|\/\/)(www\.)?(x|twitter)\.com\//i.test(from)) return 'x';
  if (job.via === 'hn' || /ycombinator\.com|hacker-?news/i.test(from)) return 'hn';
  if (/linkedin\.com/i.test(from)) return 'linkedin';
  if (job.via === 'routed' || job.via === 'web') return 'posting';
  return 'employer';
}
const PHRASE = { linkedin: 'LinkedIn', x: 'X', hn: 'Hacker News', posting: 'Job board' };
export function heardPhrase(job) {
  const src = recordedSource(job);
  if (src !== 'employer') return PHRASE[src];
  const sys = job.employerPosting && job.employerPosting.system;
  return sys && sys !== 'employer_site' ? `${sys[0].toUpperCase()}${sys.slice(1).replace(/_/g, ' ')} job board` : 'Company careers page';
}
export const referrerOf = (job, profile) => { const rec = recordOf(profile, job.company) || {}; return rec.referrer && ['pending', 'in'].includes(rec.status) ? rec.referrer : null; };
// What the person said about themselves, whole, as the writer reads it: every saved fact, and where they look for work. The sites they have an
// account on are no answer.
export function factsOf(profile = {}) {
  const { account, ...facts } = { ...profile.facts, ...missingFromResume(profile) };
  return { ...facts, looks_for_work_in: placesOf(profile), takes_remote: remoteOf(profile) };
}
// What a filled-out form rests on, one short mark for each thing the writer was shown: the job as posted, its office, where it was found, who
// refers the person, and what the person said (the note, the resume, their demographic answers, each saved fact).
export function restsOn(job, profile = {}) {
  const shown = { job: [job.hash, placeText(job)], heard: heardPhrase(job), referrer: referrerOf(job, profile), note: noteOf(), resume: profile.resumeText, demographics: eeoTextOf(profile), ...factsOf(profile) };
  return Object.fromEntries(Object.entries(shown).filter(([, v]) => v).map(([k, v]) => [k, sha(canonical(v)).slice(0, 8)]));
}
// One check for the whole form: something the writer reads is new or has changed, so the form goes back to the writer before anything is asked or
// sent.
export function formStale(job, profile) {
  if (!job.readFrom) return false;
  const now = restsOn(job, profile);
  return Object.keys({ ...job.readFrom, ...now }).some((k) => now[k] !== job.readFrom[k]);
}
// What stays when a form goes back: a box the live read named (`live`), and a text of ours that has the person's yes for this office (`yes`).
const kept = (job) => Object.fromEntries(Object.entries(job.form || {}).filter(([, w]) => w.live || w.yes === (job.office || '')));
export const formNow = (job, profile) => (formStale(job, profile) ? kept(job) : job.form || {});

// Greenhouse's questions=true shape: questions, location_questions, compliance, demographic_questions. A demographic question has no
// fields: its type and its options (`answer_options`) are on the question itself. The control's own name (`question_123`) is its id. Where two
// questions have one label ("If yes, please explain"), `parent` is the question right before, so a reader knows what each one is about.
export function parseGreenhouseQuestions(json) {
  const out = [];
  const take = (q) => {
    if (!q || !q.label) return;
    const f = (q.fields && q.fields[0]) || {};
    if (f.type === 'input_hidden') return; // the page sets it (a place's longitude and latitude): nobody answers it
    const values = f.values && f.values.length ? f.values : q.answer_options || [];
    out.push({ ...(f.name || q.id ? { id: String(f.name || q.id) } : {}), label: q.label, required: q.required === true, type: f.type || q.type || 'input_text', options: values.map((v) => v.label), maxLength: q.max_length || null, ...(typeof f.name === 'string' && GREENHOUSE_FIELDS[f.name] ? { ghField: f.name } : {}) });
  };
  for (const q of json.questions || []) take(q);
  for (const q of json.location_questions || []) take(q);
  for (const c of json.compliance || []) for (const q of c.questions || []) take(q);
  for (const q of (json.demographic_questions && json.demographic_questions.questions) || []) take({ ...q, label: q.label || q.question });
  const twice = (q) => out.filter((x) => labelKey(x.label) === labelKey(q.label)).length > 1;
  const before = (i) => out.slice(0, i).findLast((x) => labelKey(x.label) !== labelKey(out[i].label));
  return withIds(out.map((q, i) => (twice(q) && before(i) ? { ...q, parent: before(i).label } : q)));
}

// The browser's field list, as `--questions` or `--live` takes it in. A field with no true or false for `required` is one whose mark
// nobody saw: it counts as required, so the person is asked and it is never left blank in silence.
export const unknownIsRequired = (list) => wholeFields(list).map((f) => {
  const { value, shows, n, ...field } = f; // what the page held at the read is never taken in: it is not the person's answer
  return typeof field.required === 'boolean' ? field : { ...field, required: true, requiredUnknown: true };
});

// A field whose question came out with no word in it: nobody can be asked about it, so nothing is filled or ticked there, and a required
// one holds the form.
const UNREAD = 'a question that could not be read';
const unread = (q) => !/[\p{L}\p{N}]/u.test(String(q.label ?? ''));

export const TAGS = ['fact', 'upload', 'answer', 'record', 'ack', 'new_writing'];

// Every field carries one source tag:
//   fact: a saved fact, an answer the writer took from what the person said (`src: 'said'`), or the pay for this job with where it came from
//   upload: the resume file
//   answer: an answer the person gave for this job
//   record: where the skill found the job, or who refers them
//   new_writing: text the writer composed, which the person has not approved for this exact question
// A field the writer has not read waits for the round's writer call (`unmapped`), also one that came up after the form was prepared: the form goes
// back for it (`readAgain`). What the writer leaves open is asked of the person when it is required, and stays empty when it is not.
export function buildSheet({ job, questions: read, profile, answers = [], overlay = loadOverlay() }) {
  const questions = withIds(read);
  // A contact fact the profile lacks and the saved resume holds exactly once is used as saved (the same value `J fact set` would store).
  const facts = { ...(profile.facts || {}), ...missingFromResume(profile) }; // a saved fact is never in missingFromResume, so it wins
  const fields = [];
  const unanswered = [];
  const forbidden = [];
  const aiUseNever = [];
  const unmapped = [];
  const stale = formStale(job, profile);
  const form = formNow(job, profile);
  for (const q of questions) {
    if (unread(q)) {
      if (q.required && !forbidden.includes(UNREAD)) forbidden.push(UNREAD);
      continue;
    }
    if (q.kind === 'phone_country') continue; // part of the phone number (isPhoneCountry): the live check asks for it when the sheet has no phone
    const w = form[q.id] || null;
    const is = GREENHOUSE_FIELDS[q.ghField] || w?.is || null;
    const readYet = Boolean(w || is);
    const box = ackOf({ ...q, agree: w?.agree });
    let own = null;
    let value;
    let tag;
    let src = null;
    let from = null; // where the pay came from, for the person
    const ask = (why, extra = {}) => ({ id: q.id, label: q.label, why, ask: true, ...(q.options && q.options.length ? { options: q.options } : {}), ...(hasParts(q) ? { type: q.type, parts: q.parts || null } : {}), ...extra });
    let open = null; // why a required field has no value
    if (isFile(q) && is === 'resume') {
      value = '<resume>';
      tag = 'upload';
    } else if (box && (is === AI_USE || q.kind === AI_USE)) {
      const r = aiUseOf(q, box, overlay);
      if (r.hold) aiUseNever.push(q.label);
      else if (r.ask) unanswered.push({ id: q.id, label: q.label, why: AI_USE_WHY, ack: AI_USE });
      if (!r.value) continue;
      value = r.value;
      tag = 'ack';
      src = AI_USE;
    } else if (box && ackKindOf(is)) {
      const kind = is;
      const { value: yes, decline } = box;
      src = kind;
      // A legal term is the person's own yes or termsTick's; an attestation is asked when attestAsked says so.
      const terms = kind === 'legal' ? termsTick(job, profile, overlay, q) : null;
      const needsAsk = kind === 'legal' ? !terms : attestAsked(job, profile, overlay);
      if (!needsAsk || (job.acks || {})[q.id]) {
        value = yes;
        tag = 'ack';
      } else if ((job.declined || {})[q.id] && (decline || q.required !== true)) {
        // The person declined: the form's own decline option, which a required field takes too; else an optional field stays empty.
        if (!decline) continue;
        value = decline;
        tag = 'ack';
      } else if (terms === false) {
        continue;
      } else {
        unanswered.push({ id: q.id, label: q.label, why: kind === 'legal' ? 'a legal acknowledgment needs the person\'s own yes' : 'the attestation is asked in fill-only', ack: kind });
        continue;
      }
    } else if (isFile(q)) {
      if (!readYet) { unmapped.push({ id: q.id, label: q.label }); continue; } // the writer says whether it takes the resume
      open = { id: q.id, label: q.label, why: 'a file field the skill has no file for', file: true };
    } else {
      const options = (q.options || []).filter(Boolean);
      const stored = facts[is]; // the saved fact the field asks for
      // The writer's answer, or the saved fact it left for code to copy.
      const fact = stored === undefined ? undefined : options.length ? optionOf(q, stored) : String(stored);
      const copied = fact !== undefined && w?.answer === undefined && w?.from !== 'ask';
      own = ownAnswer(q, answers, job);
      if (own) {
        value = own.answer;
        tag = 'answer';
        if (own.how === 'typed') src = is === WANTED_PAY ? WANTED_PAY : 'said';
      } else if (!readYet) {
        unmapped.push({ id: q.id, label: q.label });
        continue;
      } else if (is === 'resume') {
        if (!q.required) continue;
        // Only a direct paste is the applicant's exact text. File transcriptions and profile reads can differ.
        const text = !job.resumeFile && profile.resumeSource === 'text' && profile.resumeText;
        const plain = ['textarea', 'input_text', 'text'].includes(q.type || 'input_text') && !options.length && !hasParts(q);
        if (plain && text && text.trim() && (!q.maxLength || text.length <= q.maxLength)) {
          value = text;
          tag = 'fact';
          src = 'resume';
        } else open = ask('the applicant supplies resume text that fits this field');
      } else if (copied) {
        [value, tag] = [fact, 'fact'];
      } else if (w?.answer !== undefined) {
        value = w.answer;
        if (w.from === 'wrote') tag = 'new_writing';
        else if (['referral', 'heard_about'].includes(is)) tag = 'record';
        else [tag, src, from] = ['fact', is === WANTED_PAY ? WANTED_PAY : 'said', is === WANTED_PAY ? w.why || 'from your note' : null];
      } else if (is === WANTED_PAY) {
        open = w?.why ? ask('the note does not settle the pay for this form', { about: w.why }) : { id: q.id, label: q.label, why: 'the note gives no pay', factKey: WANTED_PAY };
      } else if (stored !== undefined) {
        open = ask('the saved fact does not settle it');
      } else if (FACT_KEYS.includes(is)) {
        open = { id: q.id, label: q.label, why: 'no saved fact, and what the person said does not give it', factKey: is, ...(hasParts(q) ? { type: q.type, parts: q.parts || null } : {}) };
      } else {
        open = ask('what the person said does not settle it');
      }
    }
    if (value === undefined) {
      if (q.required) unanswered.push(open);
      continue;
    }
    const field = { id: q.id, label: q.label, ...(q.parent ? { parent: q.parent } : {}), tag, required: q.required, ...(is ? { is } : {}), ...(src ? { src } : {}), ...(own && own.how === 'approved' ? { how: 'approved' } : {}) };
    // A field made of several controls carries each part's value, as the form spells it; an answer that does not match every part's own
    // options is asked again, never guessed.
    if (Array.isArray(q.parts) && q.parts.length && tag !== 'upload' && tag !== 'ack') {
      const pv = checkParts(q.parts, (own || w || {}).parts);
      if (!pv) {
        if (q.required) unanswered.push({ id: q.id, label: q.label, why: 'the answer does not match the form\'s own parts', ...(FACT_KEYS.includes(is) ? { factKey: is } : { ask: true }), type: q.type, parts: q.parts });
        continue;
      }
      fields.push({ ...field, value: pv.map((p) => p.value).join(' '), parts: pv });
      continue;
    }
    fields.push({ ...field, value, ...(is === 'phone' ? { kind: 'phone' } : {}), ...(from ? { from } : {}) });
  }
  // With nothing for the writer on it (standard fields only), a form is never sent back.
  const unclear = unclearLabels(questions);
  const back = !unclear.length && unmapped.length && (stale || !['new', 'reviewed', 'shortlisted'].includes(job.status));
  const sheet = { job: job.key, fields, unanswered, forbidden, aiUseNever, unmapped, unclear, ...(back ? { readAgain: true } : {}) };
  sheet.hash = sheetHash(job, sheet);
  return sheet;
}
// What a yes covers: the job, its page, each field with its question and value, and what is still open.
const sheetHash = (job, s) => sha(canonical({ job: job.key, page: pageOf(job), fields: s.fields.map((f) => [f.id, f.label, f.value]), open: [...s.unanswered, ...s.unmapped].map((u) => u.id).concat(s.forbidden, s.aiUseNever).sort() })).slice(0, 16);

// The page the form is on, in the sheet hash, so a yes, and a shown record are bound to the page they were made for.
// A board posting is its system, token and job id (its url can be written another way); any other page is its https url.
export const pageOf = (job) => { const ep = job.employerPosting; return ep ? (ep.token ? `${ep.system}:${ep.token}:${ep.jobId}` : ep.url || '') : ''; };

// The country picker of a phone field is part of the number, not a question of its own: a site sets it from the number that is typed.
export const isPhoneCountry = (f, sheet) => f.kind === 'phone_country' && sheet.fields.some((x) => x.kind === 'phone' && x.id !== f.id);

// sheet check: the sheet itself, then the live form against the sheet.
export function checkSheet(sheet, live = null) {
  const problems = [];
  if (sheet.forbidden.includes(UNREAD)) problems.push('a field on the form has a question that could not be read, so nobody is asked about it and the form is not sent');
  if ((sheet.aiUseNever || []).length) problems.push(`form requires, or may require, a box that says the person did not use AI, and they said not to confirm it: ${sheet.aiUseNever.join(', ')}`);
  if ((sheet.unmapped || []).length) problems.push(`fields wait for the writer to say what fills them: ${sheet.unmapped.map((u) => u.label).join(', ')}`);
  if (sheet.unanswered.length) problems.push(`unanswered required fields: ${sheet.unanswered.map((u) => u.label).join(', ')}`);
  if (sheet.fields.some((f) => !TAGS.includes(f.tag))) problems.push('a field has no source tag');
  const unclear = [...new Set([...(sheet.unclear || []), ...unclearLabels(live)])];
  if (unclear.length) problems.push(`two fields have the same name and the page does not say which is which: ${unclear.join(', ')}`);
  if (live) {
    // An optional live field the sheet does not hold (one the skill leaves empty, one added since) stays empty: only a
    // required one stops.
    for (const f of live) {
      if (!f.required || unread(f) || isPhoneCountry(f, sheet)) continue; // an unread one is already on the sheet's forbidden list
      const was = matchField(f, sheet.fields, live);
      if (!was || reworded(f, was)) problems.push(`live form has a required field the sheet lacks: ${f.label}`);
    }
  }
  // `fillable`: only answers are missing, which the person can put in the open tab themselves.
  return { ok: problems.length === 0, fillable: problems.length <= (sheet.unanswered.length ? 1 : 0), problems, unclear };
}

// A complete sheet before any fill. A required field that only the live page has, or that asks something else than before, joins the job's questions
// and the sheet is built again with it. The reader of the page says what a box is (`kind`) and which option agrees (`agree`); any other field
// goes to the writer. A box the reader calls ai_use stays one, whatever it was read as before: only the person's own choice ticks it.
export function completeFromLive(job, live, profile, answers, overlay) {
  if (unclearLabels(live).length) return; // nobody can tell its fields apart: checkSheet holds the form
  const before = fieldsOf(job);
  const onSheet = new Set([...job.sheet.fields, ...job.sheet.unanswered].map((f) => f.id));
  let changed = false;
  for (const f of withIds(live, before)) {
    const other = reworded(f, before.find((x) => x.id === f.id));
    const was = other ? null : job.form?.[f.id];
    const is = [was?.is, f.kind].includes(AI_USE) ? AI_USE : f.kind;
    const agree = optionOf(f, f.agree) || was?.agree;
    const box = [...ACK_KINDS, AI_USE].includes(is) && ackOf({ ...f, agree });
    if (isPhoneCountry(f, job.sheet) || !(other || (box && is === AI_USE && was?.is !== is) || (f.required && !onSheet.has(f.id)))) continue;
    keepField(job, f);
    forget(job, f.id, ['form']);
    if (box) (job.form ||= {})[f.id] = { is, ...(agree ? { agree } : {}), live: true };
    changed = true;
  }
  if (changed) job.sheet = { ...buildSheet({ job, questions: job.questions, profile, answers, overlay }), passed: false };
}
