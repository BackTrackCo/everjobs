// The person's yes and what follows it: the approval page shows what goes out in their name and its yes counts for that form only; the
// line after a send names what went out, once; the contacts offer comes once, after the first send, only with paid extras on; the offer
// to send on their own needs 3 sends in a row okayed with nothing changed and a turn that asks nothing else; turning it off stays off
// whatever else a later plan record changes; and before the first form goes out on its own, one filled form waits for the person's yes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as wantsLib from '../../skills/everjobs-start/scripts/lib/wants.mjs';
import { fieldMapOf, mkJob, runJobs, tmpHome, endFill, lastCheck, byLabelSheet, stepOf } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const qs = await import(`${S}questions.mjs`);
const sheetLib = byLabelSheet(await import(`${S}sheet.mjs`));
const { MODES } = await import(`${S}modes.mjs`);
const J = (...a) => runJobs(home, a);
const EEO = 'Decline every voluntary demographic question (test placeholder).';
const BASE = { eeoText: EEO, search: { role: 'software engineer', place: 'Berlin' }, places: ['Berlin'], referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } };
const profileFile = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
const profileNow = () => JSON.parse(fs.readFileSync(profileFile(), 'utf8'));
// A job ready to go, each on its own employer host: a fit job, its place judged, its sheet checked. Its form page has the shape of an
// employer's own page (no board token or job id), so each host is its own apply slot (lib/apply.mjs).
const ownPage = (j) => (j.employerPosting ? { ...j, employerPosting: { ...j.employerPosting, token: null, jobId: null } } : j);
const ready = (n, over = {}) => ownPage(mkJob({ key: `https://jobs.site${n}.test/acme/jobs/${n}`, ats: 'employer_site', status: 'apply_ready', company: `Co${n}`, title: 'Software Engineer', city: 'Berlin', fit: 95, mark: 'fit', placeFit: 'yes', placeFitFor: ['Berlin'], sheet: { hash: `h${n}`, passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label: 'Email', value: 'a@b.test', tag: 'fact', required: true }] }, v: 1, ...over }));
const sent = (n, over = {}) => ready(n, { status: 'submitted', ...over });
// The reader read each job again for the profile and note saved now, with the same verdict.
const readAgain = () => store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.wantsFor !== undefined) j.wantsFor = wantsLib.wantsVersion(profileNow()); });
const reset = (jobs = [], profile = BASE, extra = () => {}) => {
  for (const f of ['rules.json', 'profile.json']) fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; extra(s); });
  assert.equal(J('profile', 'set', JSON.stringify(profile)).code, 0);
  // the helper's jobs name the wants of the profile saved when they were made: the verdicts here judged this profile
  readAgain();
};
// The attended send of the jobs the person said yes to: handed out, then the browser step's outcome, then the call that finds nothing left.
const sendApproved = (keys) => {
  J('batch', 'open');
  const h = J('apply', 'next', '--all').json;
  assert.deepEqual(h.handouts.map((x) => x.key).sort(), [...keys].sort(), JSON.stringify(h.queue));
  store.updateState((s) => { for (const k of keys) { s.jobs[k].status = 'submitted'; s.jobs[k].inFlight = null; } });
  const after = J('apply', 'next', '--all').json;
  J('batch', 'close');
  return after;
};
const laterOf = () => { const m = J('report').stdout.match(/^later \(for you, not the person\): (.*)$/m); return m ? JSON.parse(m[1]) : null; };

