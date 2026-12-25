import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, handOut, byLabelSheet } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const qs = await import(`${S}questions.mjs`);
const modes = await import(`${S}modes.mjs`);
const sheet = byLabelSheet(await import(`${S}sheet.mjs`));
const ap = await import(`${S}apply.mjs`);
const work = await import(`${S}work.mjs`);
const approval = await import(`${S}approval.mjs`);
const wants = await import(`${S}wants.mjs`);
const open = await import(`${S}open.mjs`);

const NOW = Date.now();
const empty = { rules: [], lessons: [] };
const J = (...a) => runJobs(home, a);
const reset = (jobs = [], profile = null) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  if (profile) J('profile', 'set', JSON.stringify(profile));
};
const ready = (n, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'apply_ready', company: `Co${n}`, fit: 80, verifiedAt: new Date().toISOString(), sheet: { hash: `h${n}`, passed: true, eeoMissing: false, fields: [{ label: 'Email', value: 'a@b.test', tag: 'fact', required: true }] }, v: 1, ...over });

// ---- choices only when the options hold the answer ----------------------------------------------
test('no question or option text names the free-text option; a form option that starts with Other is fine', () => {
  const bad = { questions: [{ header: 'X', question: 'Pick one, or type under Other.', options: [{ label: 'A (Recommended)', description: 'a' }, { label: 'B', description: 'b' }] }] };
  assert.match(qs.validateAsk(bad)[0], /names the free-text option/);
  const bad2 = { questions: [{ header: 'X', question: 'Pick one.', options: [{ label: 'A (Recommended)', description: 'tell me more through Other' }, { label: 'B', description: 'b' }] }] };
  assert.ok(qs.validateAsk(bad2).length);
  const ok = { questions: [{ header: 'Missing fact', question: 'How did you hear?', options: [{ label: 'Other job boards', description: 'the form\'s option' }, { label: 'LinkedIn', description: 'x' }] }] };
  assert.deepEqual(qs.validateAsk(ok), []);
  assert.equal(qs.START_RESUME_QUESTION, undefined);
  for (const p of [qs.startQuestions(), qs.approveCard([ready(1), ready(2), ready(3), ready(4), ready(5)]), qs.laterQuestion({ unchanged: 3 }), qs.contactsOfferQuestion()]) assert.doesNotMatch(JSON.stringify(p), /through Other|under Other|Other:/);
});

test('a place or a role is a plain question with the guess in its text; a fact uses the form\'s own options or a plain list', () => {
  assert.match(qs.placeQuestion({ guess: 'Berlin', remote: true }).plain, /From your resume I would search Berlin and remote\. Where should I search\?/);
  assert.match(qs.roleQuestion({ guess: 'platform engineer' }).plain, /platform engineer/);
  const fit = qs.factQuestion({ label: 'Export control?', options: ['I am a US person', 'I am not a US person'] });
  assert.deepEqual(fit.questions[0].options.map((o) => o.label), ['I am a US person', 'I am not a US person', 'Skip this job'], 'word for word');
  assert.deepEqual(qs.validateAsk(fit), []);
  const many = qs.factQuestion({ label: 'Status?', options: ['a', 'b', 'c', 'd'] });
  assert.match(many.plain, /Its options are: a; b; c; d\./);
  assert.match(qs.factQuestion({ label: 'Phone?' }).plain, /What should I answer/);
});

