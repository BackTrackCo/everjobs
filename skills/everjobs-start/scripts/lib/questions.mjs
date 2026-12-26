// The questions, as data for Claude Code's question tool (AskUserQuestion). In an attended turn, every question that has
// choices goes through it, never as a list in prose: 1 to 4 questions per call, 2 to 4 options each, a short label and a
// one-line description, the default first and labelled "(Recommended)" (or "(from your resume)" for a resume guess). A question
// whose answer only the person knows has no default and no marker (NO_MARKER); the number of positions has no marker either, and its first option is the default.
// The tool adds its own free-text answer; no question or option text names it. A choice is only for a question whose options
// usually hold the answer: a typed answer (a place, a phone, pay, an address, a name) is a plain question, `{plain}`, with the
// guess in its text. Never in an unattended turn: nobody can answer there.
import { graph } from './graph.mjs';
import { fmt } from './prices.mjs';
import { intervalMsOf, intervalWords } from './schedule.mjs';
import { AI_USE, OTHER_PAY, WANTED_PAY, ackOf, isBound, sourceOf } from './sheet.mjs';
import { askedAs } from './fields.mjs';
import { givenResumeText } from './personal.mjs';
import { ASKS, aboutLine } from './facts.mjs';
import { AUTO_DEFAULT, MODES, MODE_ORDER, RECORD_MODE, modeKey, modeOf, permits } from './modes.mjs';
import { placesOf, remoteOf } from './profile.mjs';
import { hostOf } from './platforms.mjs';
const q = (header, question, options, multiSelect = false) => ({ header, question, multiSelect, options });

// Options that need Claude in Chrome get a note when it is off in this session (`J chrome set off`), and the question says so
// once. The pick is still recorded.
export const CHROME_NOTE = 'Needs Claude in Chrome, which is off in this session.';
export const CHROME_SENTENCE = 'Claude in Chrome is off in this session; options marked need it.';
const needing = (label, set) => set.some((p) => label.startsWith(p));
export function chromeQ(header, question, options, { chromeOff = false, needs = [], multiSelect = false } = {}) {
  const noted = chromeOff && options.some((o) => needing(o.label, needs));
  return q(header, noted ? `${question} ${CHROME_SENTENCE}` : question, options.map((o) => (chromeOff && needing(o.label, needs) ? { ...o, description: `${o.description} ${CHROME_NOTE}` } : o)), multiSelect);
}
const plain = (text) => ({ plain: text });

// The four parts of the plan as choices: one alone for a later change (`J ask plan --part`), or all four (`J ask start`). Remote Control
// is a reminder line, not a question.
const RC_FIRST = 'Type /rc to follow along on your phone.';
const ACTIONS = '"Push when actions required"';
const DECIDES = '"Push when Claude decides"';
// The /config sentence names only the settings that are not known to be on (`on`: true, false or null for unknown).
export function configSentence({ input = null, agent = null } = {}) {
  const need = [input === true ? null : ACTIONS, agent === true ? null : DECIDES].filter(Boolean);
  if (!need.length) return null;
  const why = need.length === 2 ? 'questions and updates' : need[0] === ACTIONS ? 'questions' : 'updates';
  return `Then open /config and turn on ${need.join(' and ')}, so ${why} reach your phone.`;
}
// Built from what is known (the two push settings read from Claude Code's config by pushSettings(), Remote Control as the model
// recorded it, and whether a push was ever sent), never a question, at most once per start. The /rc sentence only while Remote
// Control is unknown and no push was sent; the /config sentence only for a setting that is off or unknown; none with both on and
// Remote Control on. A sent push proves Remote Control and "Push when Claude decides" are on, whatever the file says.
export function rcReminder({ rc = 'unknown', pushSent = false, settings = {} } = {}) {
  const known = { input: settings.input ?? null, agent: pushSent ? true : settings.agent ?? null };
  const first = rc !== 'on' && !pushSent ? RC_FIRST : null;
  const second = configSentence(known);
  return [first, second].filter(Boolean).join(' ') || null;
}
// What to say at a push that came back "not sent", once: off (the push setting is off) the /config sentence, from the file as
// the file as it stands, with "Push when Claude decides" named since the push says it is off; none (no transport) both sentences; present
// (the person is at the terminal) nothing.
export const rcAtPush = (reason, settings = {}) => (reason === 'off' ? configSentence({ input: settings.input ?? null, agent: false }) : reason === 'none' ? `${RC_FIRST} ${configSentence({ input: settings.input ?? null, agent: false })}` : null);

export function startQuestions({ chromeOff = false, rc = 'unknown', pushSent = false, settings = {} } = {}) {
  const [usual, more, most] = [graph().search.recommended, ...graph().search.larger];
  const sized = (n) => `${n.first} now, ${n.perRound} each round`;
  return {
    questions: [
      chromeQ('Apply mode', 'How should applications go out?', ['attended', 'auto', 'fill_only', 'open_only'].map((k, i) => ({ label: `${MODES[k].name}${i ? '' : ' (Recommended)'}`, description: `I ${MODES[k].say()}.` })), { chromeOff, needs: [MODES.attended.name, MODES.auto.name, MODES.fill_only.name] }),
      q('Search', 'How often should I search for jobs? Any interval works, for example every 3 hours.', [
        { label: 'Every day (Recommended)', description: 'One search a day. With Tenjin your session plans it and short helper runs do it, which uses some Claude usage, plus the router\'s price for each paid search; without it, one Haiku run (usage not measured yet).' },
        { label: 'Every few hours', description: 'A search every 3 hours, or the hours you name. Each search is a round with its own number of new jobs, so a shorter interval costs more Claude usage and more paid searches.' },
        { label: 'Twice a day', description: 'Two searches a day, each a round with its own number of new jobs. Without Tenjin, about twice the Haiku usage of a daily search.' },
        { label: 'Once a week', description: 'One search a week, a round for a week of postings. Without Tenjin, about a seventh of the Haiku usage of a daily search.' },
      ]),
      q('Positions', 'How many new jobs should I make ready in each round?', [
        { label: sized(usual), description: `Up to ${usual.first} jobs from the last two weeks on the first round, then up to ${usual.perRound} new jobs in each round after.` },
        { label: sized(more), description: `Up to ${more.first} jobs from the last two weeks on the first round, then up to ${more.perRound} new jobs in each round after.` },
        { label: sized(most), description: `A big push: up to ${most.first} jobs from the last two weeks on the first round, then up to ${most.perRound} new jobs in each round after.` },
        { label: 'As many as possible', description: 'Every job that fits, in every round, with no number set. Tenjin\'s daily limit stays as the guard.' },
      ]),
      q('Where', 'Where do you prefer to apply?', [
        { label: 'Employer\'s site (Recommended)', description: 'I apply on the employer\'s own application page where I can, in the way you chose.' },
        { label: 'A job site, I apply', description: 'For a job on LinkedIn, Indeed, YC or another job site, I open the job\'s page there in your browser and give you the answers; you apply there. I do nothing on that site.' },
        { label: 'Ask me each job', description: 'For a job that is on a job site and on an employer site, I ask which one with the application.' },
      ]),
    ],
    reminder: rcReminder({ rc, pushSent, settings }),
  };
}

