import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome, endFill, lastCheck, noReferrals, stepOf } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ap = await import(`${S}apply.mjs`);
const approval = await import(`${S}approval.mjs`);
const { graph } = await import(`${S}graph.mjs`);
const { SEND_IT } = await import(`${S}questions.mjs`);
const J = (...a) => runJobs(home, a);
const empty = { rules: [], lessons: [] };
const ep = (host, n) => ({ url: `https://${host}/acme/jobs/${n}`, system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed' });
const job = (n, host, over = {}) => mkJob({ key: `https://${host}/acme/jobs/${n}`, status: 'apply_ready', company: `Co${n}`, fit: 100 - n, verifiedAt: new Date().toISOString(), employerPosting: ep(host, n), sheet: { hash: `h${n}`, passed: true, eeoMissing: false, fields: [] }, v: 1, ...over });
const reset = (jobs) => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) { s.jobs[j.key] = j; s.approvals[j.key] = { sheetHash: j.sheet.hash }; } });
  J('profile', 'set', JSON.stringify({ eeoText: 'Decline every voluntary demographic question (test placeholder).' }));
};
// A job on a company board of a hiring system, at one of that system's hosts.
const board = (n, system, token, host) => { const url = `https://${host}/${token}/jobs/${n}`; return job(n, host, { key: url, employerPosting: { url, system, token, jobId: String(n), source: 'apply_link', confidence: 'exact' } }); };
const gh = (n, token, host = 'job-boards.greenhouse.io') => board(n, 'greenhouse', token, host);
const pauseMs = () => graph().captchaPauseMinutes * 60000;
const work = (key) => runJobs(home, ['work'], { offline: true }).json.items.filter((i) => i.key === key).map((i) => i.reason);

test('apply next --all hands out every passing job, one per own site with no board; the rest wait for their site and are not parked', () => {
  const a = job(1, 'jobs.one.test'); const b = job(2, 'jobs.two.test'); const c = job(3, 'jobs.one.test'); const d = job(4, 'jobs.three.test');
  reset([a, b, c, d]);
  J('batch', 'open');
  const r = J('apply', 'next', '--all');
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.handouts.map((h) => h.key), [a.key, b.key, d.key]);
  assert.deepEqual(r.json.queue, [{ key: c.key, reason: 'host_busy' }]);
  assert.equal(store.loadState().jobs[c.key].parked, null, 'a job that waits for its host is never parked');
  assert.equal(r.json.handout.key, a.key, 'the first is also in handout');
  // handed-out jobs are in flight: a second call hands out nothing new and the waiting one still waits
  const again = J('apply', 'next', '--all');
  assert.equal(again.json.handouts.length, 0);
  assert.deepEqual(again.json.queue, [{ key: c.key, reason: 'host_busy' }]);
  // the host frees when its job is filled: the waiting job goes out
  J('fillonly', a.key, 'on');
  store.updateState((s) => { s.jobs[a.key].fillReady = { at: new Date().toISOString() }; s.jobs[a.key].inFlight = null; });
  const third = J('apply', 'next', '--all');
  assert.deepEqual(third.json.handouts.map((h) => h.key), [c.key]);
  // without --all one job goes out, as before
  const single = job(9, 'jobs.nine.test'); const single2 = job(10, 'jobs.ten.test');
  reset([single, single2]);
  J('batch', 'open');
  assert.equal(J('apply', 'next').json.handouts.length, 1);
});

test('claims and may-submit work per job; a stop on one job leaves the others handed out; a closed round says no for every job still open', () => {
  const a = job(21, 'jobs.one.test'); const b = job(22, 'jobs.two.test'); const c = job(23, 'jobs.three.test');
  reset([a, b, c]);
  J('batch', 'open');
  const r = J('apply', 'next', '--all');
  assert.equal(r.json.handouts.length, 3);
  const st = store.loadState();
  for (const k of [a.key, b.key, c.key]) assert.ok(ap.inFlight(st.jobs[k]), 'each job has its own claim');
  const may = (k) => approval.maySubmit(store.loadState(), { eeoText: 'Decline every voluntary demographic question (test placeholder).' }, empty, k, st.jobs[k].sheet.hash, true, { filled: { step: st.jobs[k].inFlight.step } }).why;
  assert.deepEqual([a.key, b.key, c.key].map(may), ['no_read_back', 'no_read_back', 'no_read_back'], 'only the filled form is still to check');
  // a bot check on one job (attended) stops only that job
  const stop = J('stop', b.key, '--step', stepOf(b.key), '--kind', 'upload_blocked');
  assert.equal(stop.json.batchClosed, false);
  assert.deepEqual([a.key, b.key, c.key].map(may), ['no_read_back', 'stopped', 'no_read_back'], 'the others are still handed out');
  assert.equal(store.loadState().jobs[b.key].inFlight, null);
  // a Chrome disconnect closes the round: every open job answers no
  J('stop', c.key, '--step', stepOf(c.key), '--kind', 'chrome_disconnected', '--unattended');
  store.updateState((s) => { s.batch = null; });
  assert.deepEqual([a.key, c.key].map((k) => approval.maySubmit(store.loadState(), { eeoText: 'Decline every voluntary demographic question (test placeholder).' }, empty, k, st.jobs[k].sheet.hash, false).why), ['batch_closed', 'batch_closed']);
  assert.equal(lastCheck(home, a.key, st.jobs[a.key].sheet.hash).code, 4, 'through the CLI too');
});