test('the approval page shows what goes out in the person\'s name, and its yes counts only for the form shown', () => {
  const fields = [
    { label: 'Email', value: 'a@b.test', tag: 'fact', required: true },
    { label: 'Work authorization', value: 'Canadian, needs TN for the US', tag: 'new_writing', required: true },
    { label: 'When can you start?', value: 'In 2 weeks', tag: 'answer', required: true },
    { label: 'Expected salary in euros', value: '90000', tag: 'answer', required: true },
    { label: 'Why us?', value: 'Your inference work is the next step for me.', tag: 'new_writing', required: true },
  ];
  const a = ready(1, { sheet: { hash: 'h1', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields } });
  reset([a]);
  const card = J('ask', 'approve').json;
  assert.equal(card.questions.length, 1);
  const page = card.questions[0].question;
  assert.match(page, /Work status, "Work authorization": Canadian, needs TN for the US/);
  assert.match(page, /Start date: In 2 weeks/);
  assert.match(page, /Pay: 90000/);
  assert.match(page, /I wrote this, check it:\nWhy us\? "Your inference work is the next step for me\."/, 'the writer\'s answer is marked; the work answer shows as the work status');
  assert.doesNotMatch(page, /a@b\.test/, 'a fact from the profile is not what the page asks about');
  // "Change something": the answer changes (the sheet is built again), the old page no longer counts, and the page is shown again
  store.updateState((s) => { s.jobs[a.key].sheet = { ...s.jobs[a.key].sheet, hash: 'h1b', fields: s.jobs[a.key].sheet.fields.map((f) => (f.label === 'Why us?' ? { ...f, value: 'I like fast models.' } : f)) }; });
  assert.equal(J('approve', a.key).code, 4, 'a yes to the page shown before the change is refused');
  J('ask', 'approval', '--key', a.key);
  assert.equal(J('approve', a.key).code, 0);
  assert.equal(store.loadState().approvals[a.key].changed, true, 'a yes after a change is not one with nothing changed');
  // "Submit it now" on a filled form keeps that too
  const b = ready(2, { fillReady: { at: new Date().toISOString() }, fillOnly: true });
  store.updateState((s) => { s.jobs[b.key] = b; });
  J('ask', 'approval', '--key', b.key);
  store.updateState((s) => { s.jobs[b.key].sheet = { ...s.jobs[b.key].sheet, hash: 'h2b' }; });
  J('ask', 'approval', '--key', b.key);
  const now = J('approve', b.key, '--submit-now');
  assert.equal(now.code, 0, now.stdout);
  assert.equal(store.loadState().approvals[b.key].changed, true, 'a "Submit it now" after a change is not one with nothing changed');
});