// Setup, after the resume: two plain messages, never question-tool calls (`J ask plan`). `first` says what the agent read from the resume
// (it writes the list in place of the <...> line) and asks the three quick ones; `second` says what the skill can do, the default start
// and how many jobs it looks for. The person answers each in their own words. The agent records the way their answer fits with `record`
// (`modes` says what each `--mode` means; there is no lookup from a phrase to a mode). A part is changed later with its own question
// (`J ask plan --part mode|frequency|positions|where`, from startQuestions above).
export const PLAN_DEFAULTS = { mode: 'attended', frequency: 'daily', where: 'employer' };
const FIRST_MESSAGE = `Here's what I got from your resume:
- <what you read, in a few short lines: their role and years, what they work on, and the roles you will look for and skip>

A few quick ones before I start:
1. Where do you want to work? Is remote OK?
2. Where would you need a visa or sponsorship?
3. Anything else? Pay, company size, things to skip?`;
// What each `--mode` means, numbered as the message lists it, so a number names one. The agent reads the answer in the person's own words.
const PLAN_MODES = Object.fromEntries(MODE_ORDER.map((k, i) => [RECORD_MODE[k], `${i + 1}. ${MODES[k].say()}`]));
const PLAN_NEXT = 'Say `first` as one plain message, with what you read from the resume in place of its <...> line, and wait; save the answers (references/setup.md step 4). Then say `second` as printed, as one plain message, and wait. Run `record` with the way their answer fits and their words (step 5).';
// What a stored positions rule says in words, for the saved plan (an imported or earlier rule is shown, never replaced by the default).
const positionsWords = (rule) => {
  const v = rule && rule.value;
  if (v === 'none') return 'as many as possible, with no number set';
  if (v && typeof v === 'object') {
    const each = v.perRound !== undefined ? v.perRound : v.perDay; // the same fallback as the code that runs the rule (apply.mjs)
    return `${Number.isInteger(v.catchUp) ? `${v.catchUp} jobs now, then ` : ''}${each === 'none' || each === null || each === undefined ? 'no limit' : `up to ${each}`} in each round`;
  }
  return `up to ${v} in each round`;
};
const positionsRuleOf = (overlay) => (overlay && overlay.rules || []).find((r) => r.effect === 'period_max') || null;
// How often, as a phrase that follows "I'll look" ("every day", "every 3 hours", "once a week").
const everyWords = (frequency) => intervalWords(frequency).replace('once a day', 'every day');
// How many jobs, as the setup messages say it: the positions rule, or graph.json's recommended numbers when none is set; "a day" for a
// daily search and "each time" for any other interval. `jobs` names the jobs in the first part ("up to 20 jobs now").
export function countWords(rule, frequency = PLAN_DEFAULTS.frequency, { jobs = false } = {}) {
  const rec = graph().search.recommended;
  const v = rule ? rule.value : { catchUp: rec.first, perRound: rec.perRound };
  if (v === 'none' || v === null || v === undefined) return 'as many jobs as fit, with no number set';
  const each = frequency === 'daily' ? 'a day' : 'each time';
  const per = typeof v === 'object' ? (v.perRound !== undefined ? v.perRound : v.perDay) : v; // the same fallback as apply.mjs
  const open = per === 'none' || per === null || per === undefined;
  if (typeof v === 'object' && Number.isInteger(v.catchUp)) return `up to ${v.catchUp}${jobs ? ' jobs' : ''} now, then ${open ? 'every new one that fits' : `up to ${per} new ones ${each}`}`;
  return open ? 'every new job that fits' : `up to ${per} new jobs ${each}`;
}
export function planQuestion({ overlay = { rules: [] }, chromeOff = false } = {}) {
  const rule = positionsRuleOf(overlay);
  const rec = graph().search.recommended;
  const second = `Got it. Here's what I can do:
${Object.entries(PLAN_MODES).map(([mode, line]) => (mode === PLAN_DEFAULTS.mode ? `${line} (default)` : line)).join('\n')}

By default:
- For the first search, I'll just show you the best jobs. You pick, and I get going on the ones you keep. Once I have enough info, I'll do ${Object.keys(PLAN_MODES).indexOf(PLAN_DEFAULTS.mode) + 1}.
- I'll look ${everyWords(PLAN_DEFAULTS.frequency)}: ${countWords(rule, PLAN_DEFAULTS.frequency, { jobs: true })}.

Please let me know what you prefer and if you like to change any default behavior`;
  return {
    first: FIRST_MESSAGE,
    second: chromeOff ? `${second}\n\nClaude in Chrome is off in this session; filling and sending need it.` : second,
    modes: PLAN_MODES,
    record: `J start record --mode <mode> --frequency ${PLAN_DEFAULTS.frequency} --where ${PLAN_DEFAULTS.where} [--also <the J ask auto value, with auto_no_new>] [--no-pick] [--later "<when to offer more, in their words>"] --words "<their words>"`,
    next: PLAN_NEXT,
  };
}
// The person's name as setup saved it from the resume (the first_name and last_name facts); empty until then.
const nameOf = (profile = {}) => [(profile.facts || {}).first_name, (profile.facts || {}).last_name].map((x) => String(x || '').trim()).filter(Boolean).join(' ');
const workWords = (profile = {}) => { const r = remoteOf(profile); return r === false ? 'in person or hybrid' : r === true ? (placesOf(profile).length ? 'in person, hybrid or remote' : 'remote') : ''; };
// The saved plan in lines, from what the person's setup recorded (the apply mode, the frequency, the positions rule and where to apply),
// never the defaults. Shown at the start of a session as information; it asks nothing.
const WHERE_WORDS = { employer: "on the employer's own site", site: 'on the job site, where I give you the answers and you apply', ask: 'I ask which one for each job on a job site' };
export function savedPlanFacts(profile = {}, overlay = { rules: [] }) {
  const s = profile.search || {};
  const places = placesOf(profile).join(', ');
  const rec = graph().search.recommended;
  const rule = positionsRuleOf(overlay);
  return [
    ...(nameOf(profile) ? [`Name: ${nameOf(profile)}`] : []),
    `Jobs: ${s.role || 'your role'}${places ? ` in ${places}` : ''}`,
    ...(workWords(profile) ? [`Work: ${workWords(profile)}`] : []),
    `Applying: I ${modeOf(profile.applyMode).say(profile.autoAllow || [])}`,
    `Searching: ${everyWords(profile.frequency || PLAN_DEFAULTS.frequency)}`,
    rule ? `New jobs: ${positionsWords(rule)}` : `New jobs: ${rec.first} jobs now, then up to ${rec.perRound} in each round`,
    `Where: ${WHERE_WORDS[(profile.apply || {}).where] || WHERE_WORDS.employer}`,
  ];
}
// The message said after setup, and the line after a later change: what everjobs understood, so a wrong guess shows before the search. The
// roles, the places, in person, hybrid or remote, how many jobs, how it applies and where. `pick` is true when setup ends at a pick,
// false when the person skipped it (`--no-pick`), null on a later change; `testForm` is true while no dry run is confirmed. The first
// record adds the searching line and the phone tip (`reminder`, from rcReminder: none when Remote Control is on or a push was sent).
export const listWords = (xs, and = 'and') => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${and} ${xs[xs.length - 1]}`);
const WHERE_SAY = { site: ' For a job on a job site, I give you the answers to apply there.', ask: ' When a job is also on a job site, I ask you where to apply.' };
export const SEARCHING_LINE = 'Looking now. It takes 10 to 25 minutes, and nothing gets sent. You can step away while your laptop stays awake.';
export function planSay({ profile = {}, overlay = { rules: [] }, pick = null, testForm = false, first = false, reminder = null } = {}) {
  const s = profile.search || {};
  const frequency = profile.frequency || PLAN_DEFAULTS.frequency;
  const where = (profile.apply || {}).where || PLAN_DEFAULTS.where;
  const places = placesOf(profile);
  const work = workWords(profile);
  const roles = listWords([...new Set([s.role, ...(s.variants || [])].filter((r) => typeof r === 'string' && r.trim()))]);
  const what = `${work === 'remote' ? 'remote ' : ''}${roles ? `${roles} jobs` : 'jobs'}${places.length ? ` in ${listWords(places)}` : ''}${work && work !== 'remote' ? `, ${work}` : ''}`;
  const when = everyWords(frequency);
  const more = (intervalMsOf(frequency) || 0) < intervalMsOf('daily') ? ' More checks use more of your Claude usage.' : '';
  const mode = modeKey(profile.applyMode);
  const how = MODES[mode].back({ ownSite: where === 'employer', pick, testForm, allow: profile.autoAllow || [] }) + (mode === 'open_only' ? '' : WHERE_SAY[where] || '');
  const line = `Got it. ${when[0].toUpperCase()}${when.slice(1)} I'll look for ${what}: ${countWords(positionsRuleOf(overlay), frequency)}.${more} ${how}`;
  return first ? `${line}\n\n${SEARCHING_LINE}${reminder ? ` ${reminder}` : ''}` : line;
}
// After the person picks Send automatically (in setup or as a later change): one short card. Its default answer ticks the legal checkboxes and
// holds new answers; the other two picks change one each and go together. `also` is the `J start record --also` value for each answer.
export function autoQuestion() {
  return {
    questions: [q('On my own', `By default, I tick the legal checkboxes on forms for you. ${permits(AUTO_DEFAULT).rest} Want to change that?`, [
      { label: 'Keep that (Recommended)', description: 'I tick the legal checkboxes. Other new answers wait.' },
      { label: 'Also send my answers', description: 'No yes for new answers.' },
      { label: 'Ask me about terms too', description: 'Legal checkboxes wait for your approval.' },
    ], true)],
    also: { 'Keep that': 'terms', 'Also send my answers': 'terms,answers', 'Ask me about terms too': 'none', 'Also send my answers + Ask me about terms too': 'answers' },
    next: 'record with J start record --also <the value in `also` for their picks>; no tick is "Keep that"; ask once if "Keep that" comes with another pick',
  };
}
export function planPartQuestion(part, opts = {}) {
  const idx = { mode: 0, frequency: 1, positions: 2, where: 3 }[part];
  if (idx === undefined) return null;
  const all = startQuestions(opts);
  return { questions: [all.questions[idx]] };
}