test('an unattended round closes only when nothing is handed out and nothing is still running', () => {
  const a = job(31, 'jobs.one.test');
  reset([a]);
  J('profile', 'set', JSON.stringify({ applyMode: 'auto_no_new', places: ['Berlin'] }));
  store.updateState((s) => { s.batch = { mode: 'unattended', uploadPath: null, denied: [], openedAt: new Date().toISOString(), touchedAt: new Date().toISOString() }; s.jobs[a.key].inFlight = { at: new Date().toISOString(), host: 'jobs.one.test' }; });
  const r = J('apply', 'next', '--all', '--unattended');
  assert.equal(r.json.batchClosed, false, 'a job still running keeps the round open');
  assert.ok(store.loadState().batch);
});

test('apply next --all gives each company board its own slot: two Greenhouse boards go at once, two jobs on one board wait for each other', () => {
  const a = gh(41, 'acme'); const b = gh(42, 'globex'); const c = gh(43, 'acme', 'boards.greenhouse.io');
  // a first read that followed a link to the same board: stored as an own page with no token (J sheet build --url)
  const followed = 'https://boards.greenhouse.io/acme/jobs/44';
  const d = job(44, 'jobs.list.test', { employerPosting: { url: followed, system: 'employer_site', token: null, jobId: null, source: 'browser' } });
  reset([a, b, c, d]);
  J('batch', 'open');
  const r = J('apply', 'next', '--all');
  assert.deepEqual(r.json.handouts.map((h) => h.key), [a.key, b.key]);
  assert.deepEqual(r.json.queue, [{ key: c.key, reason: 'host_busy' }, { key: d.key, reason: 'host_busy' }], 'the same board on another Greenhouse host, or reached by a followed link, still waits');
  J('batch', 'close');
});

test('a bot check on a first read pauses the site it showed on: the job\'s first link, or the page a followed link opened', () => {
  // two jobs with no form page stored yet (a first read), and ready jobs on the sites involved
  const first = job(81, 'jobs.acme.test', { employerPosting: null, status: 'shortlisted' });
  const sameSite = job(82, 'jobs.acme.test');
  const listed = job(83, 'jobs.list.test', { employerPosting: null, status: 'shortlisted' });
  const followedSite = job(84, 'jobs.followed.test');
  const listSite = job(85, 'jobs.list.test');
  reset([first, sameSite, listed, followedSite, listSite]);
  J('batch', 'open');
  assert.equal(J('stop', first.key, '--kind', 'captcha').code, 0);
  assert.equal(J('stop', listed.key, '--kind', 'captcha', '--url', 'https://jobs.followed.test/apply/83').code, 0);
  const r = J('apply', 'next', '--all');
  assert.deepEqual(r.json.handouts.map((h) => h.key), [listSite.key], 'the first link of a job whose followed page had the check does not pause');
  assert.deepEqual(r.json.queue, [{ key: sameSite.key, reason: 'site_paused' }, { key: followedSite.key, reason: 'site_paused' }]);
  J('batch', 'close');
});

