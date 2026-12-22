import { canonical, loadOverlay, ruleValue } from './overlay.mjs';
import { missingFromResume } from './personal.mjs';
import { isFillOnly } from './fillonly.mjs';
import { eeoTextOf } from './profile.mjs';
import { sha } from './dedupe.mjs';
import { recordOf } from './referral.mjs';
import { byId, fieldsOf, keepField, labelKey, matchField, unclearLabels, withIds } from './fields.mjs';
import { matchAnswer } from './answers.mjs';
import { checkParts, hasParts } from './parts.mjs';
import { checkDraft } from './message.mjs';
import { normLabel } from './store.mjs';
import { allows } from './modes.mjs';
import { amountsIn, dateIn, isPhone, named } from './values.mjs';
import { noteOf } from './prefs.mjs';

// Fail-closed stops by label, a layer under the writer's own mapping: a required field stops when one of these matches OR the writer marks
// it sensitive; an optional one is left empty. They only ever stop or ask; they never fill a value. Brazil's CPF and RG count only as
// words of their own: a letter next to them, accented too ("Órgão", "Cargo"), makes them part of another word.
const FORBIDDEN = /\b(ssn|social security|national id|government id|passport|driver'?s? licen[cs]e|date of birth|birth ?date|birthday|\bdob\b|bank (account|name|details?|information)|routing number|account number|iban|password|tax id)\b|\bid number\b|\bid card\b|(?<![\p{L}\p{N}])(cpf|rg)(?![\p{L}\p{N}])/iu;
// A voluntary demographic field: Greenhouse's compliance and demographic questions (group 'eeo') whatever their label, or a label here.
const EEO = /\b(gender|race|ethnic\w*|hispanic|latino|veteran\w*|disability|sexual orientation|pronouns?|transgender|sex|person of colou?r|military status|first[- ]generation)\b|lgbt/i;
export const isEeo = (q) => q.group === 'eeo' || EEO.test(q.label);
// A resume given as text only has no work history with titles: a form that asks for one holds the job, which asks once for the file.
export const NEEDS_HISTORY = /work history|employment history|job titles?|previous (employer|job|role)s?|most recent (role|employer)|current (title|role)/i;

// A box that can bind the person: terms, a consent, an attestation. What kind it is, is the writer's call (its map says "attest",
// "legal", "ai_use" or "work"); these words only keep such a box from being filled from storage before the writer has said. A legal
// acknowledgment needs the person's own yes, or termsTick's. An attestation (the application's own information is true, accurate or complete) is
// covered by the approval in the submit modes; in fill-only (the mode, the job's switch or a fill_only rule), which has no per-job yes,
// it is asked with the acknowledgments, because the person may submit later, or from the phone, without rereading. A box the writer has
// not called attest or work is legal.
const AGREEMENT = /\b(arbitration|privacy (notice|policy|statement)|terms (of (use|service)|and conditions)|data (processing|protection)|i (agree|accept|consent|acknowledge)|consent to|acknowledg|i (confirm|certify|attest|declare|affirm)|accurate and complete|true and (correct|complete)|information (provided |given )?is (true|accurate))/i;
export const ACK_KINDS = ['attest', 'legal'];
// The writer's reading of a field decides what it is: only a box the writer called attest or legal fills with the agreement's yes. The label
// words (AGREEMENT) are a loose check for a field the writer has not read: they may only make that field get asked, never fill it, and a field
// the writer read as an ordinary question ("Do you consent to a background check?") is never a legal box because of its words.
const ackKindOf = (m) => (m && ACK_KINDS.includes(m.source) ? m.source : null);
const askedByWords = (m, q) => (!m || m.source === 'sensitive') && AGREEMENT.test(q.label);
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
// The value an acknowledgment takes: a checkbox is ticked; a dropdown of one or two options (Greenhouse's "I agree", or "Yes / No")
// takes the form's own agreeing option. Both only after the same yes. `decline` is the form's other option ("No"), if any. Null for any
// other field, which the person answers.
const AGREE = /^(yes|i agree|agree|i accept|accept|i acknowledge|acknowledged?|i consent|consent|confirmed?|i confirm|i understand)\b/i;
export function ackOf(q) {
  if (/check|boolean|bool/i.test(q.type || 'checkbox')) return { value: 'checked', decline: null };
  const opts = (q.options || []).filter(Boolean);
  // A list with one option ("I will read the arbitration agreement below.") has only the agreeing answer.
  const yes = /select/i.test(q.type) && opts.length <= 2 ? (opts.length === 1 ? opts[0] : opts.find((o) => AGREE.test(o.trim()))) : null;
  return yes ? { value: yes, decline: opts.find((o) => o !== yes) || null } : null;
}
// A box that says the person did not use AI ("ai_use", the writer's reading, or the live read's `kind`). Only the person's own choice
// decides it (`J rules add --effect ai_use --value always|never`): "always" takes the form's own agreeing option. "never" takes the
// form's own decline ("No") on a required field that has one; a required box with no decline is not sent (the person can apply there
// themselves). An optional one stays blank, with "never" or no choice yet. With no choice yet, a required one asks the person once. A
// yes for one job (`J agree`), the approval and the terms setting never tick it.
export const AI_USE = 'ai_use';
const AI_USE_WHY = 'the person has not said whether to tick a box that says they did not use AI';
function aiUseOf(q, overlay) {
  const said = ruleValue(overlay, AI_USE);
  const ack = ackOf(q);
  if (said === 'always' && ack) return { value: ack.value };
  if (q.required !== true) return {};
  if (said === 'never' && ack && ack.decline) return { value: ack.decline };
  return said ? { hold: true } : { ask: true };
}

// ---- what fills a field: the writer's mapping, checked in code ----------------------------------------------------------
// What a label means is the writer's judgment (the round's writer call maps every field once, `J write-prompt --round`). Code only
// checks the answer's shape and fills the exact stored value: a profile fact by its key, the resume file, the referrer's name, where the
// skill found the job. A key it does not know, or a value it does not have, goes to the person or to new writing, never a guess.
// The right to work, a visa, sponsorship, citizenship, a clearance and relocation are no fact key: their answer depends on the job's
// place, so the writer answers them for each job ("work"). Pay is no fact key either. For the pay the person wants ("wanted_pay") the writer
// picks the answer from the person's note and the posting. Any other question about pay ("other_pay":
// what they earn or earned, whether a range suits them) is the person's own to answer, for each job.
export const FACT_KEYS = ['first_name', 'last_name', 'full_name', 'email', 'phone', 'linkedin', 'github', 'website', 'current_company', 'location', 'current_title', 'school', 'start_date', 'notice_period', 'student_status'];
// A saved fact, or undefined when it is still to be asked: a phone number with no country code is.
export const factOf = (facts, k) => (!facts[k] || (k === 'phone' && !isPhone(facts[k])) ? undefined : facts[k]);
// What a field about pay is mapped to: the pay the person wants in this job, or any other question about pay.
export const WANTED_PAY = 'wanted_pay';
export const OTHER_PAY = 'other_pay';
export const SOURCES = [...FACT_KEYS, 'resume', 'referral', 'heard_about', 'work', WANTED_PAY, OTHER_PAY, ...ACK_KINDS, AI_USE, 'sensitive', 'none'];
// Greenhouse's own field names for its standard fields (the questions API's fields[].name) name the fact exactly.
const GREENHOUSE_FIELDS = { first_name: 'first_name', last_name: 'last_name', email: 'email', phone: 'phone', resume: 'resume' };
export const isFile = (q) => /file/i.test(String(q.type || ''));
const same = (a, b) => String(a).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() === String(b).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

// One mapping entry, checked: a known source; a choice (heard_about, referral) only when it is one of the form's own options.
export function validSource(entry, q) {
  const e = typeof entry === 'string' ? { source: entry } : entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null;
  if (!e || !SOURCES.includes(e.source)) return null;
  const out = { source: e.source };
  if (e.option !== undefined && e.option !== null && ['heard_about', 'referral'].includes(e.source)) {
    if (!(q.options || []).includes(e.option)) return null;
    out.option = e.option;
    if (e.by) out.by = e.by;
  }
  if (e.source === WANTED_PAY) Object.assign(out, e.pay !== undefined ? { pay: e.pay } : {}, e.by ? { by: e.by } : {});
  return out;
}
// The writer's map for one job, checked field by field against the form's own questions and keyed by the field's id; a choice and a pay
// keep the context they rest on. An entry that does not check out is left out, so its field stays unmapped.
export function normMap(questions, given, ctx) {
  const out = {};
  const mine = byId(given, questions);
  const { pay, ...found } = ctx || {};
  for (const q of questions || []) {
    const e = validSource(mine[q.id], q);
    if (e) out[q.id] = e.option !== undefined ? { ...e, by: found } : e.source === WANTED_PAY ? { ...e, by: pay } : e;
  }
  return out;
}
export const sourceOf = (job, q) => (q.ghField && GREENHOUSE_FIELDS[q.ghField] ? { source: GREENHOUSE_FIELDS[q.ghField] } : validSource(((job && job.fieldMap) || {})[q.id], q));
// A question about the right to work or a place ("work"): the writer answers it for the job's place.
export const isWork = (job, q) => (sourceOf(job, q) || {}).source === 'work';
// A resume override, work status, pay, referral and discovery source stay with the job that asked.
// An answer given for it holds for its own job only, and an answer given on another job never fills it.
// A question whose words name pay is one of them whatever it is mapped to: at worst it is asked again.
const BOUND = ['resume', 'work', WANTED_PAY, OTHER_PAY, 'referral', 'heard_about'];
const PAY_WORDS = /\b(salary|salaries|pay|compensation|remuneration|wages?|CTC)\b/i;
export const isBound = (job, q) => BOUND.includes((sourceOf(job, q) || {}).source) || PAY_WORDS.test(q.label);

// The job's place as the writer and the person read it: every place the board lists (else the city and region), the country, remote.
export const placeText = (job) => [job.rawLocation || [job.city, job.region].filter(Boolean).join(', '), job.country, job.remote ? 'remote' : null].filter(Boolean).join(', ');

// Where the skill found the job, from the URLs and the record it keeps (a fact): the answer to "where did you hear about us".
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
// What the writer's reading of a form rests on. A choice for a "heard about" or referral field: where the job was found and the referrer. A
// pay field (`pay`): the person's note, the posted pay and the job's place. A reading made from other ones is no reading.
export function mapContext(job, profile = {}) {
  const rec = recordOf(profile, job.company) || {};
  return { heard: heardPhrase(job), referrer: rec.referrer && ['pending', 'in'].includes(rec.status) ? rec.referrer : null, pay: sha(canonical({ note: noteOf(), pay: job.salary || null, place: placeText(job) })).slice(0, 12) };
}
// A form with a pay that rests on a note or a posting that changed since: it goes back to the writer before anything is sent. A pay the person
// gave for this job rests on neither.
export function payStale(job, profile) {
  const theirs = new Set(((job.sheet || {}).fields || []).filter((f) => f.src !== WANTED_PAY).map((f) => f.id));
  const reads = (job.questions || []).filter((q) => q.required && !theirs.has(q.id)).map((q) => sourceOf(job, q)).filter((m) => m && m.source === WANTED_PAY);
  return reads.length > 0 && reads.some((m) => m.by !== mapContext(job, profile).pay);
}
// A pick rests on where the job was found and on whether a referrer is on file (not on the referrer's name).
const sameContext = (a, b) => Boolean(a && b) && a.heard === b.heard && Boolean(a.referrer) === Boolean(b.referrer);

// Why the pay that the writer picked for a field (writing.mjs PAY_RULE) cannot go on the form, or null: the writer says what the person must settle, it gave no
// answer or one that is not a choice of this form, or two of the label, the answer and the writer's currency name different ones.
const payHold = (q, p) => {
  if (p?.ask) return String(p.ask);
  if (!p?.value || (q.options?.length && !q.options.includes(p.value))) return 'I could not match this field to the pay in your note';
  const names = [named(q.label).currency, named(p.value).currency, p.currency ? [[p.currency]] : []].filter((c) => c.length);
  const agree = names.every((a) => names.every((b) => a.some((x) => b.some((y) => x.some((c) => y.includes(c))))));
  return amountsIn(p.value).length && !agree ? 'this form asks for another currency than the one in your note' : null;
};

export { checkDraft };

// Greenhouse's questions=true shape: questions, location_questions, compliance, demographic_questions. A demographic question has no
// fields: its type and its options (`answer_options`) are on the question itself. The control's own name (`question_123`) is its id. Where two
// questions have one label ("If yes, please explain"), `parent` is the question right before, so a reader knows what each one is about.
export function parseGreenhouseQuestions(json) {
  const out = [];
  const take = (q, group) => {
    if (!q || !q.label) return;
    const f = (q.fields && q.fields[0]) || {};
    if (f.type === 'input_hidden') return; // the page sets it (a place's longitude and latitude): nobody answers it
    const values = f.values && f.values.length ? f.values : q.answer_options || [];
    out.push({ ...(f.name || q.id ? { id: String(f.name || q.id) } : {}), label: q.label, required: q.required === true, type: f.type || q.type || 'input_text', group, options: values.map((v) => v.label), maxLength: q.max_length || null, ...(typeof f.name === 'string' && GREENHOUSE_FIELDS[f.name] ? { ghField: f.name } : {}) });
  };
  for (const q of json.questions || []) take(q, 'application');
  for (const q of json.location_questions || []) take(q, 'location');
  for (const c of json.compliance || []) for (const q of c.questions || []) take(q, 'eeo');
  for (const q of (json.demographic_questions && json.demographic_questions.questions) || []) take({ ...q, label: q.label || q.question }, 'eeo');
  const twice = (q) => out.filter((x) => labelKey(x.label) === labelKey(q.label)).length > 1;
  const before = (i) => out.slice(0, i).findLast((x) => labelKey(x.label) !== labelKey(out[i].label));
  return withIds(out.map((q, i) => (twice(q) && before(i) ? { ...q, parent: before(i).label } : q)));
}

// The browser's field list, as `--questions` or `--live` takes it in. A field with no true or false for `required` is one whose mark
// nobody saw: it counts as required, so the person is asked and it is never left blank in silence.
export const unknownIsRequired = (list) => (Array.isArray(list) ? list.map((f) => {
  if (!f || typeof f !== 'object') return f;
  const { value, ...field } = f; // what the page held at the read is never taken in: it is not the person's answer
  return typeof field.required === 'boolean' ? field : { ...field, required: true, requiredUnknown: true };
}) : list);

// A field whose question came out with no word in it: nobody can be asked about it, so nothing is filled or ticked there, and a required
// one holds the form.
const UNREAD = 'a question that could not be read';
const unread = (q) => !/[\p{L}\p{N}]/u.test([].concat(q.label ?? '').join(''));

export const TAGS = ['fact', 'upload', 'answer', 'record', 'ack', 'new_writing'];

// Every field carries one source tag:
//   fact: a profile value by the writer's mapped key, or the referrer's name the person gave (a voluntary demographic answer matched
//         from the person's own text included); the pay for this job from the person's note, on a required field only, with where it came from
//   upload: the resume file
//   answer: an earlier answer the person gave to the same normalized question: one given for this job, else, only for a field whose
//         answer does not depend on its job and that no saved fact fills, one given on another form
//   record: where the skill found the job, as a phrase, or the form's own option the writer picked for it
//   new_writing: drafted text the person has not approved for this exact question
// A field nobody has mapped yet waits for the round's writer call while the job is being prepared (`unmapped`); after that, a required
// one is asked of the person and an optional one stays empty.
export function buildSheet({ job, questions: read, profile, answers = [], drafts = {}, overlay = loadOverlay() }) {
  const questions = withIds(read);
  // A contact fact the profile lacks and the saved resume holds exactly once is used as saved (the same value `J fact set` would store).
  const facts = { ...(profile.facts || {}), ...missingFromResume(profile) }; // a saved fact is never in missingFromResume, so it wins
  const fields = [];
  const unanswered = [];
  const forbidden = [];
  const aiUseNever = [];
  const unmapped = [];
  let eeoMissing = false;
  const eeoFields = [];
  const preparing = !job.mappedAt && ['new', 'reviewed', 'shortlisted'].includes(job.status);
  const ctx = mapContext(job, profile);
  let payAgain = false;
  for (const q of questions) {
    if (unread(q)) {
      if (q.required && !forbidden.includes(UNREAD)) forbidden.push(UNREAD);
      continue;
    }
    const m = sourceOf(job, q);
    if (FORBIDDEN.test(q.label)) {
      if (q.required) forbidden.push(q.label);
      continue;
    }
    if (q.kind === 'phone_country') continue; // part of the phone number (isPhoneCountry): the live check asks for it when the sheet has no phone
    let earlier = null;
    let value;
    let tag;
    let src = null;
    let from = null; // where the pay came from, for the person
    let pay = null; // the pay's currency, period and base or total, for the last check
    const ask = (why, extra = {}) => ({ id: q.id, label: q.label, why, ask: true, ...(q.options && q.options.length ? { options: q.options } : {}), ...(hasParts(q) ? { type: q.type, parts: q.parts || null } : {}), ...extra });
    let open = null; // why a required field has no value, for the person
    if (isFile(q) && m && m.source === 'resume') {
      value = '<resume>';
      tag = 'upload';
    } else if ((m && m.source === AI_USE) || q.kind === AI_USE) {
      const r = aiUseOf(q, overlay);
      if (r.hold) aiUseNever.push(q.label);
      else if (r.ask) unanswered.push({ id: q.id, label: q.label, why: AI_USE_WHY, ack: AI_USE });
      if (!r.value) continue;
      value = r.value;
      tag = 'ack';
      src = AI_USE;
    } else if (!m && preparing && AGREEMENT.test(q.label)) {
      unmapped.push({ id: q.id, label: q.label }); // the writer says what kind of box it is
      continue;
    } else if ((ackKindOf(m) || askedByWords(m, q)) && ackOf(q)) {
      const kind = ackKindOf(m) || 'legal';
      const { value: yes, decline } = ackOf(q);
      src = kind;
      // A legal term is the person's own yes or termsTick's; an attestation is asked when attestAsked says so.
      // A box only its words call legal (the writer has not read it) is never ticked by the terms setting: only the person's own yes fills it.
      const terms = kind === 'legal' && ackKindOf(m) ? termsTick(job, profile, overlay, q) : null;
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
    } else if (ackKindOf(m) || askedByWords(m, q)) {
      open = ask('an agreement in a field the person fills themselves');
    } else if (isEeo(q)) {
      // The person's own text (profile.eeoText) is kept in code; matching it to this form's own options is judgment in the skill,
      // recorded per job and field with `J eeo answer`. A field the text does not answer is never guessed: it is asked again, as a
      // plain question, before the fill.
      const mine = (job.eeoAnswers || {})[q.id];
      // An optional field with no answer, or one the person skipped, stays empty and holds nothing; a required field is never skipped.
      // A demographic field with no seen mark is left as an optional one is: a blank answer here is the person's right.
      const must = seenRequired(q);
      const skipped = !must && (profile.eeoSkipped || []).includes(normLabel(q.label));
      const offered = !q.options || !q.options.length || q.options.includes(mine);
      if (skipped) {
        continue;
      } else if (mine && offered && eeoTextOf(profile)) {
        value = mine;
        tag = 'fact';
      } else {
        // An optional field with no answer stays empty and never holds a job: nothing is filled that the person did not say. It is still
        // listed, so the plain question for a required field of the same form asks about it too.
        if (must) eeoMissing = true;
        eeoFields.push({ id: q.id, label: q.label, options: q.options || [], required: must, noText: !eeoTextOf(profile) });
        if (!must) continue;
      }
    } else if (m && m.source === 'sensitive') {
      if (q.required) forbidden.push(q.label);
      continue;
    } else if (isFile(q)) {
      if (!m && preparing) { unmapped.push({ id: q.id, label: q.label }); continue; } // the writer says whether it takes the resume
      open = { id: q.id, label: q.label, why: 'a file field the skill has no file for', file: true };
    } else {
      const kind = m ? m.source : null;
      const work = kind === 'work';
      const options = (q.options || []).filter(Boolean);
      // Where the value comes from, first to last: this company's referral on record; the answer given for this job; where the skill
      // found the job; the pay the writer picked, on a required field only (any other pay: only the person, for this job); a saved fact;
      // an answer given on another form, only for a field whose answer does not depend on its job and that no fact fills; the writer's draft; the person. A field nobody has mapped waits for the
      // writer before any of these: the writer says what it asks.
      const { own, shared, typedHere } = matchAnswer(q, kind === 'phone' ? answers.filter((e) => isPhone(e.answer)) : answers, job.key, isBound(job, q));
      const fact = FACT_KEYS.includes(kind) ? factOf(facts, kind) : undefined;
      if (!m && preparing) {
        unmapped.push({ id: q.id, label: q.label });
        continue;
      } else if (kind === 'referral' && ctx.referrer && !options.length) {
        value = ctx.referrer;
        tag = 'fact';
        src = 'referral';
      } else if (kind === 'referral' && ctx.referrer && m.option && sameContext(m.by, ctx)) {
        value = m.option;
        tag = 'record';
        src = 'referral';
      } else if (kind === 'resume' && own?.how !== 'typed') {
        if (!q.required) continue;
        // Only a direct paste is the applicant's exact text. File transcriptions and profile reads can differ.
        const text = !typedHere && !job.resumeFile && profile.resumeSource === 'text' && profile.resumeText;
        const plain = ['textarea', 'input_text', 'text'].includes(q.type || 'input_text') && !options.length && !hasParts(q);
        if (plain && text && text.trim() && (!q.maxLength || text.length <= q.maxLength)) {
          value = text;
          tag = 'fact';
          src = 'resume';
        } else open = ask('the applicant supplies resume text that fits this field');
      } else if (own) {
        value = own.answer;
        tag = 'answer';
        earlier = own;
      } else if (kind === 'heard_about' && !options.length) {
        value = ctx.heard;
        tag = 'record';
        src = 'heard_about';
      } else if (kind === 'heard_about' && m.option && sameContext(m.by, ctx)) {
        value = m.option;
        tag = 'record';
        src = 'heard_about';
      } else if (kind === WANTED_PAY) {
        // Optional pay stays blank. A pay picked before the note or the posting changed goes back to the writer. `null`: the note gives none to ask for.
        if (!q.required) continue;
        if (!seenRequired(q)) { unanswered.push(ask('the form read did not show that pay is required, so none is put there unasked', { about: 'I could not see if this form requires it' })); continue; }
        if (m.by !== ctx.pay) { unmapped.push({ id: q.id, label: q.label }); payAgain = true; continue; }
        const hold = payHold(q, m.pay);
        if (m.pay === null) open = { id: q.id, label: q.label, why: 'the note gives no pay', factKey: WANTED_PAY };
        else if (hold) open = ask('the note does not settle the pay for this form', { about: hold });
        else {
          const { value: answer, currency, period, basis, reason } = m.pay;
          [value, tag, src, from] = [String(answer), 'fact', WANTED_PAY, reason || 'from your note'];
          if (currency) pay = { currency, period, basis };
        }
      } else if (kind === OTHER_PAY) {
        open = ask('any other question about pay is the person\'s to answer for this job');
      } else if (fact !== undefined) {
        // The stored value, only when it is one of the form's own options; anything else is the person's choice for this form, never a guess.
        const hit = options.length ? options.find((o) => same(o, fact)) : String(fact);
        if (hit) { value = hit; tag = 'fact'; } else open = ask('the profile value is not one of the form\'s options', { perJob: true });
        // a form that splits the field into parts takes them from a saved answer that says the same as the fact
        if (hit && shared && same(shared.answer, hit)) earlier = shared;
      } else if (shared) {
        value = shared.answer;
        tag = 'answer';
        earlier = shared;
      } else if (!m) {
        open = ask('no one said what fills this field');
      } else if (work) {
        // The writer's answer for this job's place, the form's own option when it has options; null when the person's note does not
        // settle it, and then the person answers for this job.
        const d = typeof drafts[q.id] === 'string' ? drafts[q.id] : null;
        const pick = d && (options.length ? options.find((o) => same(o, d)) : d);
        if (pick) { value = pick; tag = 'new_writing'; } else open = ask('the person\'s note does not settle it for this job\'s place');
      } else if (FACT_KEYS.includes(kind)) {
        open = { id: q.id, label: q.label, why: 'no fact, earlier answer or checked draft', factKey: kind, ...(hasParts(q) ? { type: q.type, parts: q.parts || null } : {}) };
      } else if (kind === 'heard_about') {
        open = ask('which option fits is the person\'s choice');
      } else if (kind === 'referral') {
        open = ask('no referrer is recorded for this company');
      } else if (options.length) {
        open = ask('a choice the profile does not answer');
      } else if (drafts[q.id] === null) {
        open = ask('the writer could not answer it from the facts');
      } else if (drafts[q.id] !== undefined) {
        const problems = checkDraft(drafts[q.id], { limit: q.maxLength, profile });
        if (!problems.length) {
          value = drafts[q.id];
          tag = 'new_writing';
        } else if (q.required) {
          unanswered.push({ id: q.id, label: q.label, why: `draft failed: ${problems.join(', ')}` });
          continue;
        }
      }
    }
    if (value === undefined) {
      if ((q.required || (facts.phone && open?.factKey === 'phone')) && !(isEeo(q) && eeoMissing)) unanswered.push(open || { id: q.id, label: q.label, why: 'no fact, earlier answer or checked draft', ...(hasParts(q) ? { type: q.type, parts: q.parts || null } : {}) });
      continue;
    }
    const field = { id: q.id, label: q.label, ...(q.parent ? { parent: q.parent } : {}), tag, required: q.required, ...(src ? { src } : {}), ...(earlier && earlier.how === 'approved' ? { how: 'approved' } : {}) };
    // A field made of several controls carries each part's value, as the form spells it; an answer that does not match every part's own
    // options is asked again, never guessed.
    if (Array.isArray(q.parts) && q.parts.length && tag !== 'upload' && tag !== 'ack') {
      const pv = checkParts(q.parts, earlier && earlier.parts);
      if (!pv) {
        if (q.required) unanswered.push({ id: q.id, label: q.label, why: 'the answer does not match the form\'s own parts', ...(m && FACT_KEYS.includes(m.source) ? { factKey: m.source } : { ask: true }), type: q.type, parts: q.parts });
        continue;
      }
      fields.push({ ...field, value: pv.map((p) => p.value).join(' '), parts: pv });
      continue;
    }
    // A phone and an amount typed in a box are compared by value when the form is read back (values.mjs). A site may spell the saved city its own way
    // (sends.mjs). A yes to anything else, such as a picked choice, a typed answer or a draft, covers that exact text.
    const kind = !m || (q.options || []).length ? null : m.source === 'phone' ? 'phone' : [WANTED_PAY, OTHER_PAY].includes(m.source) ? 'money' : m.source === 'location' && tag === 'fact' ? 'city' : null;
    fields.push({ ...field, value: q.type === 'date' ? dateIn(value, q.format) : value, ...(kind ? { kind } : {}), ...(from ? { from } : {}), ...(pay ? { pay } : {}) });
  }
  const sheet = { job: job.key, fields, unanswered, forbidden, aiUseNever, unmapped, eeoMissing, eeoFields, unclear: unclearLabels(questions), ...(payAgain ? { payAgain } : {}) };
  sheet.hash = sheetHash(job, sheet);
  return sheet;
}
// What a yes covers: the job, its page, each field with its question and value, and what is still open.
const sheetHash = (job, s) => sha(canonical({ job: job.key, page: pageOf(job), fields: s.fields.map((f) => [f.id, f.label, f.value, ...(f.pay ? [f.pay] : [])]), open: [...s.unanswered, ...s.unmapped].map((u) => u.id).concat(s.forbidden, s.aiUseNever).sort() })).slice(0, 16);

// The page the form is on, in the sheet hash, so a yes, and a shown record are bound to the page they were made for.
// A board posting is its system, token and job id (its url can be written another way); any other page is its https url.
export const pageOf = (job) => { const ep = job.employerPosting; return ep ? (ep.token ? `${ep.system}:${ep.token}:${ep.jobId}` : ep.url || '') : ''; };

// The country picker of a phone field is part of the number, not a question of its own: a site sets it from the number that is typed. The last
// check reads it against the number (sends.mjs readBack).
export const isPhoneCountry = (f, sheet) => f.kind === 'phone_country' && sheet.fields.some((x) => x.kind === 'phone' && x.id !== f.id);

// sheet check: the sheet itself, then the live form against the sheet.
export function checkSheet(sheet, live = null) {
  const problems = [];
  const never = sheet.forbidden.filter((x) => x !== UNREAD);
  if (never.length) problems.push(`form asks for something the skill never fills: ${never.join(', ')}`);
  if (sheet.forbidden.includes(UNREAD)) problems.push('a field on the form has a question that could not be read, so nobody is asked about it and the form is not sent');
  if ((sheet.aiUseNever || []).length) problems.push(`form requires, or may require, a box that says the person did not use AI, and they said not to confirm it: ${sheet.aiUseNever.join(', ')}`);
  if ((sheet.unmapped || []).length) problems.push(`fields wait for the writer to say what fills them: ${sheet.unmapped.map((u) => u.label).join(', ')}`);
  if (sheet.unanswered.length) problems.push(`unanswered required fields: ${sheet.unanswered.map((u) => u.label).join(', ')}`);
  if (sheet.eeoMissing) problems.push('a voluntary demographic field has no answer from the person\'s own text yet');
  if (sheet.fields.some((f) => !TAGS.includes(f.tag))) problems.push('a field has no source tag');
  const unclear = [...new Set([...(sheet.unclear || []), ...unclearLabels(live)])];
  if (unclear.length) problems.push(`two fields have the same name and the page does not say which is which: ${unclear.join(', ')}`);
  if (live) {
    // An optional live field the sheet does not hold (one the skill leaves empty, a bank detail, one added since) stays empty: only a
    // required one stops.
    for (const f of live) {
      if (!f.required || unread(f) || isPhoneCountry(f, sheet)) continue; // an unread one is already on the sheet's forbidden list
      if (FORBIDDEN.test(f.label)) problems.push(`live form asks for ${f.label}`);
      else if (!matchField(f, sheet.fields, live) && !(f.requiredUnknown && isEeo(f))) problems.push(`live form has a required field the sheet lacks: ${f.label}`);
    }
  }
  return { ok: problems.length === 0, problems, unclear };
}

// A complete sheet before any fill: every required field on the live form must have an answer on the sheet. A required field the
// sheet lacks is added to `unanswered`: a box that reads as an agreement as a legal `ack` (the writer never saw it, so it never says it is
// only an attestation), anything else as `live`. Returns the labels added.
export function completeFromLive(job, live, profile = {}, overlay = { rules: [] }) {
  const sheet = job.sheet;
  const known = new Set(sheet.fields.map((f) => f.id));
  const asked = new Set((sheet.unanswered || []).map((u) => u.id));
  const added = [];
  let changed = false;
  for (const f of withIds(live, fieldsOf(job))) {
    const { id } = f;
    if (unread(f)) {
      if (f.required && !sheet.forbidden.includes(UNREAD)) { sheet.forbidden.push(UNREAD); changed = true; }
      continue;
    }
    if (FORBIDDEN.test(f.label) || isPhoneCountry(f, sheet)) continue;
    // A box the live read calls ai_use: only the person's choice decides it, also when the sheet holds it another way (a legal term the
    // terms setting or a yes for this job ticked, on a sheet prepared before the ai_use reading or by an earlier read of this form). That
    // reading is dropped, and the box is decided below as a new one. The job's field map keeps the reading: every rebuild (a new rule
    // rebuilds each ready sheet) and every later read follow it, also one that names no kind or calls the box legal (ai_use wins).
    const reading = (sourceOf(job, f) || {}).source === AI_USE ? AI_USE : String(f.kind || '').toLowerCase();
    if (reading === AI_USE) {
      keepField(job, f);
      (job.fieldMap ||= {})[id] = { source: AI_USE };
      const was = sheet.fields.find((x) => x.id === id);
      if (was && was.src !== AI_USE) { sheet.fields.splice(sheet.fields.indexOf(was), 1); known.delete(id); changed = true; }
      if (sheet.unanswered.some((u) => u.id === id && u.ack !== AI_USE)) { sheet.unanswered = sheet.unanswered.filter((u) => u.id !== id); asked.delete(id); }
      sheet.aiUseNever = (sheet.aiUseNever || []).filter((l) => labelKey(l) !== labelKey(f.label));
    }
    if (!f.required || known.has(id) || asked.has(id)) continue;
    // A pay question the live read found: nobody read it with the note, so the person answers it, for this job only.
    if (reading === 'pay' && !sourceOf(job, f)) { keepField(job, f); (job.fieldMap ||= {})[id] = { source: OTHER_PAY }; }
    // A required voluntary demographic field: asked in the session before the fill, as a plain question, never guessed.
    if (isEeo(f)) {
      if (f.requiredUnknown && (profile.eeoSkipped || []).includes(normLabel(f.label))) continue;
      const mine = (job.eeoAnswers || {})[id];
      if (mine && eeoTextOf(profile) && (!(f.options || []).length || f.options.includes(mine))) {
        sheet.fields.push({ id, label: f.label, value: mine, tag: 'fact', required: true });
        changed = true;
      } else if (!f.requiredUnknown) {
        (sheet.eeoFields ||= []).push({ id, label: f.label, options: f.options || [], required: true, noText: !eeoTextOf(profile) });
        sheet.eeoMissing = true;
      }
      continue;
    }
    // A field found only on the live form: the model that read the form says what it is (`kind`: legal or attest for an agreement, ai_use for a
    // box that says the person did not use AI, anything else for a question). Only that word lets the terms setting tick a required box (an
    // optional one stays blank). With no `kind`, the label words only make the field get asked, and only the person's own yes fills it. A
    // question about a fact is never ticked.
    if (reading === AI_USE) {
      const r = aiUseOf(f, overlay);
      if (r.value) { sheet.fields.push({ id, label: f.label, value: r.value, tag: 'ack', required: true, src: AI_USE }); changed = true; }
      else if (r.hold) (sheet.aiUseNever ||= []).push(f.label);
      else { sheet.unanswered.push({ id, label: f.label, why: AI_USE_WHY, ack: AI_USE, live: true, type: f.type, options: f.options || [] }); added.push(f.label); }
      continue;
    }
    const said = ACK_KINDS.includes(reading);
    const ack = said || AGREEMENT.test(f.label) ? ackOf(f) : null;
    const kind = ack ? 'legal' : null;
    if (kind && ((job.acks || {})[id] || (said && termsTick(job, profile, overlay, f)))) {
      sheet.fields.push({ id, label: f.label, value: ack.value, tag: 'ack', required: true, src: kind });
      changed = true;
    } else {
      // A consent keeps the live field's type and options, so its question offers the form's own decline answer ("No").
      sheet.unanswered.push(kind ? { id, label: f.label, why: 'needs the person\'s own yes', ack: kind, live: true, type: f.type, options: f.options || [] } : { id, label: f.label, why: 'required on the live form with no answer on the sheet', live: true, options: f.options || [], ...(hasParts(f) ? { type: f.type, parts: f.parts || null } : {}) });
      added.push(f.label);
    }
  }
  if (changed) sheet.hash = sheetHash(job, sheet);
  return added;
}