export function oldCopyQuestion() {
  return {
    questions: [q('Old copy', 'An old copy of Job Search is still installed next to the everjobs plugin. May I remove the old copy? Your resume, applications and writing rules stay where they are.', [
      { label: 'Yes, remove the old copy', description: 'I remove it now, and the next Claude Code session loads only the plugin.' },
      { label: 'Not now', description: 'I leave it and ask again in 7 days.' },
    ])],
  };
}

export function autoUpdateQuestion() {
  return {
    questions: [q('Updates', 'May I turn on updates for the everjobs plugin?', [
      { label: 'Yes, turn on updates', description: 'I turn on auto-update for the eververb catalog in your Claude Code settings. Once installed, a new version takes over after any open batch finishes.' },
      { label: 'No, keep them off', description: 'I leave updates off and do not ask again. You can turn them on later in /plugin, on the Marketplaces tab, under eververb.' },
    ])],
  };
}

// Optional freelance/contract search track: same search settings and cadence, finding only (never auto-applies on ban-risk marketplaces).
export function freelanceQuestion() {
  return {
    questions: [q('Freelance', 'Should I also search for freelance and contract work?', [
      { label: 'Regular roles only (Recommended)', description: 'Search regular job postings only.' },
      { label: 'Yes, also search freelance', description: 'Find freelance and contract work alongside regular jobs, using the same settings. Never auto-applies on freelance marketplaces.' },
      { label: 'Freelance & contract only', description: 'Find freelance, contract and fractional gigs only, using the same settings. Never auto-applies on freelance marketplaces.' },
    ])],
  };
}

// The role, place or remote, only when the resume really leaves it open: the guess first, the next best second.
export function resumeChoiceQuestion({ header, question, guess, next, source = 'resume' }) {
  const from = source === 'LinkedIn' ? 'LinkedIn' : 'resume';
  return { questions: [q(header, question, [{ label: `${guess} (from your ${from})`, description: `The best reading of your ${from === 'LinkedIn' ? 'LinkedIn profile, which has no job titles' : 'resume'}. No answer means this one.` }, { label: next, description: 'The next best reading.' }])] };
}

