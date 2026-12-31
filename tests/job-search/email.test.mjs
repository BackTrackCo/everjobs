import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const em = await import(`${S}email.mjs`);
const report = await import(`${S}report.mjs`);
const net = await import(`${S}net.mjs`);
const { wantsVersion } = await import(`${S}wants.mjs`);

const empty = { rules: [], lessons: [] };
const reset = (extra = {}) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState(), extra); });
};
const lead = (i, over = {}) => ({ url: `hn:${i}`, key: `hn:${i}`, source: 'hn', channel: 'email', author: `poster${i}`, handle: null, email: `hire${i}@acme${i}.test`, emailFromPost: true, employer: `Acme${i}`, role: 'Engineer', place: '', excerpt: 'x', status: 'new', intro: { channel: 'email', subject: `Hello ${i}`, text: `A short note ${i}.`, writtenAt: 'x' }, joinedJob: null, ...over });
const ids = () => em.pending(store.loadState()).map((c) => c.id);
const J = (...a) => runJobs(home, a);

test('only an address the poster published, found word for word by code, can be emailed, and never for a job the person skipped', () => {
  const job = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/1', status: 'reviewed' });
  const skipped = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/2', status: 'skipped' });
  reset({ jobs: { [job.key]: job, [skipped.key]: skipped }, leads: [lead(1), lead(2, { emailFromPost: false })] });
  store.updateState((s) => {
    // a people-search contact with an email address, and a model op that tries to claim the flag
    s.contacts[job.key] = [{ name: 'Lee', title: 'CTO', sourceUrl: 'https://acme.test/team', how: 'lee@acme.test', cares: 'x', channel: 'email', email: 'lee@acme.test', intro: { channel: 'email', subject: 's', text: 't' } }];
    s.contacts[skipped.key] = [{ ...s.contacts[job.key][0], emailFromPost: true }];
  });
  store.applyOps([{ op: 'contact', key: job.key, name: 'Mo', title: '', sourceUrl: 'https://acme.test/t', how: 'mo@acme.test', cares: 'x', channel: 'email', email: 'mo@acme.test', emailFromPost: true }]);
  const refs = em.candidates(store.loadState()).map((c) => c.ref);
  assert.deepEqual(refs, ['lead:hn:1'], 'a team-page address, a forged flag, a lead without the flag and a skipped job stay drafts');
});

test('drafts wait for one batch question: only the ticked ones go, one at a time, and each send is recorded', () => {
  reset({ leads: [lead(1), lead(2), lead(3)] });
  const b = J('email', 'batch').json;
  assert.equal(b.drafts.length, 3);
  assert.equal(b.askMode, true, 'the first batch asks the mode once');
  assert.equal(J('email', 'next').json.handout, null, 'nothing is handed out before a yes');
  assert.deepEqual(J('email', 'next').json.queue.map((q) => q.reason), ['not_approved', 'not_approved', 'not_approved']);
  const [a, bb] = b.drafts;
  assert.equal(J('email', 'approve', a.id, '--skip-rest').code, 0);
  const h = J('email', 'next').json.handout;
  assert.equal(h.id, a.id);
  assert.deepEqual([h.to, h.subject, h.attachments], ['hire1@acme1.test', 'Hello 1', []], 'no attachment');
  assert.match(h.mailto, /^mailto:hire1@acme1\.test\?subject=Hello%201&body=/);
  assert.equal(J('email', 'sent', a.id, 'msg-1').json.status, 'sent');
  assert.equal(J('email', 'next').json.handout, null, 'the unticked drafts were skipped and never go');
  assert.equal(J('consent', 'record', 'email').code, 0);
  assert.equal(J('email', 'next', '--unattended').json.handout, null, 'later consent cannot revive an unticked draft');
  const st = store.loadState();
  assert.equal(st.emails.drafts[bb.id].status, 'skipped');
  assert.equal(em.pending(st).length, 0);
  assert.equal(J('email', 'approve', 'nope').code, 2);
});

