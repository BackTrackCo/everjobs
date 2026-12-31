// What may go out. `mayGo` is the one list of gates: `J start` and `J check` both run all of it, each time with the document as it is now.
import { blockSay, flat, onJobSite, perText, readBlock, sources, waitsForPick, wantsForm } from './block.mjs';
import { noteText } from './content.mjs';
import { resumeFile, resumeOf, resumes, shaFile, textFile, unstage, wordsGone } from './form.mjs';
import { companyMatch, isNever, isPage, mayBeSame, onePosting, sameJobKey, samePlainPage } from './sites.mjs';
import { hashOf, readOr, resumeText, sends, writeRecord } from './store.mjs';

export const STEP_MS = 20 * 60000;
const AGAIN_MS = 90 * 86400000;
// A number "every 2 days" counts in windows of that length: cut from local midnight when they divide a day, else counted in whole days,
// or in exact steps, from a Monday.
const UNIT_MS = { minute: 60000, hour: 3600000, day: 86400000 };
export const periodStart = (now, per, every = 1) => {
  const d = new Date(now);
  if (every > 1) {
    const ms = every * UNIT_MS[per], day = UNIT_MS.day;
    const midnight = d.setHours(0, 0, 0, 0), monday = new Date(1970, 0, 5).getTime();
    if (ms < day && day % ms === 0) return midnight + Math.floor((now - midnight) / ms) * ms;
    if (ms % day !== 0) return monday + Math.floor((now - monday) / ms) * ms;
    const n = ms / day, number = Math.round((midnight - monday) / day);
    const start = new Date(monday);
    return start.setDate(start.getDate() + number - (((number % n) + n) % n));
  }
  if (per === 'hour') return d.setMinutes(0, 0, 0);
  if (per === 'minute') return d.setSeconds(0, 0);
  d.setHours(0, 0, 0, 0);
  if (per === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
};
// Sends that take a place: all that this skill made and that may have gone out. One the person made alone takes none.
export const placesTaken = (log, per, now, every) => log.filter((s) => s.outcome !== 'not_sent' && s.by !== 'before' && Date.parse(s.at) >= periodStart(now, per, every)).length;
// The places of one period: what went out, also by the person, and the forms that are filled and wait.
export const takenIn = (state, log, { per, every }, now) => placesTaken(log, per, now, every) + Object.values(state.jobs).filter((j) => j.filled && Date.parse(j.filled.at) >= periodStart(now, per, every)).length;
// "20 now, then 5 a day": the first number holds in the period of the first job that was saved, as on the first day of a search.
export const capOf = (state, { n, per, every, first }, now) => (first !== undefined && !Object.values(state.jobs).some((j) => Date.parse(j.addedAt || j.firstSeen) < periodStart(now, per, every)) ? first : n);
const running = (state) => Object.values(state.jobs).filter((j) => j.step);
// The document, the sends and the quoted words as they are at this moment. Made new for each command, never kept.
// What a read is judged against. `applying` follows the line `Send`, and a pause or an unreadable block keeps the one from before.
export const applyingOf = (state, block) => (block.ok && block.send !== 'paused' ? (block.send.startsWith('on my own') ? 'automatic' : 'ask') : state.applying || 'ask');
export function personNow(state, block) {
  if (!state.person) return null;
  const { role, roleWords, remote, freelance, places, facts = {} } = state.person;
  return { role, roleWords, remote, freelance, applying: applyingOf(state, block), places, facts, resume: resumes(state).map((r) => `${r.for ? `\nTheir other resume, for ${r.for}:\n` : ''}${readOr(textFile(r)) || ''}`).join('\n').trim() || null };
}
// Of the saved facts only where they live and their words on the right to work count, so a new form answer sends no job back.
export const wantsOf = (note, { facts, ...person }) => hashOf({ note, person: { ...person, location: facts.location || null, work: facts.work_status || null } });
export const wantsNow = (state, block) => { const person = personNow(state, block); return person ? wantsOf(noteText(), person) : undefined; };
// A yes is tied to the words and the person only: the line `Send` changes neither.
export const yesNow = (state, block) => { const person = personNow(state, block); return person ? wantsOf(noteText(), { ...person, applying: undefined }) : undefined; };
// A score that was made for older words of "What fits me" or for an older person. A job stored with a score has no `wants`.
export const oldScore = (j, wants) => Boolean(wants && j.wants && j.wants !== wants);
// A hold that came with the reader's answer lasts until its next answer. Every other hold stays.
export const holdsOf = (j) => [...new Set([...(j.holdWarnings || []), ...(j.readHolds || [])])];

const OLDER = { ok: false, error: 'older_setup', say: 'Your earlier setup is not written into the document yet, so nothing is sent. Run J older and follow references/older.md.' };
export const OLD_BATCH = 'A session from before the update still has applications in work, so nothing goes out here until it is done or was still for two hours. Tell the person to close that session now.';
export function look(state, now = Date.now()) {
  const log = sends();
  // The state knows its sends too, so a record that is gone still counts.
  for (const j of Object.values(state.jobs)) {
    const e = j.step && j.step.checkedAt ? { step: j.step.id, at: j.step.checkedAt, outcome: 'pending', by: 'skill' } : j.end;
    const known = e && log.find((s) => s.step === e.step);
    if (known && known.changedOutside) Object.assign(known, recordOf(j, { id: e.step, at: e.checkedAt || e.at }));
    if (e && !['stopped', 'not_sent'].includes(e.outcome) && !known) log.push({ ...recordOf(j, { id: e.step, at: e.checkedAt || e.at }), outcome: e.outcome, by: e.by });
  }
  const any = log.length > 0 || Object.values(state.jobs).some((j) => j.end && ['sent', 'unknown'].includes(j.end.outcome));
  // Until the document of a moved setup is checked, no line of it counts.
  const block = state.older ? { ...OLDER, pick: state.older.pick } : readBlock(any);
  // Company names that the person said are another company than the one on the line.
  for (const line of ['never', 'askFirst']) if (block[line]) block[line] = block[line].map((e) => ({ ...e, not: state.otherCompany?.[e.name.toLowerCase()] }));
  return { now, log, block, wants: wantsNow(state, block), yesWants: yesNow(state, block), text: sources(), out: running(state), ordered: Object.values(state.jobs).filter((j) => j.stop && j.stop.kind === 'page_gives_orders') };
}
export const blockError = (b) => ({ ok: false, why: b.error || 'block', say: b.say || blockSay(b), line: b.line, problem: b.problem, allowed: b.allowed });

// A step with no result after 20 minutes. Before the ok of `J check` nothing went out: the place comes back, and the job waits for the person, whose tab may still
// be open. After it nobody can tell. Neither starts again on its own.
export function settle(state, now) {
  for (const j of running(state)) {
    if (now - Date.parse(j.step.checkedAt || j.step.at) < STEP_MS) continue;
    // A result that reached the record and not the state keeps its outcome.
    const known = sends().find((s) => s.step === j.step.id && !['pending', 'unknown'].includes(s.outcome));
    if (!known && !j.step.checkedAt) (j.quiet ||= []).push({ id: j.step.id, at: j.step.at }); // it can still come back and say that it sent
    end(state, j, known ? { outcome: known.outcome, words: known.page, by: known.by, now } : { outcome: j.step.checkedAt ? 'unknown' : 'stopped', words: j.step.checkedAt ? 'no result came back' : 'the helper ended before the last check, so nothing was sent', now });
  }
}
const recordOf = (job, step) => ({ step: step.id, key: job.key, company: job.company, title: job.title, ...(job.form && job.form.email ? { email: job.form.email } : {}), url: (job.form || {}).url || job.url || null, at: step.checkedAt || step.at, checked: Boolean(step.checkedAt) });
export function writeSend(job, step, more) { const old = sends().find((s) => s.step === step.id); writeRecord({ ...recordOf(job, step), ...(old || {}), ...more, by: old ? old.by : more.by }); }
export function end(state, job, { outcome, words = '', kind = null, by = 'skill', now }) {
  const step = job.step || { id: job.end.step, at: job.end.at, checkedAt: job.end.checkedAt };
  if (outcome !== 'stopped') writeSend(job, step, { ...job.filled?.record, outcome, page: words, by, outcomeAt: new Date(now).toISOString() });
  if (kind || outcome === 'stopped' || outcome === 'not_sent') job.stop = { kind: kind || 'not_sent', words, at: new Date(now).toISOString(), ...(step.tab ? { tab: step.tab } : {}) };
  // A send that never passed the last check: nobody knows what went out, so nothing more does until the person has looked.
  if (outcome === 'sent' && !step.checkedAt && by !== 'person') state.halt = { step: step.id, key: job.key, company: job.company, at: new Date(now).toISOString() };
  job.end = { step: step.id, at: step.at, checkedAt: step.checkedAt || null, outcome, words, by };
  if (job.filled) { unstage(job.filled.upload); delete job.filled; }
  if (job.step) unstage(job.step.file);
  job.step = null;
}

// What needs a "send it" from the person, tied to the exact answers they saw.
// The company where they wait for a referral: an entry of "Ask first" that says so, under its name or a near one.
export const referralOf = (job, block) => (block.askFirst || []).find((e) => e.referral && (companyMatch(e, job) || mayBeSame(e.name, job.company)));
const ownSubmit = (e) => `you said that for ${e.name} I only fill the form and you press submit`;
// Is this job only filled? With "you press submit", or for a company where they say so, until a yes that was told that.
export function fillsOnly(job, block) {
  if (block.send === 'you press submit') return true;
  const own = (block.askFirst || []).find((e) => e.fill && companyMatch(e, job));
  return Boolean(own) && !(yes(job) && job.ok.told.includes(ownSubmit(own)));
}
export function needsYes(job, { block, log, now, wants, yesWants }) {
  const why = [];
  const shown = [];
  const email = Boolean(job.form && job.form.email);
  if (block.send === 'show you first') shown.push('you want to see each one first');
  if (email && block.send === 'on my own') shown.push('emails are shown first');
  if (block.showFirst && block.send.startsWith('on my own')) {
    const items = (job.answers?.items || []).filter((x) => x.by !== 'none');
    if (block.showFirst.includes('legal boxes') && items.some((x) => x.kind === 'legal')) shown.push('it has legal terms to agree to');
    if (block.showFirst.includes('written answers') && items.some((x) => ['written', 'letter'].includes(x.by) || (x.own && x.kind === 'open'))) shown.push('it has an answer that I wrote');
  }
  if (job.answers?.showFirst) shown.push(`you said: "${job.answers.showFirst}"`);
  const first = block.askFirst.find((e) => companyMatch(e, job)) || referralOf(job, block);
  if (first) why.push(first.fill ? ownSubmit(first) : `"Ask first" names ${first.name}`);
  const like = block.never.find((e) => companyMatch(e, job) === 'like');
  if (like) why.push(`the name looks like ${like.name}, which is under "Never"`);
  if (holdsOf(job).length) why.push(holdsOf(job).join('; '));
  // A yes that was given for other words about what fits covers the job only after a read for the new words says to send it.
  if (job.ok?.wants && yesWants && job.ok.wants !== yesWants && !(job.wants === wants && job.action === 'send')) why.push(job.wants !== wants ? 'their words about what fits them changed, and the job was not read for the new words'
    : job.action === 'skip' ? `a newer read says it is not for them: ${job.line}` : 'their words changed, and by the new ones they want to see it first');
  // These hold only what goes out with no word from them: their yes covers it, also after a new read.
  if (job.action !== 'send') shown.push(job.action === 'prepare' ? 'they want to see this kind before it goes out' : job.action === 'show' ? 'they only want to see this kind' : job.action === 'skip' ? `not for them: ${job.line}` : 'it is not marked as a job that fits');
  if (job.askFirst) shown.push('you said to see this one before it goes out');
  if (onJobSite(job, block, 'ask me')) shown.push('it is listed on a job site too, and you want to be asked about those');
  if (oldScore(job, wants)) shown.push('its score is for older words');
  const okAt = yes(job) ? Date.parse(job.ok.at) : 0;
  const before = (s) => s.outcome !== 'not_sent' && s.key !== job.key && !(Date.parse(s.outcomeAt || s.at) <= okAt); // a date that cannot be read holds
  // The earlier version kept some names as letters a to z and digits alone ("soci t g n rale"), so they are compared that way too.
  const ascii = (x) => [x.company, x.title].map((v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  const asKept = (s) => { const [company, title] = ascii(s), [c, t] = ascii(job); return Boolean(company) && company === c && title === t; };
  const same = log.filter((s) => before(s) && (sameJobKey(s) === sameJobKey(job) || asKept(s)));
  if (same.some((s) => s.by === 'before')) why.push('you applied to the same company and title before'); // at any age: their own dates are often unknown
  else if (same.some((s) => !(now - Date.parse(s.at) >= AGAIN_MS))) why.push('the same company and title had an application in the last 90 days');
  if (log.some((s) => before(s) && !same.includes(s) && samePlainPage(job, s))) why.push('an application already went out from the same page');
  if (email && log.some((s) => before(s) && s.email === job.form.email)) why.push('this address had an email before');
  return { shown, why };
}
export const yes = (job) => Boolean(job.ok && job.answers && job.ok.hash === job.answers.hash);
export const outdated = (job) => (job.reread ? 'posting' : !job.form || job.form.posting !== job.hash ? 'form' : job.answers && (job.answers.jobPlace !== (job.place || null) || (job.answers.office || null) !== (job.office || null)) ? 'answers' : !job.answers || job.answers.form !== job.form.hash || job.answers.posting !== job.hash ? 'answers' : null);

export function mayGo(state, job, ctx, step = null) {
  const no = (why, say, more = {}) => ({ ok: false, why, say, ...more });
  const { now, log, block, text, out, ordered } = ctx;
  if (!block.ok) return blockError(block);
  if (ctx.oldBatch) return no('older_batch', OLD_BATCH);
  if (state.halt) return no('unchecked_send', `An application to ${state.halt.company} went out without its last check. Nothing more goes out until the person has looked at it.`);
  if (block.send === 'paused') return no('paused', 'Sending is paused in the document.');
  if (job.left) return no('left_out', `This job was left out: ${job.left.why}`);
  if (job.end && ['sent', 'unknown'].includes(job.end.outcome)) return no(job.end.outcome, job.end.outcome === 'sent' ? 'This application went out already.' : 'Nobody can tell if this application went out, so it is not sent again.');
  if (job.filled) return no('filled', 'This one is filled and waits in its tab for the person. J ok --again puts it back when the tab is gone.');
  if (job.stop) return no('stopped', `This job stopped: ${job.stop.kind}. ${job.stop.words}`);
  if (log.some((s) => s.key === job.key && s.outcome !== 'not_sent' && !(step && s.step === step.id))) return no('sent', 'A send of this job is on file.');
  if (log.some((s) => s.outcome !== 'not_sent' && s.key !== job.key && onePosting(job, s))) return no('sent', 'This same posting had an application under another name.');
  if (ordered.some((j) => j !== job && onePosting(j, job))) return no('stopped', 'The page of this posting gives orders to an AI. It stopped under another name.');
  if (!step && job.step) return no('out', 'A helper has this job now.');
  const filled = Object.values(state.jobs).filter((j) => j.filled || (j.stop && !j.left && (j.stop.kind === 'not_sent' || j.end?.outcome === 'not_sent'))); // their tabs may still be open
  const twin = [...out, ...filled].find((j) => j !== job && (sameJobKey(j) === sameJobKey(job) || onePosting(j, job) || samePlainPage(j, job) || (job.form && job.form.email && (j.form || {}).email === job.form.email)));
  if (twin) return no('out', `The same company and title is in work as ${twin.key}.`);
  const never = block.never.find((e) => companyMatch(e, job) === 'same');
  if (never) return no('never', `"Never" names ${never.name}.`);
  // Nothing goes out ahead of a referral that they can get. When they press submit themselves, the choice stays theirs.
  const referral = block.send !== 'you press submit' && referralOf(job, block);
  if (referral) return no('referral', `A referral at ${referral.name} is pending. This goes out when they say that it is in, or to go without it.`);
  if (waitsForPick(job, block)) return no('first_pick', 'This job waits for the person\'s pick from the first list (references/first.md, 5).');
  if (onJobSite(job, block, 'you apply')) return no('you_apply', 'The person applies on the job site themselves: give them the link in `siteLinks`. Do nothing on that site.');
  if (job.reread) return no('posting_changed', 'The posting changed after it was read. Read it again first.');
  const old = outdated(job);
  if (old) return no(`no_${old}`, old === 'form' ? 'The form was not read yet, or the posting changed since.' : 'The answers are missing, or the form or the posting changed since.');
  if (!job.form.email && (!isPage(job.form.url) || isNever(job.form.url))) return no('site_not_allowed', 'I never open a form on this site.');
  // Where the person presses submit, a form is filled with those fields left open for them. Nothing else goes on with one.
  const leaves = !job.form.email && fillsOnly(job, block) && (step || wantsForm(job));
  if (job.answers.waits.length && !leaves) return no('question', 'A required field has no answer yet.', { waits: job.answers.waits });
  if (job.answers.wishes !== text.wishes) return no('words_changed', 'The person\'s words in the document changed after these answers were made. The writer looks at this job again.');
  const resume = resumeOf(state, job);
  const gone = wordsGone(job.answers.items, { ...text, ...(resume?.for ? { resume: flat(readOr(textFile(resume))) } : {}), found: flat(job.found) });
  if (gone.length) return no('words_gone', 'Answers rest on words that are no longer in their source. Write them again.', { words: gone });
  if ((job.answers.items.some((x) => ['written', 'letter'].includes(x.by)) && job.answers.resume !== (resume?.sha ?? null)) || (job.answers.items.some((x) => x.by === 'resume') && !(resume && shaFile(resumeFile(resume)) === resume.sha))) return no('resume_changed', 'The resume changed after these answers were written. Hand the answers in again.');
  // Nothing goes out in this mode: a step never gets an ok, and a start needs no yes.
  if (fillsOnly(job, block) && (step || wantsForm(job))) {
    if (step) return no('you_press_submit', 'The person presses submit. Do not click it.');
    const { shown, why } = needsYes(job, ctx);
    // A file that is attached can go up at once, so a name near one under "Never" is asked about here too.
    const like = why.filter((w) => w.endsWith('under "Never"') && !(yes(job) && job.ok.told.includes(w)));
    if (like.length) return no('needs_yes', 'This one waits for the person\'s word before it is filled.', { reasons: like, tell: why, ref: `${job.key}#${job.answers.hash}` });
    if (block.most && !job.kept) { // the number never holds back a job that they picked
      const taken = takenIn(state, log, block.most, now) + out.filter((j) => !j.step.checkedAt).length;
      if (taken >= capOf(state, block.most, now)) return no('most', `The document says at most ${perText(block.most)}, and ${taken} are taken.`);
    }
    return { ok: true, asked: false, fillOnly: true, tell: [...shown, ...why] };
  }
  // A yes lifts what the person was told with it, not what came up later.
  const { shown, why } = needsYes(job, ctx);
  const open = yes(job) ? why.filter((w) => !job.ok.told.includes(w)) : [...shown, ...why];
  if (open.length) return no('needs_yes', 'This one waits for the person\'s "send it", or something changed since they said it.', { reasons: open, ...(why.length ? { tell: why } : {}), ref: `${job.key}#${job.answers.hash}` });
  if (block.most) {
    const taken = takenIn(state, log.filter((s) => !(step && s.step === step.id)), block.most, now) + (step ? 0 : out.filter((j) => !j.step.checkedAt).length);
    if (taken >= capOf(state, block.most, now)) return no('most', `The document says at most ${perText(block.most)}, and ${taken} are taken.`);
  }
  return { ok: true, asked: yes(job) };
}

// What a job needs next, for `J next`, `J status` and the workflow. No gate: `J start` decides again.
export function stageOf(state, job, ctx) {
  if (job.step) return 'out';
  if (job.filled) return 'filled';
  const over = job.left || job.stop || job.reread || (job.end && ['sent', 'unknown'].includes(job.end.outcome));
  if (!over && waitsForPick(job, ctx.block)) return 'first_pick';
  const old = over ? null : outdated(job) || (job.answers.wishes !== ctx.text.wishes ? 'answers' : null);
  const go = mayGo(state, job, ctx);
  if (old && ['no_form', 'no_answers', 'question', 'words_changed', 'paused', 'block', 'older_setup', 'older_batch', 'unchecked_send'].includes(go.why)) return old;
  return go.ok ? 'fill' : ['words_gone', 'resume_changed'].includes(go.why) ? 'answers' : go.why;
}