// Asked the first time the person asks for contacts. The answer is kept as the contact_count rule.
export function contactsCountQuestion() {
  const cost = `The free ways are a Haiku step; the router\'s people search runs in code at the router\'s price for each job the free ways left without a contact, plus a company lookup (about ${fmt(graph().prices.needs.company_lookup.estimateCents)}) for a job whose website is not known.`;
  return { questions: [q('Contacts', 'For how many jobs should I find someone to write to?', [
    { label: `${graph().contacts.recommended} jobs (Recommended)`, description: `The ${graph().contacts.recommended} best-fitting jobs each week. ${cost}` },
    { label: `${graph().contacts.larger} jobs`, description: `The ${graph().contacts.larger} best-fitting jobs each week, about twice the work and router price. ${cost}` },
    { label: 'Every job that passed review', description: `One round of contacts per job that passed review, the most work. ${cost}` },
  ])] };
}

// The voluntary demographic fields (gender, race or ethnicity, veteran status, disability) are never a choice question: the answers
// are the person's own text. At the first form that has them the skill asks this one plain question, built here, naming the fields
// this form asks. The answer is saved as text (`J eeo set`); on later forms the browser step matches it to the form's own options,
// and a field the text does not answer is asked again, plainly, with only that field (`fields` of one). An optional field is marked optional and can be skipped; a skip is saved, so a later form does not ask about it again.
export function eeoPlainQuestion({ fields = [], company = '' } = {}) {
  const names = fields.map((f) => (typeof f === 'string' ? f : `${f.label}${f.required === false ? ' (optional)' : ''}`)).filter(Boolean);
  const optional = fields.some((f) => typeof f !== 'string' && f.required === false);
  const skip = optional ? ' A field marked optional can also be skipped: say skip.' : '';
  if (!names.length) return plain(`The form asks some voluntary demographic questions. Answer each in your own words, or say decline.${skip}`);
  return plain(`${company ? `The ${company} form` : 'The form'} asks these voluntary demographic questions: ${names.join('; ')}. Answer each one in your own words, or say decline.${skip} I keep your words and match them to each form's own options.`);
}

// Once, before the first writer call: the person's own writing, so the writer can match its style. Optional.
export function writingSampleQuestion(profile = null) {
  const resume = profile ? givenResumeText(profile) : '';
  return { questions: [q('Writing', 'Would you like the writer to match your voice? You can review short excerpts before sharing them with Claude Opus or, if paid writing is on, Tenjin’s writer.', [
    { label: 'Paste some of my writing (Recommended)', description: 'Paste an email, cover letter or post you wrote. Leave out private details.' },
    ...(resume ? [{ label: 'Use my resume', description: 'Preview an excerpt from your resume for vocabulary and tone.' }] : []),
    { label: 'Give a file', description: 'Drag in a file, or name a path.' },
    { label: 'Skip', description: 'Write without a sample. You can add one later.' },
  ])] };
}

// A separate choice because users of older versions agreed only to a summary.
export function writingExcerptsQuestion() {
  return { questions: [q('Excerpts', 'May I include the excerpts you just reviewed in future writing requests? Up to 200 of your actual words can go to Claude Opus or, with paid writing, to Tenjin’s writer. You can stop sharing at any time.', [
    { label: 'Keep private', description: 'Write without these excerpts. Keep the samples on this computer.' },
    { label: 'Share these excerpts', description: 'Use the matching examples for voice only. Changes will need a new review.' },
  ])] };
}
// A missing fact with fixed answers (for example work authorization): a choice only with the form's own options, word for
// word, when they fit (at most 3, plus "Skip this job"); otherwise a plain question that lists them. One without fixed answers
// (a phone number, pay) is always a plain question.
// A question whose answer depends on its job (`perJob`: the right to work, pay, a referral, where the job was found) is answered for this
// job only, never reused.
export function factQuestion({ label, about = '', options = [], perJob = false }) {
  const opts = options.filter(Boolean);
  const why = about ? ` ${aboutLine(about)}` : '';
  const reuse = perJob ? '' : ', and reuse it for the same question';
  if (opts.length >= 2 && opts.length <= 3) return { questions: [q('Missing fact', `A form asks: ${label}${why}`, [...opts.map((o) => ({ label: o, description: `Answer "${o}" for "${label}"${reuse}.` })), { label: 'Skip this job', description: 'Do not apply to this job.' }])] };
  return plain(`A form asks: ${label}${why}${opts.length ? ` Its options are: ${opts.join('; ')}.` : ''} What should I answer? Or say skip to leave the job.`);
}

// A place the resume does not give, or a role with no clear guess: a plain question with the guess in its text.
export function placeQuestion({ guess = '', remote = false } = {}) {
  return plain(guess ? `From your resume I would search ${guess}${remote ? ' and remote' : ''}. Where should I search?` : 'Where should I search for jobs? A city, or remote.');
}
export function roleQuestion({ guess = '' } = {}) {
  return plain(guess ? `From your resume I would search for ${guess}. Which role should I search for?` : 'Which role should I search for?');
}

// A form's own legal acknowledgement (a privacy notice, terms to accept): its own question, with the form's whole text and link,
// because accepting terms needs the person's own yes. Never part of an approval. A box Send automatically ticks with the terms permission
// never reaches it (sheet.mjs termsTick). It can also be declined with the form's own decline
// option (`decline`, such as "No"), required or not; an optional one with no such option can be left blank.
// A list's agreeing option is named word for word: a yes picks exactly that answer on the form.
export function acknowledgeQuestion({ company, text, link = null, optional = false, decline = null, agree = null }) {
  return { questions: [q('Terms', `The ${company} form asks you to accept: ${String(text).trim()}${link ? ` (${link})` : ''}${agree && agree !== 'checked' ? `. Your yes picks the form's answer "${agree}".` : ''}`, [
    { label: 'Yes, I accept', description: 'Records your own yes to that text for this form; I never accept terms for you.' },
    ...(decline ? [{ label: `Answer "${decline}"`, description: 'Gives the form\'s own answer that declines, and goes on with this job.' }] : optional ? [{ label: 'Leave it blank', description: 'The field is optional: it stays empty, and this job goes on.' }] : []),
    { label: 'Skip this job', description: 'Do not apply to this job.' },
  ])] };
}

