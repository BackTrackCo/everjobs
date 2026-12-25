import test from 'node:test';
import assert from 'node:assert/strict';
import * as wantsLib from '../../skills/everjobs-start/scripts/lib/wants.mjs';
import { mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const lease = await import('../../skills/everjobs-start/scripts/lib/lease.mjs');
const watcher = await import('../../skills/everjobs-start/scripts/lib/watcher.mjs');
const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
const dedupe = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');

const NOW = Date.parse('2026-11-23T12:00:00Z');
// a person who named no limit (with no rule saved the default of 20 and 5 applies)
const empty = { rules: [{ id: 'r0', effect: 'period_max', value: 'none', words: 'no limit', date: '2026-11-23' }], lessons: [] };
const reviewedNoPosting = (i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: `Co${i}`, title: `Engineer ${i}`, applyLinks: [`https://www.linkedin.com/jobs/view/${i}`], v: 1 });
import fs from 'node:fs';
import path from 'node:path';
const reset = (jobs = []) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true }); // rules from an earlier test must not leak
  runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', 'none', '--words', 'no limit']);
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  noReferrals();
};
const tick = async (seen, at) => (await watcher.tick({ holder: 'w', now: at, seen })).lines;
const arm = async () => { await lease.claimLease({ holder: 'w', now: NOW }); };