test('a second email to the same address within 90 days is refused; after 90 days it may go', () => {
  reset({ leads: [lead(1)] });
  const [d] = J('email', 'batch').json.drafts;
  J('email', 'approve', d.id);
  J('email', 'sent', d.id, 'm1');
  // a new draft to the same address
  store.updateState((s) => { s.leads.push(lead(9, { email: 'HIRE1@acme1.test', intro: { channel: 'email', subject: 'again', text: 'second' } })); });
  const [n] = J('email', 'batch').json.drafts;
  J('email', 'approve', n.id);
  const r = J('email', 'next').json;
  assert.equal(r.handout, null);
  assert.equal(r.queue[0].reason, 'repeat_within_90_days');
  const st = store.loadState();
  const late = em.nextEmail(JSON.parse(JSON.stringify(st)), { profile: {}, overlay: empty, now: Date.parse(st.emails.sent['hire1@acme1.test']) + 91 * 86400000 });
  assert.equal(late.handout.id, n.id);
});

test('an explicit empty selection skips the whole batch even if future emails are automatic', () => {
  reset({ leads: [lead(1), lead(2)] });
  J('email', 'connector', 'send');
  assert.equal(J('email', 'batch').json.drafts.length, 2);
  assert.equal(J('email', 'approve').code, 2);
  assert.equal(J('email', 'batch').json.drafts.length, 2);
  assert.equal(J('email', 'approve', '--skip-rest').json.approved, 0);
  assert.equal(J('consent', 'record', 'email').code, 0);
  assert.equal(J('email', 'batch').json.drafts.length, 0);
  assert.equal(J('email', 'next', '--unattended').json.handout, null);
});

test('unattended email needs its own consent: refused inside a batch, kept through their own changes, revocable', () => {
  reset({ leads: [lead(1)] });
  const [d] = J('email', 'batch').json.drafts;
  assert.equal(J('email', 'connector', 'send').code, 0);
  assert.equal(J('email', 'next', '--unattended').json.queue[0].reason, 'no_email_consent');
  J('batch', 'open');
  assert.equal(J('consent', 'record', 'email').code, 4, 'refused inside a batch');
  assert.equal(J('email', 'approve', d.id).code, 4, 'a yes is refused inside a batch too');
  J('batch', 'close');
  assert.equal(J('consent', 'record', 'email').code, 0);
  assert.equal(store.loadState().emails.modeAsked !== null, true);
  const h = J('email', 'next', '--unattended').json.handout;
  assert.equal(h.id, d.id);
  assert.equal(h.via, 'send');
  assert.match(h.instruction, /connector's send tool/);
  // a rule the person adds keeps the consent
  J('rules', 'add', '--effect', 'exclude_company', '--value', 'Salesco', '--words', 'no Salesco');
  assert.ok(store.loadState().consent.email);
  assert.notEqual(J('email', 'next', '--unattended').json.queue[0].reason, 'no_email_consent');
  J('consent', 'revoke', 'email');
  assert.equal(store.loadState().consent.email, null);
  assert.equal(J('email', 'next', '--unattended').json.handout, null);
});

test('"pause" holds the intro emails too, with a yes or with the consent, until the person says go on; drafts are still made', () => {
  reset({ leads: [lead(1), lead(2)] });
  J('email', 'connector', 'send');
  J('consent', 'record', 'email');
  J('email', 'batch');
  J('email', 'approve', ids()[0]);
  J('sending', 'pause', 'stop for now');
  for (const mode of [[], ['--unattended']]) {
    const r = J('email', 'next', ...mode).json;
    assert.deepEqual([r.handout, r.refused], [null, 'sending_paused']);
    assert.equal(r.sendingPaused.words, 'stop for now');
  }
  // and an email that waits is no work for the session, so nothing wakes it
  const due = () => work.workList({ now: Date.now() }).items.filter((i) => i.reason === 'email_due').map((i) => i.waitsForPerson);
  assert.deepEqual(due(), [true]);
  store.updateState((s) => { s.leads.push(lead(3)); });
  assert.equal(J('email', 'batch').json.drafts.length, 3);
  J('sending', 'resume');
  assert.deepEqual(due(), [false]);
  assert.equal(J('email', 'next', '--unattended').json.handout.via, 'send');
});

test('unattended sends keep the person\'s rules: an excluded company, their lowest score for emails and a job judged by their old wishes stop it', () => {
  const job = (n, over) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'reviewed', company: `Acme${n}`, action: 'send', ...over });
  const [low, old] = [job(5, { fit: 40 }), job(6, { fit: 90, wantsFor: 'old' })];
  const pat = (n) => [{ name: 'Pat', title: '', sourceUrl: 'https://news.ycombinator.com/user?id=pat', how: `pat@acme${n}.test`, cares: 'x', channel: 'email', email: `pat@acme${n}.test`, emailFromPost: true, intro: { channel: 'email', subject: 's', text: 't' } }];
  reset({ jobs: { [low.key]: low, [old.key]: old }, contacts: { [low.key]: pat(5), [old.key]: pat(6) }, leads: [lead(1, { employer: 'Blocked Co' })] });
  J('profile', 'set', JSON.stringify({ emailMinScore: 70 }));
  J('email', 'batch');
  J('rules', 'add', '--effect', 'exclude_company', '--value', 'Blocked Co', '--words', 'never');
  J('consent', 'record', 'email');
  const r = J('email', 'next', '--unattended').json;
  assert.equal(r.handout, null);
  assert.deepEqual(r.queue.map((q) => q.reason).sort(), ['below_score_floor', 'excluded_company', 'review_due']);
});

