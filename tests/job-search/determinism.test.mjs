import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, said } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const wake = await import('../../skills/everjobs-start/scripts/lib/wake.mjs');
const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
const q = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');

const NOW = Date.parse('2026-11-24T12:00:00Z');
const empty = { rules: [], lessons: [] };
const rule = (effect, value) => ({ rules: [{ id: effect, effect, value, words: 'w', date: '2026-11-24' }], lessons: [] });
const reset = (jobs = []) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
};
const noPosting = (i, fit) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: `Co${i}`, fit, employerWebsite: `co${i}.test`, v: 1 });

test('reverify_due is not an item and sets no alarm: a sweep re-verifies', () => {
  const j = mkJob({ status: 'reviewed', verifiedAt: new Date(NOW - 3 * 86400000).toISOString() });
  reset([j]);
  const wl = work.workList({ now: NOW });
  assert.equal(wl.items.some((i) => i.reason === 'reverify_due'), false);
  assert.equal(wake.earliestDue(store.loadState(), {}, empty, NOW), null);
});

test('a release line goes to the report and the notify set, never an alarm of its own', () => {
  reset();
  store.updateState((s) => { s.updateLines = ['Updated Job Search to v0.1.1: a fix.']; });
  const n = work.newWaiting(store.loadState(), empty, NOW);
  assert.match(said(n.tell), /1 update line for the report/);
  assert.match(report.renderReport(store.loadState(), empty, { now: NOW }), /Updated Job Search to v0\.1\.1/);
});

test('employer_page only for the jobs this period can use: best fit within the positions rule, above the score floor', () => {
  const jobs = [noPosting(1, 90), noPosting(2, 80), noPosting(3, 70), noPosting(4, 20)];
  reset(jobs);
  const items = (o, profile = {}) => work.buildWorkList(store.loadState(), o, NOW, profile).items.filter((i) => i.reason === 'employer_page').map((i) => i.company).sort();
  assert.deepEqual(items(empty), ['Co1', 'Co2', 'Co3', 'Co4'], 'no limit and no floor: all');
  assert.deepEqual(items(rule('period_max', 2)), ['Co1', 'Co2'], 'within the positions rule, best fit first');
  assert.deepEqual(items(empty, { unattended: { minScore: 75 } }), ['Co1', 'Co2'], 'above the floor');
  assert.deepEqual(items(rule('period_max', 1), { unattended: { minScore: 75 } }), ['Co1']);
  assert.deepEqual(items(rule('period_max', 'none')), ['Co1', 'Co2', 'Co3', 'Co4']);
});

test('a job submitted long ago raises no follow-up work and no question, and the follow-up commands are gone', async () => {
  const j = mkJob({ status: 'submitted', statusAt: new Date(NOW - 20 * 86400000).toISOString(), company: 'Initech', v: 1 });
  reset([j]);
  assert.equal(work.workList({ now: NOW }).items.some((i) => i.key === j.key), false, 'nothing is due for it');
  assert.equal(wake.earliestDue(store.loadState(), {}, empty, NOW), null, 'no alarm for it');
  assert.equal(runJobs(home, ['ask', 'follow_up', '--json', JSON.stringify({ company: 'Initech', title: 'Engineer' })]).code, 2);
  assert.equal(runJobs(home, ['outcome', j.key, '--status', 'interview']).code, 2);
  assert.equal(q.followUpQuestion, undefined);
});

test('a round that an alarm started is logged with its reason counts, and the report shows the day\'s wakes', () => {
  reset([noPosting(1, 90), noPosting(2, 80)]);
  store.updateState((s) => { s.wake = { next: '2026-01-01T09:04', why: 'w', taskId: 't' }; });
  assert.equal(runJobs(home, ['work', '--commit', '--unattended']).code, 0);
  assert.deepEqual(store.loadState().wakes.map((w) => w.counts), [{ employer_page: 2 }]);
  assert.equal(runJobs(home, ['work', '--commit', '--unattended']).code, 0);
  assert.equal(store.loadState().wakes.length, 1, 'no new alarm, no log entry');
  assert.doesNotMatch(report.renderReport(store.loadState(), empty, { now: Date.now() + 3 * 86400000 }), /Model wakes in the last day/);
});

test('no script starts claude but the update check and the usage command, and no model step is a headless process', () => {
  const dir = path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start');
  const files = [path.join(dir, 'scripts', 'jobs.mjs'), ...fs.readdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => path.join(dir, 'scripts', 'lib', f))];
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8');
    // The update check runs `claude plugin` commands, and handover.test.mjs checks its arguments.
    // `J usage` runs the `/usage` command, which prints what the plan has used and runs no model step.
    if (path.basename(f) === 'usage.mjs') assert.deepEqual([...t.matchAll(/spawn\('claude', \[([^\]]*)\]/g)].map((m) => m[1]), ["'-p', '/usage'"]);
    else if (path.basename(f) !== 'updates.mjs') assert.doesNotMatch(t, /spawn(Sync)?\([^)]*['"`]claude['"`]/, path.basename(f));
    assert.doesNotMatch(t, /exec(Sync|File)?\([^)]*claude/, path.basename(f));
    assert.doesNotMatch(t, /claude\s+-p\b|--print|headless/i, path.basename(f));
  }
});

test('the report shows the object form of period_max in words, and wakes apart from the items handled', () => {
  const rule = (value) => ({ rules: [{ id: 'r1', effect: 'period_max', value, words: 'my numbers', date: '2026-11-24' }], lessons: [] });
  const text = (v) => report.renderReport(store.loadState(), rule(v), { now: NOW });
  reset();
  assert.match(text({ catchUp: 100, perRound: 10, at: 'x' }), /\(period_max: 100 now, then 10 each search\) id r1/);
  assert.match(text({ catchUp: null, perRound: 10 }), /\(period_max: 10 each search\) id r1/);
  assert.match(text({ catchUp: 50, perRound: 'none' }), /\(period_max: 50 now, then no limit for each search\) id r1/);
  assert.match(text(5), /\(period_max 5\) id r1/, 'the older number form is unchanged');
  assert.doesNotMatch(text({ catchUp: 100, perDay: 10 }), /\[object Object\]/);
  store.updateState((s) => { s.wakes = [{ at: new Date(NOW - 1000).toISOString(), counts: { search_due: 1, post_review: 1, new_job: 13, employer_page: 3 }, notify: false }, { at: new Date(NOW - 2000).toISOString(), counts: {}, notify: true }, { at: new Date(NOW - 3000).toISOString(), counts: {}, notify: false }]; });
  assert.match(report.renderReport(store.loadState(), empty, { now: NOW }), /Model wakes in the last day: 3 \(items handled: 1 search, 1 post review, 13 new jobs, 3 employer pages\)\./);
});