test('with more than 4 ready, the one page shows what goes out: shared answers once, written answers first and marked, the rest counted', () => {
  const work = { label: 'Work authorization', value: 'EU citizen', tag: 'answer', required: true };
  const start = (v) => ({ label: 'When can you start?', value: v, tag: 'answer', required: true });
  const sheet = (n, extra) => ({ hash: `h${n}`, passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [work, ...extra] });
  const jobs = [
    ready(1, { fit: 99, sheet: sheet(1, [start('In 2 weeks')]) }),
    ready(2, { fit: 98, sheet: sheet(2, [start('Right away')]) }),
    ready(3, { fit: 97, sheet: sheet(3, [start('In 2 weeks')]) }),
    ready(4, { fit: 96, sheet: sheet(4, [start('In 2 weeks')]) }),
    ready(5, { fit: 91, sheet: sheet(5, [start('In 2 weeks'), { label: 'Why us?', value: 'Your inference work.', tag: 'new_writing', required: true }]) }),
  ];
  reset(jobs);
  const card = J('ask', 'approve').json;
  assert.deepEqual(qs.validateAsk(card), []);
  const text = card.questions[0].question;
  assert.equal(text.split('Work status, "Work authorization": EU citizen').length, 2, 'an answer every one gives is said once');
  assert.ok(text.indexOf('Co5 · Software Engineer') < text.indexOf('Co1 · Software Engineer'), 'the one with an answer it wrote comes first');
  assert.match(text, /Co5 · Software Engineer\n( {2}.*\n)* {2}I wrote this, check it:\n {2}Why us\? "Your inference work\."/);
  assert.match(text, /Co2 · Software Engineer\n.*Start date: Right away/, 'an answer that differs is on its own job\'s line');
  assert.match(text, /\n4 use only answers you've okayed:/);
  const yes = card.questions[0].options[0].label;
  assert.equal(yes, 'Send all 5');
  assert.equal(card.record[yes], 'J approve --all');
  assert.equal(J('approve', '--all').json.approved, 5, 'the yes covers every job the page lists');
});

test('after a send, one line names what went out, once; a send in a woken round gets none', () => {
  const a = ready(1);
  const b = ready(2);
  reset([a, b], BASE, (s) => { s.approvals[a.key] = { sheetHash: 'h1', at: new Date().toISOString() }; s.approvals[b.key] = { sheetHash: 'h2', at: new Date().toISOString() }; });
  const after = sendApproved([a.key, b.key]);
  assert.equal(after.say, 'Sent your applications to Co1 and Co2. I marked them as applied.');
  J('batch', 'open');
  assert.equal(J('apply', 'next', '--all').json.say, undefined, 'said once');
  J('batch', 'close');
  const c = ready(3);
  store.updateState((s) => { s.jobs[c.key] = c; s.approvals[c.key] = { sheetHash: 'h3', at: new Date().toISOString() }; });
  assert.equal(sendApproved([c.key]).say, 'Sent your application to Co3. I marked it as applied.');
  // sending on its own, while the person is away: the morning message tells it, not this line
  const d = ready(4);
  reset([d], { ...BASE, applyMode: 'auto_no_new', places: ['Berlin'], unattended: { minScore: 0 } }, (s) => { s.approvals.x = { sheetHash: 'hx', at: new Date().toISOString() }; s.jobs.x = sent(9, { key: 'x' }); });
  J('consent', 'record', 'unattended');
  store.updateState((s) => { s.consent.dryRun = { records: [], confirmedAt: new Date().toISOString() }; });
  J('batch', 'open', '--unattended');
  assert.equal(J('apply', 'next', '--all', '--unattended').json.handouts.length, 1);
  store.updateState((s) => { s.jobs[d.key].status = 'submitted'; s.jobs[d.key].inFlight = null; });
  J('batch', 'close');
  J('batch', 'open');
  assert.equal(J('apply', 'next', '--all').json.say, undefined);
  J('batch', 'close');
});

test('the contacts offer comes once, right after the first send, and only when paid extras are on', () => {
  const paid = (s) => { s.tenjin = { status: 'ready' }; s.money = { features: ['sources'] }; };
  const a = ready(1);
  reset([a], BASE, (s) => { paid(s); s.approvals[a.key] = { sheetHash: 'h1', at: new Date().toISOString() }; });
  const first = sendApproved([a.key]);
  assert.equal(first.contactsOffer, 'J ask contacts-offer');
  const card = J('ask', 'contacts-offer').json;
  assert.equal(card.questions[0].header, 'Contacts');
  assert.match(card.record[qs.CONTACTS_YES], /J contacts on/);
  assert.equal(J('ask', 'contacts-offer').json.asked, false, 'once');
  const b = ready(2);
  store.updateState((s) => { s.jobs[b.key] = b; s.approvals[b.key] = { sheetHash: 'h2', at: new Date().toISOString() }; });
  assert.equal(sendApproved([b.key]).contactsOffer, undefined, 'never after a later send');
  // no paid extras: finding contacts would need a new payment, so the offer never comes, then or later
  const c = ready(3);
  reset([c], BASE, (s) => { s.tenjin = { status: 'ready' }; s.approvals[c.key] = { sheetHash: 'h3', at: new Date().toISOString() }; });
  assert.equal(sendApproved([c.key]).contactsOffer, undefined);
  assert.equal(J('ask', 'contacts-offer').json.asked, false);
  store.updateState(paid);
  const d = ready(4);
  store.updateState((s) => { s.jobs[d.key] = d; s.approvals[d.key] = { sheetHash: 'h4', at: new Date().toISOString() }; });
  assert.equal(sendApproved([d.key]).contactsOffer, undefined, 'decided at the first send');
});

test('the offer to send on their own needs 3 sends in a row okayed with nothing changed, and a turn that asks nothing else', () => {
  const at = (m) => new Date(Date.now() - m * 60000).toISOString();
  const yes = (s, key, m, changed = false) => { s.approvals[key] = { sheetHash: 'h', at: at(m), ...(changed ? { changed: true } : {}) }; };
  const jobs = [sent(1), sent(2), sent(3), sent(4)];
  const armed = (s) => { s.start = { firstAt: at(1000), positionsAt: at(1000), later: { words: 'after a few', at: at(100) } }; };
  reset(jobs, { ...BASE, applyMode: 'attended' }, (s) => { armed(s); yes(s, jobs[0].key, 40); yes(s, jobs[1].key, 30); });
  J('auto-update', 'answer', 'no');
  assert.equal(laterOf(), null, 'two in a row are not enough');
  assert.equal(J('ask', 'later').json.asked, false);
  store.updateState((s) => yes(s, jobs[2].key, 20));
  assert.deepEqual(laterOf(), { words: 'after a few', approved: 3, approvedUnchanged: 3, ask: 'J ask later' });
  // the newest yes came with a change: the run starts again
  store.updateState((s) => yes(s, jobs[3].key, 10, true));
  assert.equal(laterOf(), null);
  store.updateState((s) => { delete s.approvals[jobs[3].key].changed; });
  // another question in the same turn: an application waiting for the person's yes
  const waiting = ready(5);
  store.updateState((s) => { s.jobs[waiting.key] = waiting; });
  assert.equal(laterOf(), null, 'never next to another question');
  store.updateState((s) => { delete s.jobs[waiting.key]; });
  // the card after the pick, asked in this turn
  store.updateState((s) => { s.start.afterPick = { askedAt: new Date().toISOString() }; });
  assert.equal(laterOf(), null, 'never in the turn of the card after the pick');
  store.updateState((s) => { delete s.start.afterPick; });
  assert.equal(laterOf().approvedUnchanged, 4);
  assert.equal(J('report', '--unattended').stdout.includes('later (for you'), false, 'never while the person is away');
  // "Yes, send them": one yes turns it on, with no test form, since they saw applications go out
  assert.equal(J('ask', 'later').json.questions[0].question.startsWith('Quick one. You okayed my last 4 applications'), true);
  const r = J('start', 'record', '--mode', 'auto_no_new', '--words', 'Yes, send them');
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.consent, { ok: true, testForm: false });
  assert.deepEqual(profileNow().autoAllow, ['terms'], 'the yes turns on the J ask auto default with it');
  assert.equal(r.json.say, MODES.auto.back({ pick: null, testForm: false, allow: ['terms'] }), 'said back as that way and its permissions');
  assert.equal(profileNow().frequency, 'daily', 'the rest of the plan stays');
  assert.ok(store.loadState().start.later.doneAt, 'offered once');
  assert.equal(laterOf(), null);
});

