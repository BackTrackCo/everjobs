import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();

// No test opens a real browser: the open command is a script that does nothing.
{
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'noop-open-'));
  fs.writeFileSync(path.join(dir, 'open'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  process.env.JOB_SEARCH_OPEN_BIN = path.join(dir, 'open');
}
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const graph = (await import('../../skills/everjobs-start/scripts/lib/graph.mjs')).graph();
const NOW = Date.parse('2026-11-23T12:00:00Z');
const empty = { rules: [], lessons: [] };
const reset = (jobs = []) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
};

// ---- apply anywhere except a deny list ---------------------------------------------------------
test('apply next hands that job out on a host that is on no list, and never gates by host', async () => {
  const job = mkJob({ status: 'apply_ready', fit: 80, sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields: [] }, verifiedAt: new Date(NOW - 3600000).toISOString(), ats: 'employer_site', employerPosting: { url: 'https://acme.wd1.test/en/job/77', system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed', checkedAt: new Date(NOW).toISOString() } });
  const s = store.emptyState();
  s.jobs[job.key] = job;
  s.approvals[job.key] = { sheetHash: 'sh1' };
  const r = ap.applyNext({ state: s, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).' }, overlay: empty, mode: 'attended', now: NOW, batchOpen: true });
  assert.equal(r.handout.url, 'https://acme.wd1.test/en/job/77');
  // a deny-listed host is the only host gate
  job.employerPosting.url = 'https://www.linkedin.com/jobs/view/5';
  assert.equal(ap.applyNext({ state: s, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).' }, overlay: empty, mode: 'attended', now: NOW, batchOpen: true }).queue[0].reason, 'platform_url');
  // sending automatically names no hiring system, and needs no EEO text
  assert.deepEqual(ap.unattendedProblems({ places: ['Berlin'] }), [], 'no EEO text is needed for the unattended consent');
});

test('the deny list holds the sites named in the plan, and only the deny list gates the browser', () => {
  for (const h of ['linkedin.com', 'indeed.com', 'glassdoor.com', 'ziprecruiter.com', 'monster.com', 'simplyhired.com', 'careerbuilder.com', 'dice.com', 'wellfound.com', 'ycombinator.com', 'workatastartup.com', 'x.com', 'twitter.com']) assert.ok(graph.neverHosts.includes(h), h);
  const batch = JSON.stringify(graph);
  assert.ok(graph.hosts.every((h) => ['greenhouse', 'lever', 'ashby'].includes(h)), 'the three systems stay as code adapters');
  assert.ok(batch.includes('applyHostNames'));
});

// ---- where the person prefers to apply ---------------------------------------------------------
const li = 'https://www.linkedin.com/jobs/view/12345';
const liJob = (i, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i}`, status: 'apply_ready', fit: 88, company: `Co${i}`, siteLinks: [{ site: 'LinkedIn', url: li }], verifiedAt: new Date().toISOString(), sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [{ label: 'Email', value: 'a@b.test', tag: 'fact', required: true }] }, v: 1, ...over });

test('under the job-site choice apply next never hands the job out; the page is opened with the answers', () => {
  const j = liJob(41);
  reset([j]);
  const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', apply: { where: 'site', source: 'person' } };
  assert.equal(ap.applyPathOf(j, profile), 'site');
  const s = store.loadState();
  s.approvals[j.key] = { sheetHash: 'h' };
  assert.equal(ap.applyNext({ state: s, profile, overlay: empty, mode: 'attended', now: Date.now(), batchOpen: true }).queue[0].reason, 'site_path');
  runJobs(home, ['profile', 'set', JSON.stringify(profile)]);
  const item = work.workList({ now: Date.now() }).items.find((i) => i.key === j.key);
  assert.equal(item.reason, 'site_ready');
  const shown = runJobs(home, ['site', 'show', j.key]);
  assert.equal(shown.json.link, li);
  assert.deepEqual(shown.json.answers.map((a) => a.label), ['Email']);
  assert.equal(work.workList({ now: Date.now() }).items.find((i) => i.key === j.key).reason, 'site_applied', 'asked once after the link was shown');
});

test('"Did you apply?" is a question; applied is recorded only on the person\'s word, source person', () => {
  const j = liJob(46);
  reset([j]);
  runJobs(home, ['profile', 'set', JSON.stringify({ apply: { where: 'site', source: 'person' } })]);
  runJobs(home, ['site', 'show', j.key]);
  const q = runJobs(home, ['ask', 'applied', '--key', j.key]).json;
  assert.deepEqual(q.questions[0].options.map((o) => o.label), ['Yes', 'Not yet', 'Skip this job']);
  assert.equal(store.loadState().jobs[j.key].status, 'apply_ready', 'nothing is recorded by showing the link');
  runJobs(home, ['site', 'applied', j.key, 'not_yet']);
  assert.equal(work.workList({ now: Date.now() }).items.some((i) => i.key === j.key), false, 'not yet: not asked again until the job changes');
  store.updateState((s) => { s.jobs[j.key].fit = 91; });
  assert.equal(work.workList({ now: Date.now() }).items.find((i) => i.key === j.key).reason, 'site_applied', 'a changed job asks again');
  assert.equal(runJobs(home, ['site', 'applied', j.key, 'maybe']).code, 2);
  runJobs(home, ['site', 'applied', j.key, 'yes']);
  const after = store.loadState();
  assert.equal(after.jobs[j.key].status, 'submitted');
  assert.deepEqual([after.jobs[j.key].applied.source, after.applications.at(-1).source], ['person', 'person']);
});

test('"Ask me each job" puts the choice in the approval call, and a plain approve is refused until it is made', () => {
  const j = liJob(47);
  reset([j]);
  runJobs(home, ['profile', 'set', JSON.stringify({ apply: { where: 'ask', source: 'person' } })]);
  const q = runJobs(home, ['ask', 'approval', '--key', j.key]).json;
  assert.deepEqual(q.questions[0].options.map((o) => o.label), ['Employer\'s site (I apply)', 'Fill it, I submit', 'LinkedIn (you apply)', 'Skip this job']);
  assert.equal(runJobs(home, ['approve', j.key]).code, 4, 'no approval before the where is chosen');
  assert.equal(runJobs(home, ['approve', j.key, '--via', 'site']).json.via, 'site');
  assert.equal(ap.applyPathOf(store.loadState().jobs[j.key], { apply: { where: 'ask' } }), 'site');
  const k = liJob(48);
  store.updateState((s) => { s.jobs[k.key] = k; });
  runJobs(home, ['ask', 'approval', '--key', k.key]);
  assert.equal(runJobs(home, ['approve', k.key, '--via', 'employer']).code, 0);
  assert.equal(store.loadState().jobs[k.key].applyVia, 'employer');
  assert.ok(store.loadState().approvals[k.key]);
});