// A box that says the person did not use AI (sheet.mjs aiUseOf): asked the first time a form requires one, with the form's own words
// and answers (`yes` and `no` from ackOf; a box to tick has no `no`). The answer is the person's choice for every form (`J rules add
// --effect ai_use`: the first option is always, the second never), never a yes for this job only, and nothing is recommended: it is
// theirs to make.
export function aiUseQuestion({ company, text, yes = null, no = null }) {
  const said = `"${String(text).trim()}" I'm an AI filling in your forms.`;
  const skip = { label: 'Skip this job', description: 'I ask again at the next form like this.' };
  return { questions: [no
    ? q('AI use', `${company} asks: ${said} Should I answer "${yes}" or "${no}"? I'll do the same on every form like this.`, [
      { label: `Answer "${yes}"`, description: 'On every form that asks.' },
      { label: `Answer "${no}"`, description: `The form still goes out with "${no}". A form with no such answer waits for you.` },
      skip,
    ])
    : q('AI use', `${company} asks you to confirm: ${said} Should I tick it? I'll do the same on every form like this.`, [
      { label: 'Tick it', description: 'On every form that asks.' },
      { label: 'Leave it blank', description: 'A form that requires it isn\'t sent. You can apply there yourself.' },
      skip,
    ])] };
}

// The form field an open entry of a sheet asks about. A consent found only on the live form is not in job.questions: its own entry
// carries the live type and options.
const formOf = (job, u) => (job.questions || []).find((x) => x.id === u.id) || (u.live && u.ack ? { id: u.id, label: u.label, type: u.type, options: u.options, required: true } : {});
const aiUseCard = (job, u, form = formOf(job, u)) => aiUseQuestion({ company: job.company, text: u.label, yes: (ackOf(form) || {}).value, no: (ackOf(form) || {}).decline });
// What a pick on an open AI use card saves (`J rules add --effect ai_use --from-choice`): the first option is "always", the second
// "never", and "Skip this job" ("skip") saves nothing. Null for a label that no open card offers, or that means both, so a rule saved
// from a pick is the pick.
const AI_USE_PICKS = ['always', 'never', 'skip'];
export function aiUseChoice(state, label) {
  const picks = new Set();
  for (const job of Object.values(state.jobs || {})) {
    for (const u of ((job.sheet && job.sheet.unanswered) || []).filter((x) => x.ack === AI_USE)) {
      aiUseCard(job, u).questions[0].options.forEach((o, i) => { if (o.label === String(label).trim()) picks.add(AI_USE_PICKS[i]); });
    }
  }
  return picks.size === 1 ? [...picks][0] : null;
}

export function sheetYesQuestion({ company, title }) {
  return { questions: [q('Apply', `Apply to ${title} at ${company} with the sheet shown above?`, [
    { label: 'Yes, apply (Recommended)', description: 'Records your yes for this job and this exact sheet.' },
    { label: 'Not this one', description: 'Skip this job.' },
  ])] };
}

// The round's email drafts, shown after they are ready: multi-select questions of up to 4 options each (the tool's limits, 16
// drafts at most), each option a recipient and a subject. More than 16: send all, none, or the numbers through Other.
export function emailBatchQuestion(all, group = null) {
  const drafts = group === null ? all : all.slice(group * 16, group * 16 + 16);
  if (drafts.length > 16) {
    return { questions: [q('Emails', `${drafts.length} email drafts are ready, each to an address the poster published. Which should go?`, [
      { label: `Yes, send all ${drafts.length}`, description: 'Every draft goes from your Gmail, once per address.' },
      { label: 'Pick in groups of 16', description: 'Tick the drafts to send, 16 at a time.' },
      { label: 'None', description: 'Send nothing; the drafts stay for the report.' },
    ])] };
  }
  const chunks = [];
  for (let i = 0; i < drafts.length; i += 4) chunks.push(drafts.slice(i, i + 4));
  return { questions: chunks.map((c, i) => q(`Emails ${i + 1}`, 'Tick the drafts to send from your Gmail; the rest are not sent.', [...c.map((d) => ({ label: String(d.to).slice(0, 60), description: String(d.subject || d.employer || 'no subject').replace(/\n/g, ' ').slice(0, 90) })), ...(c.length < 2 ? [{ label: 'None of these', description: 'Tick this, or nothing, to send none of the drafts above.' }] : [])], true)), ids: drafts.map((d) => d.id) };
}
// Asked once, when the first email batch is ready.
export function emailModeQuestion() {
  return { questions: [q('Email', 'How should intro emails to published addresses go out?', [
    { label: 'Ask me each batch (Recommended)', description: 'You see each batch of drafts and tick the ones to send.' },
    { label: 'Send without asking, within my rules', description: 'Sends in the round with no yes, only to published addresses, once per address; revoke any time.' },
  ])] };
}