test('with the terms permission a required legal box asks no Terms question before the yes; without it the question comes', () => {
  const TERMS = 'I have read and agree to the Privacy Notice';
  const questions = [{ label: 'Email', required: true, type: 'input_text' }, { label: TERMS, required: true, type: 'multi_value_single_select', options: ['I agree'] }];
  const j = ready(7, { questions, fieldMap: { ...fieldMapOf(), [store.normLabel(TERMS)]: { source: 'legal' } } });
  const termsAsked = (profile) => (qs.approvalQuestions({ ...j, sheet: sheetLib.buildSheet({ job: j, questions, profile }) }).questions || []).some((x) => x.header === 'Terms');
  assert.equal(termsAsked({ ...BASE, applyMode: 'auto_no_new', autoAllow: ['terms'] }), false);
  for (const off of [{ applyMode: 'auto_no_new', autoAllow: ['answers'] }, { applyMode: 'auto_no_new' }, { applyMode: 'attended', autoAllow: ['terms'] }]) assert.equal(termsAsked({ ...BASE, ...off }), true, JSON.stringify(off));
});

test('3 applications the person okayed that went out count as the test form; fewer do not', () => {
  const yes = (s, key) => { s.approvals[key] = { sheetHash: 'h', at: new Date().toISOString() }; };
  const jobs = [sent(1), sent(2), sent(3)];
  reset(jobs, { ...BASE, applyMode: 'attended' }, (s) => { yes(s, jobs[0].key); yes(s, jobs[1].key); });
  assert.deepEqual(J('start', 'record', '--mode', 'auto_no_new').json.consent, { ok: true, testForm: true }, 'two okayed sends: the test form still comes');
  assert.equal(J('start', 'record', '--mode', 'attended').code, 0);
  store.updateState((s) => yes(s, jobs[2].key));
  assert.deepEqual(J('start', 'record', '--mode', 'auto_no_new').json.consent, { ok: true, testForm: false });
});