test('the email consent sends no intro for a job held back more than their way of applying does, and the report does not promise one', () => {
  const sent = (over, { yes, applyMode = 'auto_no_new', connector = 'send' } = {}) => {
    const job = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/6', status: 'reviewed', company: 'Acme6', fit: 90, ...over });
    reset({ jobs: { [job.key]: job }, contacts: { [job.key]: [{ name: 'Pat', title: '', sourceUrl: 'https://news.ycombinator.com/user?id=pat', how: 'pat@acme6.test', cares: 'x', channel: 'email', email: 'pat@acme6.test', emailFromPost: true, intro: { channel: 'email', subject: 's', text: 't' } }] } });
    J('profile', 'set', JSON.stringify({ applyMode }));
    store.updateState((s) => { s.jobs[job.key].wantsFor = wantsVersion(JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), 'utf8'))); });
    J('email', 'connector', connector);
    J('consent', 'record', 'email');
    J('email', 'batch');
    if (yes) J('email', 'approve', ids()[0]);
    const promised = ((J('report').json.emails || {}).waiting || 0) > 0;
    const goes = Boolean(J('email', 'next', '--unattended').json.handout);
    assert.equal(promised, goes, JSON.stringify(over));
    return goes;
  };
  assert.deepEqual(['send', 'prepare', 'show'].map((action) => sent({ action })), [true, false, false]);
  assert.deepEqual([sent({ action: 'show', kept: true }), sent({ action: 'show' }, { yes: true })], [true, true], 'they picked the job, or said yes to the email');
  assert.equal(sent({ action: 'show' }, { connector: 'drafts' }), true, 'only a draft in their own Gmail');
  const by = (applyMode) => ['prepare', 'show'].map((action) => sent({ action }, { applyMode }));
  assert.deepEqual([by('attended'), by('open_only')], [[true, false], [true, true]], 'the usual answer for their way of applying holds no email');
});

test('a connector that only makes drafts: the unattended run makes drafts with no consent and sends nothing; no connector: a mailto link', () => {
  reset({ leads: [lead(1), lead(2)] });
  J('email', 'batch');
  J('email', 'connector', 'drafts');
  const h = J('email', 'next', '--unattended').json.handout;
  assert.equal(h.via, 'drafts');
  assert.equal(J('email', 'sent', h.id, '--drafted').json.status, 'drafted');
  assert.equal(store.loadState().emails.sent['hire1@acme1.test'] !== undefined, true, 'a drafted address counts for 90 days');
  J('email', 'connector', 'none');
  const second = J('email', 'next', '--unattended').json;
  assert.equal(second.handout, null, 'no connector: nothing is made without a yes');
  const [d2] = em.pending(store.loadState());
  J('email', 'approve', d2.id);
  const m = J('email', 'next').json.handout;
  assert.equal(m.via, 'none');
  assert.match(m.instruction, /mailto link/);
  assert.equal(J('email', 'sent', m.id, '--shown').json.status, 'shown');
});