// ---- answers from the skill's own records ---------------------------------------------------------
const HEAR = (options, type = 'multi_value_single_select') => [{ label: 'How did you hear about this role?', required: true, type, options, maxLength: null }];
const build = (job, questions, extra = {}) => sheet.buildSheet({ job, questions, profile: { facts: {}, eeoText: 'Decline every voluntary demographic question (test placeholder).' }, ...extra });
const PROF = { facts: {}, eeoText: 'Decline every voluntary demographic question (test placeholder).' };
const heard = (job, option, by = sheet.mapContext(job, PROF)) => ({ ...job, fieldMap: { 'how did you hear about this role': { source: 'heard_about', option, by } } });
test('record: where you heard is the writer\'s pick of the form\'s own option for where the skill found the job, kept only while that holds', () => {
  const board = mkJob({});
  assert.equal(sheet.mapContext(board, PROF).heard, 'Greenhouse job board');
  assert.equal(sheet.mapContext(board, PROF).referrer, null);
  assert.equal(sheet.mapContext({ ...board, via: 'routed', sourceUrl: 'https://www.linkedin.com/jobs/view/1' }, PROF).heard, 'LinkedIn');
  assert.equal(sheet.mapContext({ ...board, fromPost: 'https://x.com/someone/status/1' }, PROF).heard, 'X');
  assert.equal(sheet.mapContext({ ...board, via: 'hn' }, PROF).heard, 'Hacker News');
  assert.deepEqual(build(heard(board, 'Other job boards'), HEAR(['LinkedIn', 'Other job boards', 'Referral', 'LLMs'])).fields[0], { id: 'how did you hear about this role', label: 'How did you hear about this role?', value: 'Other job boards', tag: 'record', required: true, src: 'heard_about' });
  // an option the form does not offer is no mapping; a pick made where the skill found the job differently is asked again
  assert.equal(build(heard(board, 'Company website'), HEAR(['LinkedIn', 'Other job boards'])).fields.length, 0);
  const moved = build(heard(board, 'Other job boards', { heard: 'LinkedIn', referrer: null }), HEAR(['LinkedIn', 'Other job boards']));
  assert.equal(moved.fields.length, 0);
  assert.equal(moved.unanswered[0].ask, true);
  assert.deepEqual(moved.unanswered[0].options, ['LinkedIn', 'Other job boards']);
  // no option picked for a choice: the person picks, never a word list
  assert.equal(build({ ...board, fieldMap: { 'how did you hear about this role': { source: 'heard_about' } } }, HEAR(['Other job boards'])).unanswered[0].ask, true);
});
test('record: the answer given for this job wins, one given on another form is asked again, a free-text field gets the phrase of where the skill found the job, and nothing is guessed', () => {
  const board = mkJob({});
  const saved = [{ q: 'how did you hear about this role', answer: 'LLMs', how: 'typed', type: 'multi_value_single_select', options: null, source: board.key, perJob: true }];
  assert.deepEqual([build(board, HEAR(['Other job boards', 'LLMs']), { answers: saved }).fields[0].value, build(board, HEAR(['Other job boards', 'LLMs']), { answers: saved }).fields[0].tag], ['LLMs', 'answer']);
  const elsewhere = [{ ...saved[0], source: 'another-job', perJob: false }];
  assert.equal(build(board, HEAR(['Other job boards', 'LLMs']), { answers: elsewhere }).unanswered[0].ask, true);
  assert.equal(build(board, HEAR(null, 'input_text')).fields[0].value, 'Greenhouse job board');
  assert.equal(build({ ...board, via: 'hn' }, HEAR(null, 'input_text')).fields[0].value, 'Hacker News');
  assert.ok(sheet.TAGS.includes('record'));
  assert.equal(sheet.checkSheet(build(heard(board, 'Other job boards'), HEAR(['Other job boards']))).ok, true, 'a record field is not new writing');
});