test('turning off sending on its own stays off when a later record changes only the schedule, count or where', () => {
  reset([], { ...BASE, applyMode: 'attended' });
  const on = J('start', 'record', '--mode', 'auto_no_new', '--words', 'Yes, send them');
  assert.equal(on.json.consent.ok, true, on.stdout);
  assert.ok(store.loadState().consent.unattended);
  assert.equal(J('consent', 'revoke', 'unattended').code, 0);
  for (const change of [['--frequency', 'weekly'], ['--every', '3 hours', '--mode', 'auto_no_new'], ['--catch-up', '20', '--per-round', '5'], ['--where', 'site']]) {
    const r = J('start', 'record', ...change);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(store.loadState().consent.unattended, null, `${change.join(' ')}: still off`);
  }
  // "ask me again", then a new yes: that switch turns it on again
  assert.equal(J('start', 'record', '--mode', 'attended').code, 0);
  assert.equal(J('start', 'record', '--mode', 'auto_no_new').json.consent.ok, true);
});

test('a switch to sending on its own that the rules cannot cover saves nothing: no rules, no mode, no count, no consent', () => {
  const { places, ...noPlace } = BASE;
  reset([], { ...noPlace, search: { role: 'software engineer' }, applyMode: 'attended' });
  const rulesFile = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json');
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
  const before = [read(profileFile()), read(rulesFile), JSON.stringify(store.loadState())];
  const r = J('start', 'record', '--mode', 'auto_no_new', '--catch-up', '20', '--per-round', '5', '--words', 'Yes, send them');
  assert.equal(r.code, 4, r.stdout);
  assert.match(r.json.needs.join(), /no place/);
  assert.deepEqual([read(profileFile()), read(rulesFile), JSON.stringify(store.loadState())], before, 'profile, rules and state are as they were');
});

test('the switch copies nothing from the search: an older profile that kept remote at the top level switches, and a search the person changes later needs no new yes', async () => {
  const ap = await import(`${S}apply.mjs`);
  const ov = await import(`${S}overlay.mjs`);
  const { places, ...noPlace } = BASE;
  reset([], { ...noPlace, places: [], remote: true, search: { role: 'software engineer' }, applyMode: 'attended' });
  const r = J('start', 'record', '--mode', 'auto_no_new', '--words', 'Yes, send them');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(profileNow().unattended, undefined, 'no rules are copied from the search');
  assert.equal(J('profile', 'set', JSON.stringify({ places: ['Munich'], remote: false, search: { role: 'data engineer' } })).code, 0);
  assert.deepEqual(ap.consentStatus(store.loadState(), profileNow(), ov.loadOverlay()), { ok: true }, 'the consent stands');
  const munich = ready(1, { city: 'Munich', mark: 'fit', fit: 95, placeFit: 'yes', placeFitFor: ['Munich'] });
  assert.equal(ap.unattendedRuleFailure(munich, profileNow(), ov.loadOverlay()), null, 'the gate reads the new place');
});