// One prepared application, attended: the first question about a job is its approval, with the prepared application shown
// (the fields, any new answer in full, the warnings). A fact the form needs that the profile lacks is asked in the same call,
// with its fixed answers and "Skip this job"; one with no fixed answers comes back as a plain question. The answer is saved as
// a fact (`J approve <key> --facts`), the sheet is completed, and the yes covers the completed sheet.
// `path` is 'ask' when the job is on a job site and on an employer site and the person chose "Ask me each job": the choice joins
// the approval call, and a job-site pick means the person applies there (the skill opens the page and does nothing on it).
// The facts of a near hold (guards.mjs `nearHold`), for the model to say in its own words.
const nearFacts = (n) => `${n.company} is close to the guarded ${n.guard} (${n.effect}) and waits for the person's yes`;
export function approvalQuestions(job, path = 'employer', { chromeOff = false, referral = null, near = null } = {}) {
  // A filled form waiting for the person (`fill_ready`): the person may be on the phone, so the notice offers "Submit it now",
  // checked by `J may-submit` on the unchanged sheet hash, next to "I'll submit in Chrome" and "Not this one".
  if (job.fillReady) {
    return { application: (job.sheet.fields || []).map((f) => `${askedAs(f)}: ${f.tag === 'upload' ? 'your resume' : f.value} (${f.tag.replace('_', ' ')})`), questions: [chromeQ('Submit', `${job.title} at ${job.company} is filled and waiting. Submit it now?`, [
      { label: 'Submit it now (Recommended)', description: 'Records your yes for this exact sheet; the form is checked once more and then submitted, filled again first if the tab was closed.' },
      { label: 'I\'ll submit in Chrome', description: 'Nothing is submitted; you press submit in the open tab and tell me.' },
      { label: 'Not this one', description: 'Skip this job.' },
    ], { chromeOff, needs: ['Submit it now'] })], plain: [], next: 'record with J approve <key> --submit-now; say the state line it prints as given' };
  }
  const sheet = job.sheet || { fields: [], unanswered: [] };
  const application = [
    ...(sheet.fields || []).map((f) => `${askedAs(f)}: ${f.tag === 'upload' ? 'your resume' : f.value} (${f.from || f.tag.replace('_', ' ')})`),
    ...(job.warnings || []).map((w) => `warning: ${w}`),
    ...(near ? [`warning: ${nearFacts(near)}`] : []),
    ...(referral && referral.status === 'pending' ? [`referral pending at ${job.company}${referral.referrer ? `: ${referral.referrer}` : ''}`] : []),
  ];
  const needs = ['Fill it', 'Employer\'s site'];
  const fill = { label: 'Fill it, I submit', description: 'I fill the form and stop before submit; you check it and press submit.' };
  // An application for the employer's site is one page of the approval card (approvalPage below), the same page `J ask approve` shows.
  const asks = [path === 'ask'
    ? chromeQ('Apply', `Where should ${job.title} at ${job.company} go, with the application shown above?`, [
      { label: 'Employer\'s site (I apply)', description: 'Records your yes for this exact application, then I fill it and submit it on the employer\'s page.' },
      fill,
      { label: `${siteName(job)} (you apply)`, description: `I open the job\'s page on ${siteName(job)} in your browser and give you the answers; you apply there. I do nothing on that site.` },
      { label: 'Skip this job', description: 'Do not apply to this job.' },
    ], { chromeOff, needs })
    : approvalPage(job, { chromeOff, intro: near ? nearFacts(near) : '' })];
  // A fact the form needs: its own options word for word (at most 3, plus Skip) in a choice, else a plain question listing them.
  // A fact question never shares a call with the approval that follows it: the sheet the approval shows must be complete.
  const facts = [];
  const plainFacts = [];
  for (const u of (sheet.unanswered || []).filter((x) => x.factKey || x.ack || x.live || x.ask)) {
    const form = formOf(job, u);
    const options = (form.options || u.options || []).filter(Boolean);
    // A legal acknowledgment (and the fill-only attestation) is its own yes, asked here with the job's other questions, before the fill.
    // The pay is the general question (facts.mjs), never one form's.
    const fq = u.ack === AI_USE ? aiUseCard(job, u, form)
      : u.ack ? acknowledgeQuestion({ company: job.company, text: u.label, optional: form.required === false, decline: (ackOf(form) || {}).decline, agree: (ackOf(form) || {}).value })
        : [WANTED_PAY, 'work_status', 'office'].includes(u.factKey) ? plain([ASKS[u.factKey], u.about && aboutLine(u.about)].filter(Boolean).join(' '))
          : factQuestion({ label: askedAs({ ...form, label: u.label }), about: u.about, options, perJob: Boolean(u.perJob) || isBound(job, { ...form, id: u.id, label: u.label }) });
    if (fq.questions) facts.push({ ...fq.questions[0], fact: u.factKey || null, ...(u.ack === AI_USE ? { rule: AI_USE } : { ack: u.ack ? u.id : undefined }) });
    else plainFacts.push({ field: u.id, label: u.label, fact: u.factKey || null, plain: fq.plain });
  }
  if (facts.length || plainFacts.length) {
    // A missing name is read from the saved resume first (a semantic read, done by the agent); the person is asked only when the resume has none.
    const nameGap = (sheet.unanswered || []).some((u) => ['first_name', 'last_name', 'full_name'].includes(u.factKey));
    return { application, step: 'facts first', ...(nameGap ? { first: 'The name is missing: read it from the saved resume first (J resume show), save it with J fact set first_name <name> and J fact set last_name <name>, tell the person in one line which name you use, and ask the name questions below only when the resume has none.' } : {}), questions: facts.slice(0, 4), plain: plainFacts, then: 'J ask approval --key <job> again once every fact is saved (when they ask you to write an answer, J facts write --key <job> --field <field> --words "<their words>"; J approve <key> --facts <json> saves choices; J fact set <name> <value> saves a plain answer, but for work_status and office use J approve <key> --facts, which adds their words to what they said before; J answer add --key <job> --label <field> --value <answer> saves the answer to a question with no fact name, for this job only; J agree <key> <ack> records a yes to an acknowledgment, and J agree <key> <ack> --decline its decline or blank choice; a page with rule ai_use is the person\'s choice for every form: its first option is J rules add --effect ai_use --value always --from-choice "<the label they chose>", its second --value never, and "Skip this job" skips only this job)', next: 'show the application, ask the fact questions in their own call; the approval comes after, with the completed sheet' };
  }
  return path === 'ask'
    ? { application, questions: asks, plain: [], next: 'show the application, then ask this one call; record with J approve <key> --via employer|site or J approve <key> --fill-only; say the state line it prints as given' }
    : { application, questions: asks, plain: [], record: pageRecord(job.key), next: `${PAGE_NEXT} The page holds what goes out in their name: show nothing else first (\`application\` is the whole form, for a person who asks to see it).` };
}

// The job site a job was found on first, by name.
export const siteName = (job) => ((job.siteLinks || [])[0] || {}).site || 'the job site';

// After a job-site page was opened: did the person apply there? Asked once per version of the job, in an attended turn.
export function appliedQuestion(job) {
  const { company, title } = job;
  return { questions: [q('Applied', `Did you apply to ${title} at ${company} on ${siteName(job)}?`, [
    { label: 'Yes', description: 'Record it as applied, on your word.' },
    { label: 'Not yet', description: 'Keep it shown; I ask again only if the job changes.' },
    { label: 'Skip this job', description: 'Do not apply to this job.' },
  ])] };
}