// ---- fill it, I submit; the mode; may-submit; withdraw; the state line ---------------------------------
test('the approval page sends, changes or skips that one job; J approve --fill-only still records fill-only for that job only, with one state line', () => {
  const a = ready(1);
  const b = ready(2);
  reset([a, b]);
  const ask = J('ask', 'approval', '--key', a.key).json;
  assert.equal(ask.questions.length, 1);
  assert.equal(ask.record[qs.SEND_IT], `J approve ${a.key}`, 'the yes is for this job only');
  assert.match(ask.record['Not this one'], new RegExp(`^J approve ${a.key} --withdraw --skip`));
  assert.ok(!ask.questions[0].options.some((o) => /fill/i.test(o.label)), 'filling for the person to submit is its own mode, not a page option');
  const r = J('approve', a.key, '--fill-only');
  assert.equal(r.code, 0, r.stdout);
  const s = store.loadState();
  assert.equal(s.jobs[a.key].fillOnly, true);
  assert.equal(s.jobs[b.key].fillOnly, undefined, 'other jobs are unchanged');
  J('ask', 'approval', '--key', b.key);
  assert.match(J('approve', b.key).json.state, /^Submitted: none\. Applying next: Co2\.$/);
  const c = ready(3); const d = ready(4);
  store.updateState((st) => { st.jobs[c.key] = c; st.jobs[d.key] = d; });
  J('ask', 'approve');
  assert.equal(J('approve', '--all', '--fill-only').json.fillOnly, true);
  assert.equal(store.loadState().jobs[c.key].fillOnly, true);
});

test('"Approve all listed" covers exactly the forms the report asks about: in Send automatically those are the ones held for a yes, each with its reason or its draft', () => {
  const sent = ready(11, { action: 'send' });
  const drafted = ready(12, { action: 'send', sheet: { hash: 'h12', passed: true, eeoMissing: false, fields: [{ label: 'Why us?', value: 'I like compilers.', tag: 'new_writing', required: true }] } });
  const first = ready(13, { action: 'prepare', fitLine: 'agency: you want to look at it first' });
  const listed = ready(14, { action: 'show', fitLine: 'Hamburg: you only want to see it' });
  const profile = { applyMode: 'auto_no_new', places: ['Berlin'], referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } };
  reset([sent, drafted, first, listed], profile);
  store.updateState((s) => { ap.recordConsent(s, profile); for (const j of Object.values(s.jobs)) j.wantsFor = wants.wantsVersion(JSON.parse(J('profile', 'get').stdout)); });
  const report = J('report').stdout;
  assert.match(report, /Need your yes \(2\)/);
  assert.match(report, /I like compilers\./);
  assert.match(report, /Co13, Software Engineer \(agency: you want to look at it first\)/);
  assert.match(report, /For you to look at \(1\)\n- Co14, Software Engineer · Berlin: Hamburg: you only want to see it \| https/);
  assert.deepEqual(J('ask', 'approve').json.pages.map((p) => p.key).sort(), [drafted.key, first.key].sort());
  assert.equal(J('approve', '--all').code, 0);
  assert.deepEqual(Object.keys(store.loadState().approvals).sort(), [drafted.key, first.key].sort());
});

test('the fill-only mode: every job is handed out as fill-only with no per-job yes, and never submits', () => {
  const j = ready(5);
  const s = store.emptyState();
  s.jobs[j.key] = j;
  const base = { state: s, overlay: empty, now: NOW, batchOpen: true };
  assert.equal(ap.applyNext({ ...base, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).' } }).queue[0].reason, 'no_recorded_yes');
  const h = ap.applyNext({ ...base, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'fill_only' } }).handout;
  assert.deepEqual([h.fillOnly, h.submit], [true, false]);
  assert.equal(ap.applyNext({ ...base, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'open_only' } }).queue[0].reason, 'open_only_mode');
  reset([]);
  assert.equal(J('start', 'record', '--mode', 'fill_only').code, 0);
  assert.equal(J('profile', 'get').json.applyMode, 'fill_only');
  assert.equal(J('start', 'record', '--mode', 'open_only').code, 0);
  assert.equal(J('start', 'record', '--mode', 'nonsense').code, 2);
  assert.equal(work.waitsForPerson(s, { applyMode: 'fill_only' }, { reason: 'apply_ready', key: j.key }), false, 'a fill needs no yes, so the item is work, not a wait');
});

