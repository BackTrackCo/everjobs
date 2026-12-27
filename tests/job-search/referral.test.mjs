import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as wantsLib from '../../skills/everjobs-start/scripts/lib/wants.mjs';
import { mkJob, runJobs, tmpHome, lastCheck, testFormSeen, handOut, byLabelSheet } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ref = await import(`${S}referral.mjs`);
const qs = await import(`${S}questions.mjs`);
const sheet = byLabelSheet(await import(`${S}sheet.mjs`));
const work = await import(`${S}work.mjs`);
const jobsCli = await import('../../skills/everjobs-start/scripts/jobs.mjs');
const J = (...a) => runJobs(home, a);
const EEO = 'Decline every voluntary demographic question (test placeholder).';

// What the person said for sending automatically; the places are the search's.
const U = { minScore: 50 };
const prof = (extra = {}) => ({ eeoText: EEO, applyMode: 'auto_no_new', places: ['Berlin'], unattended: U, ...extra });
const reset = (jobs = [], profile = prof()) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify(profile));
  store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.wantsFor !== undefined) j.wantsFor = wantsLib.wantsVersion(profile); });
};
const job = (n, company, over = {}) => mkJob({ key: `https://jobs.site${n}.test/${company}/jobs/${n}`, status: 'apply_ready', company, title: 'Software Engineer', city: 'Berlin', fit: 90, placeFit: 'yes', placeFitFor: ['Berlin'], verifiedAt: new Date().toISOString(), employerPosting: { url: `https://jobs.site${n}.test/${company}/jobs/${n}`, system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed' }, sheet: { hash: `h${n}`, passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [] }, ...over });
const profileFile = () => JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), 'utf8'));
const empty = { rules: [], lessons: [] };
const ANSWERED = { referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } };

// An auto mode ready to hand out: consent recorded and the dry run confirmed.
function auto(jobs, profile = prof()) {
  reset(jobs, profile);
  J('rules', 'add', '--effect', 'period_max', '--value', '5', '--words', 'five');
  J('consent', 'record', 'unattended');
  testFormSeen(store);
}
const handout = () => { J('batch', 'open', '--unattended'); const r = J('apply', 'next', '--unattended'); return r; };
const clean = () => { J('batch', 'close'); store.updateState((s) => { for (const j of Object.values(s.jobs)) { j.parked = null; delete j.inFlight; } }); };

test('with no pick, auto apply waits for the list: no handout, no may-submit, 30 days later too, and one waiting item that never wakes the model', () => {
  const a = job(2, 'Acme Placeholder');
  auto([a]);
  J('batch', 'open', '--unattended');
  let r = J('apply', 'next', '--unattended');
  assert.equal(r.json.handout, null);
  assert.deepEqual(r.json.queue, [{ key: a.key, reason: 'referral_list_unanswered' }]);
  assert.equal(store.loadState().jobs[a.key].parked, null, 'a wait, not a stop: the answer lets it go');
  J('batch', 'close');
  const later = Date.now() + 30 * 86400000;
  const profile = profileFile();
  assert.equal(ref.referralListAnswered(profile), false);
  const items = work.buildWorkList(store.loadState(), empty, later, profile).items.filter((i) => i.reason === 'referral_list');
  assert.equal(items.length, 1);
  assert.equal(work.waitsForPerson(store.loadState(), profile, items[0], empty), true, 'it never wakes the model');
  assert.match(items[0].gate, /J referral list set/);
  assert.match(work.notifyLine(store.loadState(), empty, Date.now()).line, /referral/);
  J('batch', 'open', '--unattended');
  store.updateState((s) => { handOut(s, a.key, { mode: 'unattended' }); });
  assert.equal(lastCheck(home, a.key, 'h2').json.why, 'referral_list_unanswered');
  clean();
  assert.equal(J('referral', 'list', 'set', '--words', 'none', '--json', '[]').code, 0);
  r = handout();
  assert.equal(r.json.handout.key, a.key, 'after the answer the handout goes out');
});