test('a late fill done is refused and keeps the bot-check handoff: the skill still offers no submit and never sends it, also after the pause', () => {
  const a = gh(71, 'acme');
  reset([a]);
  J('fillonly', a.key, 'on');
  J('batch', 'open');
  assert.equal(J('apply', 'next').json.handout.key, a.key);
  J('stop', a.key, '--step', stepOf(a.key), '--kind', 'captcha', '--filled');
  assert.equal(endFill(home, ['fill', 'done'], a.key).json.why, 'step_over');
  assert.equal(J('ask', 'approval', '--key', a.key).json.why, 'captcha');
  assert.equal(J('approve', a.key, '--submit-now').json.why, 'captcha');
  store.updateState((s) => { for (const x of s.stops) x.at = new Date(Date.now() - pauseMs() - 1000).toISOString(); });
  assert.deepEqual(J('apply', 'next', '--all').json.handouts, []);
  assert.equal(lastCheck(home, a.key, a.sheet.hash).code, 4);
  assert.match(J('report').stdout, new RegExp(`${a.company}: the form is filled`), 'it still waits for the person');
  assert.doesNotMatch(J('report').stdout, /Submit it now/);
  J('batch', 'close');
});

test('a bot check pauses its whole hiring site for the set minutes: other sites go on, forms already handed out finish, and the waiting jobs are not parked', () => {
  const g0 = gh(50, 'initech'); const g1 = gh(51, 'acme'); const g2 = gh(52, 'globex', 'boards.greenhouse.io');
  const l1 = board(53, 'lever', 'hooli', 'jobs.lever.co'); const o1 = job(54, 'jobs.own.test');
  reset([g0, g1, g2, l1, o1]);
  J('batch', 'open');
  assert.equal(J('apply', 'next').json.handout.key, g0.key);
  assert.equal(J('apply', 'next').json.handout.key, g1.key);
  const stop = J('stop', g1.key, '--step', stepOf(g1.key), '--kind', 'captcha');
  assert.equal(stop.json.batchClosed, false, 'a bot check does not end the round');
  assert.equal(lastCheck(home, g0.key, g0.sheet.hash).code, 0, 'a Greenhouse form handed out before the stop still finishes');
  const r = J('apply', 'next', '--all');
  assert.deepEqual(r.json.handouts.map((h) => h.key), [l1.key, o1.key], 'Lever and an own site go on');
  assert.deepEqual(r.json.queue, [{ key: g1.key, reason: 'parked' }, { key: g2.key, reason: 'site_paused' }], 'every Greenhouse board waits, on any of its hosts');
  assert.equal(store.loadState().jobs[g2.key].parked, null);
  store.updateState((s) => { for (const x of s.stops) x.at = new Date(Date.now() - pauseMs() - 1000).toISOString(); });
  assert.deepEqual(J('apply', 'next', '--all').json.handouts.map((h) => h.key), [g2.key], 'after the pause Greenhouse goes again');
  // a bot check on an own site pauses that site only, also for a job a Greenhouse board listed
  const g3 = gh(55, 'umbrella');
  store.updateState((s) => { s.jobs[g3.key] = g3; s.approvals[g3.key] = { sheetHash: g3.sheet.hash }; });
  J('stop', o1.key, '--step', stepOf(o1.key), '--kind', 'captcha');
  assert.equal(o1.ats, 'greenhouse');
  assert.deepEqual(J('apply', 'next', '--all').json.handouts.map((h) => h.key), [g3.key]);
  J('batch', 'close');
});

test('a bot check after the fill keeps the filled form for the person: it waits as filled, never opens again and is never sent by the skill; one before the fill still opens the page', () => {
  const a = gh(61, 'acme'); const b = gh(62, 'globex');
  reset([a, b]);
  J('batch', 'open');
  assert.equal(J('apply', 'next').json.handout.key, a.key);
  const stop = J('stop', a.key, '--step', stepOf(a.key), '--kind', 'captcha', '--filled').json;
  assert.deepEqual([stop.batchClosed, stop.parked], [false, undefined], 'the stop does not say the job is parked');
  const j = store.loadState().jobs[a.key];
  assert.equal(j.parked, null, 'not parked: the filled form keeps its work');
  assert.ok(j.fillReady);
  assert.equal(lastCheck(home, a.key, a.sheet.hash).code, 4, 'the skill never presses submit past a bot check');
  assert.deepEqual(J('apply', 'next', '--all').json.queue, [{ key: b.key, reason: 'site_paused' }], 'the stop pauses its site');
  assert.deepEqual(work(a.key), ['fill_ready'], 'it waits as a filled form, not as a page to open');
  const wl = runJobs(home, ['work'], { offline: true }).json;
  assert.doesNotMatch(wl.gates[wl.items.find((i) => i.key === a.key).gate], /Submit it now/, 'its item does not tell the agent to offer the skill\'s submit');
  assert.doesNotMatch(J('report').stdout, /Submit it now/, 'the skill\'s submit is not offered');
  assert.equal(J('ask', 'approval', '--key', a.key).json.why, 'captcha');
  assert.equal(J('approve', a.key, '--submit-now').json.why, 'captcha');
  assert.ok(!store.loadState().jobs[a.key].submitNow);
  assert.equal(J('submitted', a.key).code, 0);
  assert.equal(store.loadState().jobs[a.key].status, 'submitted', 'the person\'s word records it');
  J('batch', 'close');
  J('stop', b.key, '--kind', 'captcha');
  assert.deepEqual(store.loadState().jobs[b.key].parked.reasons, ['captcha']);
  assert.deepEqual(work(b.key), ['open_ready'], 'before the fill: the page opens for the person');
  // a filled tab that is gone later takes the same way
  const c = board(63, 'lever', 'hooli', 'jobs.lever.co');
  store.updateState((s) => { s.jobs[c.key] = c; });
  J('stop', c.key, '--kind', 'captcha', '--filled');
  J('stop', c.key, '--kind', 'captcha');
  assert.equal(store.loadState().jobs[c.key].fillReady, null);
  assert.deepEqual(work(c.key), ['open_ready']);
});

