// The person's yes and what follows it: the approval page shows what goes out in their name and its yes counts for that form only; the
// line after a send names what went out, once; the contacts offer comes once, after the first send, only with paid extras on; the offer
// to send on their own needs 3 sends in a row okayed with nothing changed and a turn that asks nothing else; turning it off stays off
// whatever else a later plan record changes; and before the first form goes out on its own, one filled form waits for the person's yes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as wantsLib from '../../skills/everjobs-start/scripts/lib/wants.mjs';
import { formRead, mkJob, runJobs, tmpHome, endFill, lastCheck, stepOf } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const qs = await import(`${S}questions.mjs`);
const J = (...a) => runJobs(home, a);
const EEO = 'Decline every voluntary demographic question (test placeholder).';
const BASE = { eeoText: EEO, search: { role: 'software engineer', place: 'Berlin' }, places: ['Berlin'], referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } };
const profileFile = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
const profileNow = () => JSON.parse(fs.readFileSync(profileFile(), 'utf8'));

// A job ready to go, each on its own employer host: a fit job, its place judged, its sheet checked. Its form page has the shape of an
// employer's own page (no board token or job id), so each host is its own apply slot (lib/apply.mjs).
const ownPage = (j) => (j.employerPosting ? { ...j, employerPosting: { ...j.employerPosting, token: null, jobId: null } } : j);
const ready = (n, over = {}) => ownPage(mkJob({ key: `https://jobs.site${n}.test/acme/jobs/${n}`, ats: 'employer_site', status: 'apply_ready', company: `Co${n}`, title: 'Software Engineer', city: 'Berlin', fit: 95, mark: 'fit', action: 'send', sheet: { hash: `h${n}`, passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label: 'Email', value: 'a@b.test', tag: 'fact', required: true }] }, v: 1, ...over }));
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

test('the approval page shows what goes out in the person\'s name, and its yes counts only for the form shown', () => {
  const fields = [
    { label: 'Email', value: 'a@b.test', tag: 'fact', required: true },
    { label: 'Work authorization', value: 'Canadian, needs TN for the US', tag: 'fact', src: 'said', required: true },
    { label: 'Pick one', value: 'Evenings', tag: 'fact', src: 'said', required: true },
    { label: 'When can you start?', is: 'start_date', value: 'In 2 weeks', tag: 'answer', required: true },
    { label: 'Expected salary in euros', is: 'wanted_pay', value: '90000', tag: 'answer', required: true },
    { label: 'Why us?', value: 'Your inference work is the next step for me.', tag: 'new_writing', required: true },
  ];
  const a = ready(1, { sheet: { hash: 'h1', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields } });
  reset([a]);
  const card = J('ask', 'approve').json;
  assert.equal(card.questions.length, 1);
  const page = card.questions[0].question;
  assert.match(page, /From what you told me, "Work authorization": Canadian, needs TN for the US/);
  assert.match(page, /From what you told me, "Pick one": Evenings/, 'also an answer that no topic names');
  assert.match(page, /Software Engineer · on jobs\.site1\.test/, 'the site the answers go to');
  assert.match(page, /Start date: In 2 weeks/);
  assert.match(page, /Pay: 90000/);
  assert.match(page, /I wrote this, check it:\nWhy us\? "Your inference work is the next step for me\."/, 'only the text the writer wrote is marked as ours');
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

const waiting = () => { const r = J('apply', 'next', '--all', '--unattended').json; return [r.handouts, r.queue.map((q) => q.reason)]; };
test('"Apply for me from the start": one filled form waits for the person\'s yes before anything goes out on its own', () => {
  const a = ready(1);
  const b = ready(2);
  // one application they okayed went out before: too few to have seen how it answers
  const before = ready(3, { status: 'submitted' });
  reset([a, b, before], BASE, (s) => { s.approvals[before.key] = { sheetHash: 'h3', at: new Date().toISOString() }; });
  const rec = J('start', 'record', '--mode', 'auto_no_new', '--no-pick');
  readAgain();
  assert.deepEqual(rec.json.consent, { ok: true, testForm: true }, rec.stdout);
  J('batch', 'open', '--unattended');
  const h = J('apply', 'next', '--all', '--unattended').json;
  assert.equal(h.handouts.length, 1, 'one test form, even with two hosts free');
  assert.deepEqual([h.handout.dryRun, h.handout.submit], [true, false]);
  const tested = h.handout.key;
  assert.equal(endFill(home, ['dryrun', 'record'], tested).code, 0);
  assert.deepEqual(waiting(), [[], ['test_form_waits', 'test_form_waits']], 'nothing else is filled until the yes');
  J('batch', 'close');
  assert.match(J('report').stdout, /^test form \(for you, not the person\): Co\d is filled/m);
  assert.equal(J('report', '--unattended').stdout.includes('test form (for you'), false, 'never asked while the person is away');
  const card = J('ask', 'dryrun').json;
  assert.equal(card.key, tested);
  // "Send it": the test form is confirmed and goes out after the yes, and from now on the others go too, also while the person is in the chat
  assert.equal(J('dryrun', 'confirm').code, 0);
  assert.equal(J('approve', tested).code, 0);
  J('batch', 'open');
  assert.deepEqual(J('apply', 'next', '--all').json.handouts.map((x) => [x.key, x.dryRun, x.submit]), [a, b].map((j) => [j.key, false, true]));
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
  assert.deepEqual(waiting(), [[], ['test_form_waits']], 'no second test form on another site');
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
  const a = ready(1, { status: 'prepared', sheet: null, form: formRead({ Email: 'email', [WHERE]: 'none' }) });
  reset([a], { ...BASE, facts: { email: 'ada@example.test' }, applyMode: 'auto_no_new' });
  const job = () => store.loadState().jobs[a.key];
  const handouts = () => J('apply', 'next', '--all', '--unattended').json.handouts || [];
  J('consent', 'record', 'unattended');
  store.updateState((s) => { s.consent.dryRun = { records: [], confirmedAt: new Date().toISOString() }; });
  assert.equal(J('sheet', 'build', a.key, '--questions', form(false)).code, 0);
  assert.equal(J('sheet', 'check', a.key).json.ok, true);
  J('batch', 'open', '--unattended');
  const [first] = handouts();
  assert.equal(lastCheck(home, a.key, first.sheetHash).json.ok, true);
  // The page refuses the click and names the location. The stop kind is the one the guide gives for that.
  const refused = fs.readFileSync(new URL('../../skills/everjobs-start/references/apply.md', import.meta.url), 'utf8').split('**It did not go out:**')[1];
  const [, kind] = /`J stop <key> --step <step> --kind (\w+) --not-sent /.exec(refused);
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
  const open = () => J('ask', 'facts').json.forms.flatMap((f) => f.open);
  assert.equal(open().length, 1);
  assert.match(open()[0].question, /location/);
  unrelatedEdit('always');
  assert.equal(open().length, 1);
  assert.equal(J('answer', 'add', '--key', a.key, '--label', open()[0].id, '--value', 'Berlin').code, 0);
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