test('37 left employer_page items give no wake, and show in the report as left alone', async () => {
  const jobs = Array.from({ length: 37 }, (_, i) => reviewedNoPosting(i));
  reset(jobs);
  await arm();
  assert.equal(work.workList({ now: NOW }).items.filter((i) => i.reason === 'employer_page').length, 37);
  assert.equal(runJobs(home, ['leave', ...jobs.map((j) => j.key), '--reason', 'low_score']).json.left, 37);
  const wl = work.workList({ now: NOW });
  assert.equal(wl.items.length, 0);
  assert.equal(wl.inventory.filter((i) => i.left === 'low_score').length, 37, 'left items are inventory');
  assert.equal(wl.empty, true);
  assert.deepEqual(await tick({ sig: null }, NOW + 1000), [], 'no wake');
  const text = report.renderReport(store.loadState(), empty, { now: NOW });
  assert.match(text, /## Left alone \(37\)/);
  assert.match(text, /Engineer 3, Co3: low_score/);
  assert.equal(runJobs(home, ['leave']).code, 2, 'a reason is needed');
  for (const bad of ['whatever', 'because', 'no-match']) assert.equal(runJobs(home, ['leave', jobs[0].key, '--reason', bad]).code, 2, `${bad} is not in the closed list`);
  for (const ok of ['low_score', 'no_match', 'no_careers_page', 'sign_in', 'other_system', 'not_a_job', 'duplicate']) assert.equal(runJobs(home, ['leave', jobs[0].key, '--reason', ok]).code, 0, ok);
  const rec = store.loadState().jobs[jobs[0].key].left;
  assert.deepEqual(Object.keys(rec).sort(), ['at', 'inputs', 'reason']);
  assert.match(rec.inputs, /^[0-9a-f]{16}$/);
});

test('a new item wakes once; the same due set again, even after a restart or a re-arm, gives no second wake', async () => {
  const jobs = [reviewedNoPosting(1)];
  reset(jobs);
  await arm();
  const first = await tick({ sig: null }, NOW + 1000);
  assert.equal(first.length, 1);
  assert.match(first[0], /1 employer_page/);
  // a new process (a re-arm) has no memory, but the fingerprint is kept in state
  for (let i = 0; i < 3; i++) assert.deepEqual(await tick({ sig: null }, NOW + 60000 * (i + 2)), []);
  assert.deepEqual(await tick({ sig: null }, NOW + 24 * 3600000 * 3), [], 'no repeat on a timer');
  assert.ok(store.loadState().watcher.fingerprint.includes('employer_page'));
  // a second item arrives: one wake, naming only the new one
  store.updateState((s) => { const j = reviewedNoPosting(2); s.jobs[j.key] = j; });
  const second = await tick({ sig: null }, NOW + 25 * 3600000 * 3);
  assert.equal(second.length, 1);
  assert.match(second[0], /1 employer_page/);
  assert.deepEqual(await tick({ sig: null }, NOW + 26 * 3600000 * 3), []);
  // an item's state version changes: it wakes again
  store.updateState((s) => { s.jobs[jobs[0].key].fit = 55; }); // any write to the item raises its version
  assert.equal((await tick({ sig: null }, NOW + 27 * 3600000 * 3)).length, 1);
  // the due set only shrinks: no wake
  store.updateState((s) => { delete s.jobs[jobs[0].key]; });
  assert.deepEqual(await tick({ sig: null }, NOW + 28 * 3600000 * 3), []);
});

test('a left item comes back only on its triggers: news about the job, the person\'s answer, or a rule that affects it', async () => {
  const j = reviewedNoPosting(7);
  const k = reviewedNoPosting(8);
  reset([j, k]);
  const due = () => work.workList({ now: NOW, commit: true }).items.map((i) => i.key);
  runJobs(home, ['leave', j.key, '--reason', 'low_score']);
  assert.deepEqual(due(), [k.key]);
  // time alone does nothing
  // the saved job is older by then, so it is checked for staleness first; the left one stays out
  assert.deepEqual(work.workList({ now: NOW + 90 * 86400000 }).items.map((i) => [i.reason, i.keys]), [['stale_due', [k.key]]]);
  // a rule that does not affect it does nothing; one that does brings it back
  runJobs(home, ['rules', 'add', '--effect', 'notify_off', '--value', 'true', '--words', 'quiet']);
  assert.deepEqual(due(), [k.key]);
  runJobs(home, ['rules', 'add', '--effect', 'exclude_company', '--value', 'Salesco', '--words', 'no Salesco']);
  assert.deepEqual(due().sort(), [j.key, k.key].sort(), 'a rule change comes back');
  assert.equal(store.loadState().jobs[j.key].left, null);
  // news about the job: a changed posting (new data) bumps its version
  runJobs(home, ['leave', j.key, '--reason', 'no_match']);
  assert.deepEqual(due(), [k.key]);
  store.updateState((s) => { dedupe.mergeJobs(s, [{ ...s.jobs[j.key], desc: 'a changed posting', title: s.jobs[j.key].title }], new Date(NOW).toISOString()); });
  assert.ok(due().includes(j.key), 'new data comes back');
  // the person's answer
  runJobs(home, ['leave', j.key, '--reason', 'no_careers_page']);
  assert.deepEqual(due(), [k.key]);
  runJobs(home, ['fact', 'set', 'phone', '+49 151 0000000']);
  assert.ok(!due().includes(j.key), 'a saved form fact revives no left job (B1)');
  runJobs(home, ['leave', j.key, '--reason', 'sign_in']);
  runJobs(home, ['fact', 'set', 'account', 'linkedin.com']);
  assert.ok(due().includes(j.key), 'the person says they have an account there: it comes back');
  // the person says "try again"
  runJobs(home, ['leave', j.key, '--reason', 'sign_in']);
  assert.ok(!due().includes(j.key));
  assert.equal(runJobs(home, ['retry', j.key]).json.retried, 1);
  assert.ok(due().includes(j.key), 'try again');
  // a re-verify that changes the content hash comes back; one that only touches the clock does not
  store.updateState((st) => { dedupe.mergeJobs(st, [{ ...st.jobs[k.key] }], new Date(NOW).toISOString()); }); // settle the content hash
  runJobs(home, ['leave', k.key, '--reason', 'low_score']);
  store.updateState((st) => { dedupe.mergeJobs(st, [{ ...st.jobs[k.key] }], new Date(NOW + 86400000).toISOString()); });
  assert.ok(!due().includes(k.key), 'verified again with no change: still left');
});

test('items that wait for the person never wake the model; they keep their one notification', async () => {
  const sheet = (over) => mkJob({ status: 'apply_ready', company: 'Initech', fit: 90, verifiedAt: new Date(NOW).toISOString(), sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1, ...over });
  const waiting = sheet({});
  const filled = sheet({ key: 'https://boards.greenhouse.io/acme/jobs/50', fillReady: { at: new Date(NOW).toISOString() } });
  reset([waiting, filled]);
  await arm();
  const wl = work.workList({ now: NOW });
  assert.deepEqual(wl.items.map((i) => [i.reason, i.waitsForPerson]).sort(), [['apply_ready', true], ['fill_ready', true]]);
  // the first sight wakes once, for the notification only
  const first = await tick({ sig: null }, NOW + 1000);
  assert.equal(first.length, 1);
  assert.match(first[0], /^Job Search round: run J work --commit --unattended /);
  assert.match(first[0], /Due: waiting on you; notify: .*\.$/, 'the counts and the notify text still follow');
  assert.doesNotMatch(first[0], /apply_ready|fill_ready/);
  work.workList({ now: NOW, commit: true });
  for (let i = 2; i < 6; i++) assert.deepEqual(await tick({ sig: null }, NOW + i * 3600000), [], 'never again');
  // once the person says yes, the same sheet becomes work the model can act on
  store.updateState((s) => { s.approvals[waiting.key] = { sheetHash: 'h' }; });
  const actionable = work.workList({ now: NOW }).items.find((i) => i.key === waiting.key);
  assert.equal(actionable.waitsForPerson, false);
  const woke = await tick({ sig: null }, NOW + 7 * 3600000);
  assert.match(woke[0], /1 apply_ready/);
  // the wake line is one line that carries the round's last step, then the counts
  assert.equal(woke.length, 1);
  assert.doesNotMatch(woke[0], /\n/);
  assert.doesNotMatch(woke[0], /Run: jobs\.mjs work/);
  // in an auto mode a ready sheet is work the model can act on
  reset([sheet({})]);
  runJobs(home, ['profile', 'set', JSON.stringify({ applyMode: 'auto_no_new', places: ['Berlin'], unattended: { minScore: 0 } })]);
  store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.wantsFor !== undefined) j.wantsFor = wantsLib.wantsVersion(JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), 'utf8'))); }); // the verdict judged this profile
  assert.equal(work.workList({ now: NOW }).items[0].waitsForPerson, true, 'an auto mode with no consent on file waits for the person');
  assert.equal(runJobs(home, ['consent', 'record', 'unattended']).code, 0);
  assert.equal(work.workList({ now: NOW }).items[0].waitsForPerson, false);
});

test('a job is not left across search or post items: leave refuses an unknown key', () => {
  reset();
  assert.equal(runJobs(home, ['leave', 'search', '--reason', 'x']).code, 2);
});

test('a new day alone wakes for the check of saved jobs only at the hour of the search, or at once when one has a yes', async () => {
  const job = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/1', status: 'reviewed', fit: 90, firstSeen: '2026-09-01T00:00:00Z' });
  const at = (h, m) => new Date(2026, 11, 5, h, m).getTime();
  const woken = async (now) => { await lease.claimLease({ holder: 'w', now }); return (await tick({ sig: null }, now)).some((l) => l.includes('stale_due')); };
  for (const yes of [false, true]) {
    reset([job]);
    if (yes) store.updateState((s) => { s.approvals[job.key] = { at: new Date(at(0, 0)).toISOString() }; });
    assert.equal(await woken(at(0, 1)), yes);
    assert.equal(await woken(at(7, 1)), !yes, 'and only once');
  }
});