// The approval card: one page for each application ready for the person's yes, at most 4 in a card (the tool's limit), answered in any
// order. A page shows only what goes out in the person's name: the work status, start date and pay answers the form asks, each box the
// same yes ticks, and every new answer the writer drafted, marked "I wrote this, check it", because answers that sound written by AI can
// get an application turned down. A work answer is the writer's too, but it shows as the work status. The yes counts only for the sheet
// shown (its hash, as `J approve` checks).
const KINDS = { work: 'Work status', office: 'Office', start_date: 'Start date', notice_period: 'Start date', [WANTED_PAY]: 'Pay', [OTHER_PAY]: 'Pay' };
export const SEND_IT = 'Send it';
const PAGE_OPTIONS = [
  { label: SEND_IT, description: 'I send it as shown, on the company\'s own site.' },
  { label: 'Change something', description: 'Tell me what, in your words. I show it again.' },
  { label: 'Not this one', description: 'I skip this job and send nothing.' },
];
const oneLine = (v) => String(v).replace(/\s+/g, ' ').trim();
const gapNote = (f) => (f.gap ? ` (you never said: ${oneLine(f.gap)})` : '');
// `drafted`: the lines of `said` whose answer the writer drafted (a new work answer, for example).
export function approvalLines(job) {
  const fields = (job.sheet && job.sheet.fields) || [];
  const sourceIs = (f) => (sourceOf(job, { id: f.id, label: f.label }) || {}).source;
  const kindOf = (f) => KINDS[sourceIs(f)] || null;
  const said = [];
  const drafted = [];
  for (const kind of ['Work status', 'Office', 'Start date', 'Pay']) {
    // a form can ask more than one question about work or about pay, so an answer that is not the pay they ask for names its question
    for (const f of fields.filter((x) => kindOf(x) === kind)) {
      const line = kind === 'Work status' || kind === 'Office' || sourceIs(f) === OTHER_PAY ? `${kind}, "${oneLine(askedAs(f))}": ${oneLine(f.value)}` : `${kind}: ${oneLine(f.value)}${f.from ? ` (${f.from})` : ''}`;
      said.push(`${line}${gapNote(f)}`);
      if (f.tag === 'new_writing') drafted.push(`${line}${gapNote(f)}`);
    }
  }
  // a box is ticked; a list gets one of its own answers, named, so a decline ("No") never reads as a tick
  for (const f of fields.filter((x) => x.tag === 'ack')) said.push(f.value === 'checked' ? `Your yes also ticks: ${oneLine(askedAs(f))}` : `Your yes also answers "${oneLine(f.value)}" to: ${oneLine(askedAs(f))}`);
  const wrote = fields.filter((f) => f.tag === 'new_writing' && !kindOf(f)).map((f) => `${oneLine(askedAs(f))} "${oneLine(f.value)}"${gapNote(f)}`);
  return { said, wrote, drafted };
}
export function approvalPage(job, { chromeOff = false, header = null, intro = '', ask = 'Send it?', options = PAGE_OPTIONS } = {}) {
  const { said, wrote } = approvalLines(job);
  const body = [
    ...(intro ? [intro, ''] : []),
    `${job.company} · ${job.title}${job.employerPosting && hostOf(job.employerPosting.url) ? ` · on ${hostOf(job.employerPosting.url)}` : ''}`,
    ...said,
    ...(wrote.length ? ['', 'I wrote this, check it:', ...wrote] : []),
    '',
    ask,
  ].join('\n');
  return chromeQ(header || String(job.company).slice(0, 12), body, options, { chromeOff, needs: [SEND_IT] });
}
// What each answer of a page records. Every "Send it" of one card goes in one `J approve` call.
const pageRecord = (key) => ({ [SEND_IT]: `J approve ${key}`, 'Change something': `make the change they name: J answer add --key ${key} --label "<field>" --value "<their words>" (a fact every form uses: J fact set <name> <value>), then show the page again with J ask approval --key ${key}`, 'Not this one': `J approve ${key} --withdraw --skip "<their words, or not this one>"` });
const AFTER_CARD = 'Only their answer to this card counts: a yes from before it ("send them all") covers no form they had not seen.';
const PAGE_NEXT = 'say `say` if printed, then ask this card with the question tool as printed. ' + AFTER_CARD + ' Record each page\'s answer as `record` says: every "Send it" of the card in one J approve call with those keys. Say the state line J approve prints as given.';
// More than 4 ready: one page lists them all and shows what the pages would, so the yes to all is a yes to what it shows. An answer every
// one gives is said once; each job's line starts with the company and the role, then only what differs; the ones with answers the writer
// drafted come first, marked, and the rest are counted as using only answers the person okayed.
function listPage(jobs, chromeOff) {
  const n = jobs.length;
  const all = jobs.map((j) => ({ j, ...approvalLines(j) }));
  const shared = all[0].said.filter((l) => all.every((x) => x.said.includes(l) && !x.drafted.includes(l)));
  const entry = ({ j, said, drafted, wrote }) => {
    const mine = [...drafted, ...wrote];
    return [`- ${j.company} · ${j.title}`, ...said.filter((l) => !shared.includes(l) && !drafted.includes(l)).map((l) => `  ${l}`), ...(mine.length ? ['  I wrote this, check it:', ...mine.map((l) => `  ${l}`)] : [])];
  };
  const written = all.filter((x) => x.drafted.length || x.wrote.length);
  const okayed = all.filter((x) => !written.includes(x));
  const okayedLine = okayed.length === n ? `All ${n} use only answers you've okayed:` : okayed.length === 1 ? 'One uses only answers you\'ve okayed:' : `${okayed.length} use only answers you've okayed:`;
  const text = [
    `${n} applications are ready.`,
    ...(shared.length ? ['', `In all ${n}:`, ...shared] : []),
    ...(written.length ? ['', ...written.flatMap(entry)] : []),
    ...(okayed.length ? ['', okayedLine, ...okayed.flatMap(entry)] : []),
    '',
    `Send all ${n}?`,
  ].join('\n');
  return chromeQ('Applications', text, [
    { label: `Send all ${n}`, description: 'I send each one with the answers above, on the company\'s own site.' },
    { label: 'Go one by one', description: 'I show you each one, up to 4 at a time.' },
  ], { chromeOff, needs: ['Send all'] });
}
// The card for the applications ready now. Up to 4: one page each. More than 4: the list page, with "Send all N" (the yes for each
// listed sheet as it is, `J approve --all`) or "Go one by one" (`--group 0`, then 1 and on: 4 pages a card).
export function approveCard(jobs, { chromeOff = false, group = null } = {}) {
  if (jobs.length > 4 && group === null) {
    const n = jobs.length;
    return {
      questions: [listPage(jobs, chromeOff)],
      keys: jobs.map((j) => j.key),
      record: { [`Send all ${n}`]: 'J approve --all', 'Go one by one': 'J ask approve --group 0, then --group 1 and on, each card after the last one is answered' },
      next: `ask this card with the question tool as printed, then run the \`record\` of the answer. ${AFTER_CARD} Say the state line J approve prints as given.`,
    };
  }
  const page = jobs.slice((group || 0) * 4, (group || 0) * 4 + 4);
  const seen = {};
  const questions = page.map((j) => {
    const base = String(j.company).slice(0, 12);
    seen[base] = (seen[base] || 0) + 1;
    return approvalPage(j, { chromeOff, header: seen[base] > 1 ? `${base.slice(0, 9)} ${seen[base]}` : base });
  });
  return {
    say: page.length === 1 ? 'One application is ready. The page shows what goes out in your name.' : `${page.length} applications are ready. Each page shows what goes out in your name.`,
    questions,
    pages: page.map((j, i) => ({ key: j.key, company: j.company, title: j.title, header: questions[i].header })),
    record: Object.fromEntries(page.map((j) => [j.key, pageRecord(j.key)])),
    ...(group !== null && (group + 1) * 4 < jobs.length ? { more: `J ask approve --group ${group + 1}` } : {}),
    next: PAGE_NEXT,
  };
}