test('may-submit answers no after fill-only, a withdraw, a changed sheet, a closed batch or a stop', () => {
  const j = ready(6, { wantsFor: wants.wantsVersion({}) });
  reset([j]);
  J('ask', 'approval', '--key', j.key);
  J('approve', j.key);
  // the job was handed out (apply next), which may-submit now requires
  const st = () => { const s = store.loadState(); handOut(s, j.key); return s; };
  const may = (s, profile = {}, hash = 'h6', open = true) => approval.maySubmit(s, profile, empty, j.key, hash, open, { filled: { step: s.jobs[j.key].inFlight.step } }).why;
  assert.equal(may(st()), 'no_read_back', 'only the filled form is still to check');
  assert.equal(may(st(), {}, 'h6', false), 'batch_closed');
  assert.equal(may({ ...st(), sendPause: { at: 'x', why: 'person' } }), 'sending_paused');
  assert.equal(may(st(), { applyMode: 'fill_only' }), 'fill_only');
  assert.equal(may(st(), {}, 'other'), 'sheet_changed');
  const stopped = st(); stopped.jobs[j.key].parked = { key: 'k', reasons: ['captcha'] };
  assert.equal(may(stopped), 'stopped');
  const r = J('approve', j.key, '--withdraw');
  assert.equal(r.code, 0);
  assert.equal(store.loadState().approvals[j.key], undefined);
  assert.equal(may(st()), 'no_recorded_yes');
  assert.equal(J('may-submit', j.key).code, 2);
  assert.equal(J('approve', j.key).code, 0);
  J('fillonly', j.key, 'on');
  assert.equal(may(st()), 'fill_only');
  const a = ready(7); const b = ready(8);
  store.updateState((s) => { s.jobs[a.key] = a; s.jobs[b.key] = b; });
  J('ask', 'approve');
  assert.equal(J('approve', a.key, b.key).code, 0);
  assert.equal(J('approve', '--withdraw', '--all').json.withdrawn >= 2, true);
  assert.deepEqual(Object.keys(store.loadState().approvals), []);
});

test('a form\'s own legal terms are their own question with the form\'s text and link', () => {
  const t = J('ask', 'acknowledge', '--json', JSON.stringify({ company: 'Acme', text: 'I accept the privacy notice', link: 'https://acme.test/privacy' })).json;
  assert.match(t.questions[0].question, /I accept the privacy notice \(https:\/\/acme\.test\/privacy\)/);
  assert.deepEqual(t.questions[0].options.map((o) => o.label), ['Yes, I accept', 'Skip this job']);
});

// ---- just open the pages --------------------------------------------------------------------------
const fakeOpen = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-'));
  const log = path.join(dir, 'log');
  const bin = path.join(dir, 'open');
  fs.writeFileSync(bin, `#!/bin/sh\necho "$1" >> "${log}"\n`, { mode: 0o755 });
  return { bin, urls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []) };
};
test('J open opens the exact https URL in the default browser, allows a deny-listed host, refuses local and plain http', () => {
  assert.equal(open.checkOpenUrl('https://www.linkedin.com/jobs/view/1'), null);
  for (const bad of ['http://acme.test/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://u:p@acme.test/x', 'nonsense']) assert.ok(open.checkOpenUrl(bad), bad);
  const f = fakeOpen();
  process.env.JOB_SEARCH_OPEN_BIN = f.bin;
  try {
    const j = ready(11, { parked: { key: 'login', reasons: ['login'] } });
    reset([j]);
    const item = work.workList({ now: NOW }).items.find((i) => i.key === j.key);
    assert.equal(item.reason, 'open_ready', 'a job the browser stopped at falls back to opening its page');
    assert.equal(item.waitsForPerson, true);
    const r = J('open', j.key);
    assert.equal(r.json.opened, 1, r.stdout);
    assert.deepEqual(f.urls(), [j.employerPosting.url]);
    assert.ok(store.loadState().jobs[j.key].openedAt);
    assert.equal(work.workList({ now: NOW }).items.some((i) => i.key === j.key && i.reason === 'open_ready'), false, 'opened pages are not due again');
    J('submitted', j.key);
    const after = store.loadState();
    assert.equal(after.jobs[j.key].status, 'submitted');
    assert.equal(after.jobs[j.key].applied.source, 'person');
    assert.equal(J('open', 'nonsense').json.results[0].opened, false);
    J('batch', 'open', '--unattended');
    assert.equal(J('open', j.key).code, 4, 'attended turns only');
    J('batch', 'close');
  } finally { delete process.env.JOB_SEARCH_OPEN_BIN; }
});