test('"Apply for me from the start": one filled form waits for the person\'s yes before anything goes out on its own', () => {
  const a = ready(1);
  const b = ready(2);
  reset([a, b], BASE);
  const rec = J('start', 'record', '--mode', 'auto_no_new', '--no-pick');
  readAgain();
  assert.deepEqual(rec.json.consent, { ok: true, testForm: true }, rec.stdout);
  J('batch', 'open', '--unattended');
  const h = J('apply', 'next', '--all', '--unattended').json;
  assert.equal(h.handouts.length, 1, 'one test form, even with two hosts free');
  assert.deepEqual([h.handout.dryRun, h.handout.submit], [true, false]);
  const tested = h.handout.key;
  assert.equal(endFill(home, ['dryrun', 'record'], tested).code, 0);
  assert.equal(J('apply', 'next', '--all', '--unattended').json.refused, 'test_form_waits', 'nothing else is filled until the yes');
  J('batch', 'close');
  assert.match(J('report').stdout, /^test form \(for you, not the person\): Co\d is filled/m);
  assert.equal(J('report', '--unattended').stdout.includes('test form (for you'), false, 'never asked while the person is away');
  const card = J('ask', 'dryrun').json;
  assert.equal(card.key, tested);
  // "Send it": the test form is confirmed and this one goes out after the yes; the next ones go out on their own
  assert.equal(J('dryrun', 'confirm').code, 0);
  assert.equal(J('approve', tested).code, 0);
  J('batch', 'open');
  const now = J('apply', 'next', '--all').json;
  assert.deepEqual(now.handouts.map((x) => [x.key, x.submit]), [[tested, true]]);
  store.updateState((s) => { s.jobs[tested].status = 'submitted'; s.jobs[tested].inFlight = null; });
  J('batch', 'close');
  J('batch', 'open', '--unattended');
  const own = J('apply', 'next', '--all', '--unattended').json;
  assert.deepEqual(own.handouts.map((x) => [x.dryRun, x.submit]), [[false, true]], own.refused || JSON.stringify(own.queue));
  J('batch', 'close');
});

test('a bot check after the test fill keeps that form as the one that waits; its first look leaves the submit to the person in Chrome', () => {
  const a = ready(1);
  const b = ready(2);
  reset([a, b], BASE);
  J('start', 'record', '--mode', 'auto_no_new', '--no-pick');
  readAgain();
  J('batch', 'open', '--unattended');
  const tested = J('apply', 'next', '--all', '--unattended').json.handout.key;
  const other = tested === a.key ? b.key : a.key;
  assert.equal(endFill(home, ['dryrun', 'record'], tested).code, 0);
  assert.equal(J('stop', tested, '--step', stepOf(tested), '--kind', 'captcha', '--filled').code, 0);
  assert.equal(J('apply', 'next', '--all', '--unattended').json.refused, 'test_form_waits', 'no second test form on another site');
  J('batch', 'close');
  const card = J('ask', 'dryrun').json;
  assert.equal(card.key, tested);
  assert.equal(card.record[qs.SEND_IT], undefined, 'the skill offers no send of a form a bot check stopped');
  assert.ok(!card.questions[0].options.some((o) => o.label === qs.SEND_IT));
  assert.deepEqual(qs.validateAsk(card), []);
  // the person's yes to the answers confirms the test form; this one stays theirs to submit, and the next goes out on its own
  assert.equal(J('dryrun', 'confirm').code, 0);
  J('batch', 'open', '--unattended');
  const own = J('apply', 'next', '--all', '--unattended').json;
  assert.deepEqual(own.handouts.map((x) => [x.key, x.dryRun, x.submit]), [[other, false, true]], own.refused || JSON.stringify(own.queue));
  assert.equal(lastCheck(home, tested, store.loadState().jobs[tested].sheet.hash).code, 4);
  J('batch', 'close');
  assert.equal(J('submitted', tested).code, 0);
  assert.equal(store.loadState().jobs[tested].status, 'submitted');
});