test('a listed company holds its jobs in every mode: no handout, no submit, no approval, no work item; fill-only and open-only show the note and never hold', () => {
  const a = job(4, 'Acme Placeholder');
  auto([a]);
  const set = J('referral', 'list', 'set', '--words', 'Acme Placeholder (Pat Placeholder)', '--json', '[{"company": "Acme Placeholder", "referrer": "Pat Placeholder"}]');
  assert.deepEqual(set.json.companies, [{ company: 'Acme Placeholder', referrer: 'Pat Placeholder' }]);
  assert.equal(profileFile().referrals['acme placeholder'].status, 'pending');
  const r = handout();
  assert.deepEqual(r.json.queue, [{ key: a.key, reason: 'referral_pending' }]);
  clean();
  J('batch', 'open', '--unattended');
  store.updateState((s) => { handOut(s, a.key, { mode: 'unattended' }); });
  assert.equal(lastCheck(home, a.key, 'h4').json.why, 'referral_pending');
  clean();
  const q = qs.approvalQuestions(a, 'employer', { referral: ref.recordOf(profileFile(), a.company) });
  assert.ok(q.application.includes('referral pending at Acme Placeholder: Pat Placeholder'));
  assert.ok(!q.questions[0].options.some((o) => /wait|referral/i.test(o.label)), 'no option to wait: the hold is the referral\'s own');
  for (const applyMode of ['fill_only', 'open_only']) {
    const p = { ...profileFile(), applyMode };
    assert.equal(ref.referralNote(p, a), 'referral pending at Acme Placeholder: Pat Placeholder', applyMode);
  }
  // attended: no approval, no work item, and a yes given before the referral was listed stops at the last submit check
  reset([a], prof({ applyMode: 'attended' }));
  J('referral', 'list', 'set', '--words', 'Acme Placeholder', '--json', '[{"company": "Acme Placeholder"}]');
  assert.equal(J('ask', 'approval', '--key', a.key).json.why, 'referral_pending');
  assert.equal(J('approve', a.key).json.why, 'referral_pending');
  J('ask', 'approve');
  assert.notEqual(J('approve', '--all').code, 0, 'nothing to approve');
  const list = work.buildWorkList(store.loadState(), empty, Date.now(), profileFile());
  assert.ok(!list.items.some((i) => i.key === a.key), 'no apply_ready item asks the model for a yes');
  assert.deepEqual(list.inventory.filter((i) => i.key === a.key).map((i) => i.waits), ['referral_pending']);
  assert.ok(!(`yes:${a.key}` in work.waitingSetRaw(store.loadState())), 'no push says it waits for a yes');
  const report = J('report').stdout;
  assert.match(report, /Acme Placeholder, Berlin \| waiting for your referral/);
  assert.doesNotMatch(report, /Need your yes/);
  store.updateState((s) => { s.approvals[a.key] = { sheetHash: 'h4', at: new Date().toISOString() }; s.jobs[a.key].sheet = { hash: 'h4', passed: true, fields: [], unanswered: [], forbidden: [], eeoMissing: false }; handOut(s, a.key); });
  J('batch', 'open');
  assert.equal(lastCheck(home, a.key, 'h4').json.why, 'referral_pending');
  store.updateState((s) => { delete s.jobs[a.key].inFlight; });
  assert.deepEqual(J('apply', 'next').json.queue, [{ key: a.key, reason: 'referral_pending' }], 'an attended round hands it to no browser');
  // "Fill it, I submit" is the person's own submit: it is never held
  assert.equal(J('approve', a.key, '--fill-only').code, 0);
  store.updateState((s) => { s.jobs[a.key].fillOnly = false; });
  // the referral is in: the hold ends and the job goes on under the apply mode
  assert.equal(J('referral', 'in', 'Acme Placeholder').code, 0);
  store.updateState((s) => { handOut(s, a.key); });
  { const r = lastCheck(home, a.key, 'h4'); assert.equal(r.json.ok, true, r.stdout); }
  J('batch', 'close');
});

test('"Submit it now" on a filled form is the skill\'s submit: a pending referral holds it when offered, recorded and sent', () => {
  const a = job(6, 'Acme Placeholder', { fillReady: { at: new Date().toISOString() }, fillOnly: true });
  reset([a], prof({ ...ANSWERED, applyMode: 'attended' }));
  J('referral', 'list', 'set', '--words', 'Acme Placeholder', '--json', '[{"company": "Acme Placeholder"}]');
  // the person's own submit in Chrome is never held, so the job stays filled and the report still asks for that submit
  const rep = J('report').stdout;
  assert.doesNotMatch(rep, /Submit it now/, 'the skill\'s submit is not offered');
  // the work item names the person's own choices, not the approval call that refuses in this state
  const item = work.buildWorkList(store.loadState(), empty, Date.now(), profileFile()).items.find((i) => i.key === a.key);
  assert.equal(item.reason, 'fill_ready');
  assert.match(item.gate, /J submitted <key>/);
  assert.match(item.gate, /J approve <key> --withdraw --skip/);
  assert.equal(J('ask', 'approval', '--key', a.key).json.why, 'referral_pending', 'not offered');
  const rec = J('approve', a.key, '--submit-now');
  assert.equal(rec.json.why, 'referral_pending', 'not recorded');
  assert.ok(!store.loadState().jobs[a.key].submitNow && !store.loadState().approvals[a.key]);
  // picked before the company was listed: the last check and the hand-out hold it
  store.updateState((s) => { const j = s.jobs[a.key]; s.approvals[a.key] = { sheetHash: 'h6', at: new Date().toISOString() }; j.submitNow = { sheetHash: 'h6', fillRules: '[]', at: new Date().toISOString() }; j.fillOnly = false; });
  J('batch', 'open');
  assert.deepEqual(J('apply', 'next').json.queue, [{ key: a.key, reason: 'referral_pending' }], 'not sent');
  store.updateState((s) => { s.jobs[a.key].parked = null; handOut(s, a.key); });
  assert.equal(lastCheck(home, a.key, 'h6').json.why, 'referral_pending');
  // the referral is in: "Submit it now" goes on
  J('referral', 'in', 'Acme Placeholder');
  assert.equal(lastCheck(home, a.key, 'h6').json.ok, true);
  J('batch', 'close');
});