test('"Just open the pages" opens each prepared job\'s employer page, in rank order, and counts it toward the positions', () => {
  const f = fakeOpen();
  process.env.JOB_SEARCH_OPEN_BIN = f.bin;
  try {
    const a = ready(21, { fit: 90 }); const b = ready(22, { fit: 70 });
    reset([a, b], { applyMode: 'open_only' });
    store.updateState((s) => { for (const j of Object.values(s.jobs)) j.wantsFor = wants.wantsVersion({ applyMode: 'open_only' }); });
    const items = work.workList({ now: Date.now(), commit: true }).items.filter((i) => i.reason === 'open_ready');
    assert.equal(items.length, 2);
    assert.equal(J('open', a.key, b.key).json.opened, 2);
    assert.deepEqual(f.urls(), [a.employerPosting.url, b.employerPosting.url]);
    assert.ok(store.loadState().jobs[a.key].broughtAt);
  } finally { delete process.env.JOB_SEARCH_OPEN_BIN; }
});

// ---- Claude in Chrome, and what the reminder shows --------------------------------------------------
test('with Chrome off every option that needs it carries the note, once in the question text; on adds none', () => {
  const off = qs.startQuestions({ chromeOff: true }).questions[0];
  const need = off.options.filter((o) => o.description.includes(qs.CHROME_NOTE)).map((o) => o.label.replace(/ \(Recommended\)$/, ''));
  assert.deepEqual(need, ['attended', 'auto', 'fill_only'].map((k) => modes.MODES[k].name));
  assert.ok(off.question.includes(qs.CHROME_SENTENCE));
  assert.equal(off.question.split(qs.CHROME_SENTENCE).length, 2, 'said once');
  assert.ok(!off.options.find((o) => o.label === modes.MODES.open_only.name).description.includes(qs.CHROME_NOTE), 'finding the jobs needs no Chrome');
  assert.doesNotMatch(JSON.stringify(qs.startQuestions({ chromeOff: false })), /Needs Claude in Chrome/);
  const job = ready(31);
  const ap1 = qs.approvalQuestions(job, 'ask', { chromeOff: true }).questions[0];
  const noted = ap1.options.filter((o) => o.description.includes(qs.CHROME_NOTE)).map((o) => o.label);
  assert.deepEqual(noted, ['Employer\'s site (I apply)', 'Fill it, I submit']);
  const plainApproval = qs.approvalQuestions(job, 'employer', { chromeOff: true }).questions[0].options.filter((o) => o.description.includes(qs.CHROME_NOTE)).map((o) => o.label);
  assert.deepEqual(plainApproval, [qs.SEND_IT], 'only the send needs Chrome');
  const list = qs.approveCard([31, 32, 33, 34, 35].map((n) => ready(n)), { chromeOff: true }).questions[0].options.filter((o) => o.description.includes(qs.CHROME_NOTE)).map((o) => o.label);
  assert.deepEqual(list, ['Send all 5']);
  assert.deepEqual(qs.validateAsk(qs.startQuestions({ chromeOff: true })), []);
  reset([ready(32)]);
  J('chrome', 'set', 'off');
  assert.match(J('ask', 'start').json.questions[0].options[0].description, /Needs Claude in Chrome/);
  J('ask', 'approval', '--key', ready(32).key);
  const r = J('approve', ready(32).key);
  assert.equal(r.code, 0, 'the pick is still recorded');
  const j = ready(33);
  store.updateState((s) => { s.jobs[j.key] = j; });
  J('ask', 'approval', '--key', j.key);
  assert.match(J('approve', j.key).json.state, /Waiting: Claude in Chrome is off in this session.*claude --chrome --resume/);
});