test('a fill-only test fill whose fill completes before the bot check stays the one form that waits', () => {
  const a = ready(1);
  const b = ready(2);
  reset([a, b], BASE);
  J('start', 'record', '--mode', 'auto_no_new', '--no-pick');
  readAgain();
  assert.equal(J('fillonly', a.key, 'on').code, 0);
  J('batch', 'open', '--unattended');
  const h = J('apply', 'next', '--all', '--unattended').json;
  assert.deepEqual([h.handout.key, h.handout.dryRun, h.handout.fillOnly, h.handout.submit], [a.key, true, true, false], JSON.stringify(h.queue));
  assert.equal(endFill(home, ['fill', 'done'], a.key).code, 0);
  assert.equal(J('stop', a.key, '--step', h.handout.step, '--kind', 'captcha', '--filled').code, 0, 'the step that filled it still says that a bot check came up');
  assert.equal(J('apply', 'next', '--all', '--unattended').json.refused, 'test_form_waits', 'no second test form on another site');
  J('batch', 'close');
  const card = J('ask', 'dryrun').json;
  assert.equal(card.key, a.key);
  assert.equal(card.record[qs.SEND_IT], undefined, 'the person submits it in Chrome');
});

test('a test form whose tab is gone no longer waits: no first look, nothing to confirm, and the next form is a test fill again', () => {
  const a = ready(1);
  const b = ready(2);
  reset([a, b], BASE);
  J('start', 'record', '--mode', 'auto_no_new', '--no-pick');
  readAgain();
  J('batch', 'open', '--unattended');
  const tested = J('apply', 'next', '--all', '--unattended').json.handout.key;
  const other = tested === a.key ? b.key : a.key;
  assert.equal(J('stop', tested, '--step', stepOf(tested), '--kind', 'captcha', '--filled').code, 0);
  assert.equal(J('stop', tested, '--kind', 'captcha').code, 0); // the filled tab is gone
  J('batch', 'close');
  assert.equal(J('ask', 'dryrun').json.asked, false, 'no "Send it" for a form the person cannot see');
  assert.notEqual(J('dryrun', 'confirm').code, 0, 'no test form to confirm');
  J('batch', 'open', '--unattended');
  const next = J('apply', 'next', '--all', '--unattended').json;
  assert.deepEqual(next.handouts.map((x) => [x.key, x.dryRun, x.submit]), [[other, true, false]], next.refused || JSON.stringify(next.queue));
  J('batch', 'close');
});

test('a fill-only test fill with no bot check is not the test form: it waits for the person in Chrome, and the next round fills another test form', () => {
  const a = ready(1);
  const b = ready(2);
  reset([a, b], BASE);
  J('start', 'record', '--mode', 'auto_no_new', '--no-pick');
  readAgain();
  assert.equal(J('fillonly', a.key, 'on').code, 0);
  J('batch', 'open', '--unattended');
  const h = J('apply', 'next', '--all', '--unattended').json;
  assert.deepEqual([h.handout.key, h.handout.dryRun, h.handout.fillOnly], [a.key, true, true], JSON.stringify(h.queue));
  assert.equal(endFill(home, ['fill', 'done'], a.key).code, 0);
  J('batch', 'close');
  assert.equal(J('ask', 'dryrun').json.asked, false, 'no "Send it" card for a form the skill never sends');
  J('batch', 'open', '--unattended');
  const next = J('apply', 'next', '--all', '--unattended').json;
  assert.deepEqual(next.handouts.map((x) => [x.key, x.dryRun, x.submit]), [[b.key, true, false]], next.refused || JSON.stringify(next.queue));
  J('batch', 'close');
});