test('a code before the last check leaves the filled form with the person and frees the same board immediately', () => {
  const a = gh(91, 'acme'); const b = gh(92, 'acme');
  reset([a, b]);
  J('batch', 'open');
  const { handout } = J('apply', 'next', '--all').json;
  assert.equal(handout.key, a.key);
  const stop = J('stop', a.key, '--step', handout.step, '--kind', 'email_code', '--filled').json;
  assert.deepEqual([stop.fillReady, stop.batchClosed], ['email_code', false]);
  const list = runJobs(home, ['work'], { offline: true }).json;
  const item = list.items.find((i) => i.key === a.key);
  assert.ok(list.notify.includes(a.company));
  assert.deepEqual([item.reason, item.gate], ['fill_ready', 'fill_ready_email_code']);
  assert.equal(J('ask', 'approval', '--key', a.key).json.why, 'email_code');
  assert.equal(J('approve', a.key, '--submit-now').json.why, 'email_code');
  assert.equal(lastCheck(home, a.key, a.sheet.hash).code, 4);
  store.updateState((s) => { s.jobs[a.key].submitNow = { sheetHash: a.sheet.hash }; }); // a stale approval cannot reclaim the tab
  assert.deepEqual(J('apply', 'next', '--all').json.handouts.map((h) => h.key), [b.key]);
  assert.equal(J('submitted', a.key).code, 0);
  assert.equal(store.loadState().jobs[a.key].status, 'submitted');
  assert.equal(approval.approvedSent(store.loadState()).approved, 0);
  J('batch', 'close');
});

test('a code on the first test fill keeps that form for review without offering to send it', () => {
  reset([]);
  J('profile', 'set', JSON.stringify({ applyMode: 'auto_no_new', places: ['Berlin'] }));
  noReferrals();
  const a = job(93, 'jobs.acme.test', { action: 'send' }); const b = job(95, 'jobs.globex.test', { action: 'send' });
  store.updateState((s) => { s.jobs[a.key] = a; });
  J('consent', 'record', 'unattended');
  J('batch', 'open', '--unattended');
  const { handout } = J('apply', 'next', '--all', '--unattended').json;
  assert.equal(handout.dryRun, true);
  assert.equal(J('stop', a.key, '--step', handout.step, '--kind', 'email_code', '--filled').json.fillReady, 'email_code');
  store.updateState((s) => { s.jobs[b.key] = b; });
  assert.deepEqual(J('apply', 'next', '--all', '--unattended').json.queue, [{ key: b.key, reason: 'test_form_waits' }]);
  J('batch', 'close');
  const card = J('ask', 'dryrun').json;
  assert.equal(card.key, a.key);
  assert.equal(card.record[SEND_IT], undefined);
  assert.ok(!card.questions[0].options.some((o) => o.label === SEND_IT));
  assert.equal(J('stop', a.key, '--kind', 'email_code').json.parked, 'email_code');
  assert.equal(store.loadState().jobs[a.key].fillReady, null);
  assert.equal(J('ask', 'dryrun').json.asked, false);
});

test('a code on the first read parks the application without claiming a filled tab', () => {
  const a = gh(94, 'acme');
  reset([a]);
  assert.equal(J('stop', a.key, '--kind', 'email_code', '--filled').json.parked, 'email_code');
  assert.equal(store.loadState().jobs[a.key].fillReady, null);
  assert.deepEqual(work(a.key), [], 'no filled form waits for a submit');
});