test('J chrome set on clears chrome_disconnected and no_chrome_tools holds and job.noChromeTools', () => {
  const j = ready(41, { noChromeTools: true });
  const k = ready(42);
  reset([j, k]);
  store.updateState((s) => { s.held.push({ reason: 'chrome_disconnected', detail: 'Co42' }, { reason: 'no_chrome_tools', detail: 'Co41' }, { reason: 'stopped', detail: 'x' }); });
  assert.deepEqual(J('chrome', 'set', 'off').json.cleared, 0);
  assert.equal(store.loadState().held.length, 3, 'off clears nothing');
  const r = J('chrome', 'set', 'on');
  assert.equal(r.json.cleared, 3);
  const s = store.loadState();
  assert.deepEqual(s.held.map((h) => h.reason), ['stopped']);
  assert.equal(s.jobs[j.key].noChromeTools, false);
  assert.equal(ap.jobFailure({ job: s.jobs[j.key], state: s, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).' }, overlay: empty, mode: 'attended', now: Date.now() }) === 'no_chrome_tools', false);
  assert.equal(J('chrome', 'set', 'maybe').code, 2);
});

test('the reminder is built from what is known: unknown both sentences, on the /config sentence, a sent push the rest; only the first setup message carries it', () => {
  const both = qs.rcReminder({ rc: 'unknown' });
  assert.match(both, /^Type \/rc\b.*\/config/);
  assert.equal(qs.rcReminder({ rc: 'on' }), both.slice(both.indexOf('Then open /config')), 'Remote Control on: no /rc sentence');
  assert.equal(qs.rcReminder({ rc: 'unknown', pushSent: true }), 'Then open /config and turn on "Push when actions required", so questions reach your phone.', 'a sent push proves Remote Control and the other setting');
  const record = () => J('start', 'record', '--mode', 'attended').json.say;
  reset();
  assert.ok(record().endsWith(both), 'the first setup message ends with the tip');
  assert.doesNotMatch(record(), /\/rc|\/config/, 'a later change says only what changed');
  reset();
  J('rc', 'set', 'on');
  assert.ok(record().endsWith(qs.rcReminder({ rc: 'on' })));
  assert.equal(J('rc', 'set', 'maybe').code, 2);
  assert.equal(J('ask', 'start').json.reminder, qs.rcReminder({ rc: 'on' }));
  reset();
  J('rc', 'set', 'on');
  J('notify', 'result', 'sent');
  assert.ok(record().endsWith(qs.rcReminder({ rc: 'on', pushSent: true })), 'a push that was sent proves Remote Control and one setting');
  assert.doesNotMatch(JSON.stringify(qs.startQuestions()), /Remote Control/);
});

test('a push that comes back not sent says its sentence once, by reason: off the /config sentence, none both, present nothing', () => {
  reset();
  const off = J('notify', 'result', 'not_sent', '--reason', 'off').json;
  assert.equal(off.say, 'Then open /config and turn on "Push when actions required" and "Push when Claude decides", so questions and updates reach your phone.');
  assert.equal(J('notify', 'result', 'not_sent', '--reason', 'none').json.say, null, 'once only');
  reset();
  assert.equal(J('notify', 'result', 'not_sent', '--reason', 'none').json.say, qs.rcReminder({ rc: 'unknown' }));
  reset();
  assert.equal(J('notify', 'result', 'not_sent', '--reason', 'present').json.say, null);
  assert.equal(J('notify', 'result', 'sent', '--reason', 'off').code, 2, 'a reason goes with not_sent');
  assert.equal(J('notify', 'result', 'not_sent', '--reason', 'weird').code, 2);
});

test('SKILL.md: approvals come only from J ask', () => {
  const skill = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'SKILL.md'), 'utf8');
  assert.match(skill, /Approvals come only from `J ask approval\|approve\|dryrun`/);
});