test('a form the site refused stays held through an unrelated edit and a rebuild, and the field it named is asked', () => {
  const WHERE = 'Which location would you prefer?';
  const form = (required) => {
    const file = path.join(home, `refused-${required}.json`);
    fs.writeFileSync(file, JSON.stringify([
      { label: 'Email', required: true, type: 'input_text', options: [] },
      { label: WHERE, required, type: 'multi_value_single_select', options: ['Berlin', 'Bonn'] },
    ]));
    return file;
  };
  const a = ready(1, { status: 'prepared', sheet: null });
  reset([a], { ...BASE, facts: { email: 'ada@example.test' }, applyMode: 'auto_no_new', unattended: { minScore: 0 } });
  const job = () => store.loadState().jobs[a.key];
  const handouts = () => J('apply', 'next', '--all', '--unattended').json.handouts || [];
  J('consent', 'record', 'unattended');
  store.updateState((s) => { s.consent.dryRun = { records: [], confirmedAt: new Date().toISOString() }; });
  assert.equal(J('sheet', 'build', a.key, '--questions', form(false)).code, 0);
  assert.equal(J('sheet', 'check', a.key).json.ok, true);
  J('batch', 'open', '--unattended');
  const [first] = handouts();
  assert.equal(lastCheck(home, a.key, first.sheetHash).json.ok, true);
  // The page refuses the click and names the location. The stop kind is the one step 6 of the guide gives for that.
  const step6 = fs.readFileSync(new URL('../../skills/everjobs-start/references/apply.md', import.meta.url), 'utf8').split('6. **Outcome:**')[1];
  const [, kind] = /`J stop <key> --step <step> --kind (\w+) --not-sent /.exec(step6);
  J('stop', a.key, '--step', first.step, '--kind', kind, '--not-sent', 'Please choose a location');
  assert.deepEqual([job().mayAt, job().parked.reasons], [null, ['fill_problem']], 'it surely did not go out, so it is no unknown outcome');
  // Too early: the unattended batch is still open, so the corrected list is refused and nothing changes.
  const before = JSON.stringify(job());
  const early = J('sheet', 'build', a.key, '--questions', form(true));
  assert.equal(early.code, 4, early.stdout);
  assert.match(early.stdout, /sheet build is refused while a batch is open/);
  assert.equal(JSON.stringify(job()), before);
  assert.equal(job().questions.find((q) => q.label === WHERE).required, false);
  J('batch', 'close');
  const unrelatedEdit = (value) => {
    assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', value, '--words', 'unrelated').code, 0);
    J('batch', 'open', '--unattended');
    assert.deepEqual(handouts(), [], 'a refused form goes out again after an unrelated edit');
    J('batch', 'close');
  };
  unrelatedEdit('never');
  // The helper's full list with the named field marked, through the usual build and check: one card, and it lasts.
  assert.equal(J('sheet', 'build', a.key, '--questions', form(true)).code, 0);
  J('sheet', 'check', a.key, '--live', form(true));
  const cards = () => J('ask', 'facts').json.cards || [];
  assert.equal(cards().length, 1);
  assert.match(cards()[0].questions[0].question, /location/);
  unrelatedEdit('always');
  assert.equal(cards().length, 1);
  assert.equal(J('facts', 'answer', cards()[0].ids[0], 'Berlin').code, 0);
  assert.equal(J('sheet', 'build', a.key, '--questions', form(true)).code, 0);
  assert.equal(J('sheet', 'check', a.key, '--live', form(true)).json.ok, true);
  J('batch', 'open', '--unattended');
  assert.deepEqual(handouts(), [], 'held until it is unparked');
  J('unpark', a.key);
  J('batch', 'open', '--unattended'); // a call with nothing to hand out closes the batch
  const [next] = handouts();
  assert.notEqual(next.sheetHash, first.sheetHash);
  assert.deepEqual(job().sheet.fields.map((f) => f.value), ['ada@example.test', 'Berlin']);
  J('batch', 'close');
});