test('adding and removing later come only from the person\'s words; setting the list again keeps status and referrer of companies still listed', () => {
  const a = job(6, 'Acme Placeholder');
  auto([a], prof(ANSWERED));
  assert.equal(J('referral', 'add', 'Acme Placeholder', '--referrer', 'Pat Placeholder').code, 2, 'no words, no change');
  assert.equal(J('referral', 'add', 'Acme Placeholder', '--referrer', 'Pat Placeholder', '--words', 'add Acme Placeholder, Pat Placeholder can refer me').code, 0);
  assert.deepEqual(handout().json.queue, [{ key: a.key, reason: 'referral_pending' }], 'the new company holds');
  clean();
  assert.equal(J('referral', 'remove', 'Acme Placeholder').code, 2);
  assert.equal(J('referral', 'remove', 'Acme Placeholder', '--words', 'drop Acme Placeholder').code, 0);
  assert.equal(handout().json.handout.key, a.key, 'released');
  clean();
  J('referral', 'add', 'Acme Placeholder', '--referrer', 'Pat Placeholder', '--words', 'back again');
  J('referral', 'asked', 'Acme Placeholder');
  J('referral', 'without', 'Acme Placeholder');
  J('referral', 'add', 'Acme Placeholder', '--words', 'add Acme Placeholder again');
  assert.equal(profileFile().referrals['acme placeholder'].askedAt, undefined, 'listed again: a new ask, so no old clock');
  J('referral', 'asked', 'Acme Placeholder');
  J('referral', 'name', 'Acme Placeholder', 'Kim Placeholder');
  assert.equal(profileFile().referrals['acme placeholder'].askedAt, undefined, 'a new referrer: a new ask');
  J('referral', 'name', 'Acme Placeholder', 'Pat Placeholder');
  J('referral', 'in', 'Acme Placeholder');
  J('referral', 'list', 'set', '--words', 'Acme Placeholder; Beta Placeholder', '--json', '[{"company": "Acme Placeholder"}, {"company": "Beta Placeholder"}]');
  const p = profileFile();
  assert.equal(p.referrals['acme placeholder'].status, 'in', 'kept');
  assert.equal(p.referrals['acme placeholder'].referrer, 'Pat Placeholder', 'kept');
  assert.equal(p.referrals['beta placeholder'].status, 'pending');
  J('referral', 'list', 'set', '--words', 'Beta Placeholder', '--json', '[{"company": "Beta Placeholder"}]');
  assert.deepEqual(Object.keys(profileFile().referrals), ['beta placeholder'], 'the rest is dropped');
  assert.equal(J('referral', 'list').json.companies.length, 1);
  assert.equal(J('referral', 'remove', 'Gamma Placeholder', '--words', 'x').code, 2, 'not on the list');
});

// One referral step run in this process; `between` runs after the step's first read of the profile and before its write, as a second
// process would (the person's change in chat while the board sends a click).
async function stepWith(args, between) {
  const realWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = () => true;
  try { await jobsCli.commands.referral(args, { get words() { between(); return undefined; } }); } finally { process.stdout.write = realWrite; process.exitCode = 0; }
}

test('a board step and a change in chat that overlap keep both: the step reads the profile and checks the batch again in the state lock', async () => {
  reset([job(12, 'Acme Placeholder')], prof(ANSWERED));
  J('referral', 'add', 'Acme Placeholder', '--words', 'add Acme Placeholder');
  await stepWith(['notyet', 'acme placeholder'], () => J('referral', 'add', 'Beta Placeholder', '--words', 'add Beta Placeholder'));
  const p = profileFile();
  assert.ok(p.referrals['acme placeholder'].pendingAt, '"Not yet" is recorded');
  assert.equal(p.referrals['beta placeholder'].status, 'pending', 'and the company added in chat is kept');
  await assert.rejects(stepWith(['in', 'acme placeholder'], () => J('batch', 'open', '--unattended')), /refused while a batch is open/, 'a batch opened in the gap refuses a step that releases a job');
  assert.equal(profileFile().referrals['acme placeholder'].status, 'pending');
  J('batch', 'close');
});

// ---- the "also worked at" hints --------------------------------------------------------------------------------

test('a referral is never emailed: J referral email is refused and the email list never holds a referral', () => {
  reset([job(30, 'Acme Placeholder')], prof(ANSWERED));
  J('referral', 'list', 'set', '--words', 'Acme Placeholder (Pat Placeholder)', '--json', '[{"company": "Acme Placeholder", "referrer": "Pat Placeholder"}]');
  const file = path.join(home, 'draft2.txt');
  fs.writeFileSync(file, 'Hi Pat Placeholder, would you be willing to refer me for the engineering role at Acme Placeholder? Thank you.');
  assert.equal(J('referral', 'draft-save', 'acme placeholder', '--text', file).code, 0);
  assert.equal(J('referral', 'email', 'acme placeholder', 'person@example.test').code, 2);
  assert.deepEqual(J('email', 'batch').json.drafts, []);
  assert.equal(J('email', 'next').json.handout, null);
  assert.equal(profileFile().referrals['acme placeholder'].referrerEmail, undefined);
});