// The line said after an application went out after the person's yes. It says what was done and nothing it might not do.
export function sentLine(companies) {
  const names = [...new Set(companies)];
  return companies.length === 1
    ? `Sent your application to ${names[0]}. I marked it as applied.`
    : `Sent your applications to ${listWords(names)}. I marked them as applied.`;
}

// Once, right after the first application goes out, and only when finding people runs with no new payment (paid extras are on and
// Tenjin is ready): the offer to find someone to write to at the best jobs each week, and the company events.
export const CONTACTS_YES = `Yes, for my ${graph().contacts.recommended} best jobs each week`;
export function contactsOfferQuestion() {
  return {
    questions: [q('Contacts', 'Want me to find someone to write to at your best jobs, such as a hiring manager or team lead? I draft each message, and you send it. I can also look for events these companies host.', [
      { label: CONTACTS_YES, description: `Each week, people to write to at your ${graph().contacts.recommended} best jobs, and their companies' events.` },
      { label: 'Not now', description: 'Ask me anytime.' },
    ])],
    record: { [CONTACTS_YES]: 'J contacts on, then J events on', 'Not now': 'nothing to run' },
  };
}

// The offer to send on the person's own, when their words say it is time (`J report` prints `later` only after at least 3 applications
// in a row that went out after a yes with nothing changed). A yes is the switch itself, with no second question.
export const LATER_YES = 'Yes, send them';
export function laterQuestion({ unchanged = 0 } = {}) {
  return {
    questions: [q('On my own', `Quick one. You okayed my last ${unchanged} applications without changing a word. Want me to send ones like these on my own? Each one shows up in your morning message.`, [
      { label: LATER_YES, description: `I ${MODES.auto.say(AUTO_DEFAULT)}` },
      { label: 'Keep asking me', description: 'I keep showing you each one before it goes out.' },
      { label: 'Don\'t ask again', description: 'I won\'t offer this again. You can still ask for it anytime.' },
    ])],
    record: { [LATER_YES]: 'J start record --mode auto_no_new --words "<their words>", then say its `say` line as printed', 'Keep asking me': 'J start later done', 'Don\'t ask again': 'J start later done' },
  };
}

// Before the first application goes out on the person's own: the one form the test fill (dry run) filled, as an approval page.
export const TEST_FORM_INTRO = 'Here is one filled form, so you can see how I answer. Nothing goes out on my own until you say yes.';
// A bot check stopped the test form after the fill (`J stop --kind captcha --filled`): only the person can submit it, in Chrome, so the page
// offers no send. Their yes is to how the form is answered: the next forms go out on their own.
const TEST_FORM_CHECKED = 'A bot check stopped it after I filled it, so only you can submit it: finish the check in Chrome and press submit.';
const NEXT_ONES_YES = 'Yes, send the next ones';
export function testFormQuestion(job, { chromeOff = false } = {}) {
  const checked = Boolean(job.fillReady && job.fillReady.captcha);
  const [, change, skip] = PAGE_OPTIONS;
  const yes = checked
    ? { [NEXT_ONES_YES]: `J dryrun confirm: the next ones go out on my own. This one waits in Chrome for the person; when they say they submitted it, J submitted ${job.key}` }
    : { [SEND_IT]: `J dryrun confirm, then J approve ${job.key}: this one goes out now, and the next ones on my own` };
  return {
    questions: [checked
      ? approvalPage(job, { chromeOff, intro: `${TEST_FORM_INTRO} ${TEST_FORM_CHECKED}`, ask: 'Do these answers look right?', options: [{ label: NEXT_ONES_YES, description: 'You submit this one in Chrome. I send the next ones on my own.' }, change, skip] })
      : approvalPage(job, { chromeOff, intro: TEST_FORM_INTRO })],
    key: job.key,
    record: { ...yes, 'Change something': `make the change they name (J answer add --key ${job.key} --label "<field>" --value "<their words>"), then J ask dryrun again`, 'Not this one': `J approve ${job.key} --withdraw --skip "<their words, or not this one>": the next round fills another form for them to see` },
    next: 'ask this card with the question tool as printed, then run the `record` of the answer. Say the state line J approve prints as given.',
  };
}

// A payload is valid when it fits the question tool: 1 to 4 questions, 2 to 4 options each, labels and descriptions
// present, the first option marked as the default.
// The question tool shows its own free-text option; no question or option text of our own wording may name it ("type under Other"). A test
// checks our own wording against it. The employer's own question text (`own: false`) is never checked: an employer's "agency or other?"
// is its words, and one such question must never refuse the others. A form's own option that starts with "Other" is fine too.
export const NAMES_OTHER = /\b(under|through|via|in|use|choose|pick|select|type|write|enter)\s+(?:\w+\s+){0,3}["']?Other["']?\b|\bOther:|\bor\s+["']?Other["']?\s*[.?]|\bOther\s+(?:option|field)\b/i;
// A question whose answer only the person knows (a fact, the terms, a referral), and Positions, whose first option is the default, mark no option.
const NO_MARKER = new Set(['Missing fact', 'Terms', 'AI use', 'Referral', 'Positions', 'Excerpts']);
// `marker: false` for a card of the person's own answers (the card after the pick, missing form answers): the likely answer comes first
// with no marker, because only the person knows the answer.
export function validateAsk(p, { marker = true, own = true } = {}) {
  const bad = [];
  if (!p || !Array.isArray(p.questions) || p.questions.length < 1 || p.questions.length > 4) return ['1 to 4 questions per call'];
  for (const [i, x] of p.questions.entries()) {
    const at = `question ${i}`;
    if (!x.header || x.header.length > 12) bad.push(`${at}: a short header (12 characters at most)`);
    if (!x.question) bad.push(`${at}: no question text`);
    if (own && NAMES_OTHER.test(String(x.question || ''))) bad.push(`${at}: the question text names the free-text option`);
    if (!Array.isArray(x.options) || x.options.length < 2 || x.options.length > 4) bad.push(`${at}: 2 to 4 options`);
    else {
      for (const o of x.options) {
        if (!o.label || !o.description || o.description.includes('\n')) bad.push(`${at}: each option needs a label and a one-line description`);
        if (own && NAMES_OTHER.test(`${o.label} ${o.description}`)) bad.push(`${at}: an option names the free-text option`);
      }
      if (marker && !x.multiSelect && !NO_MARKER.has(x.header) && !/\((Recommended|from your resume|from your LinkedIn)\)$/.test(x.options[0].label) && !/^(Yes|Install|Send|Employer's site \(I apply\))/.test(x.options[0].label)) bad.push(`${at}: the first option is the default and carries its marker`);
    }
  }
  return bad;
}
