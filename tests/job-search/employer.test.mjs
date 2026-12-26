import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, fixture, mkJob, runJobs, tmpHome, endFill, handOut } from './helpers/env.mjs';

const home = tmpHome();
const emp = await import('../../skills/everjobs-start/scripts/lib/employer.mjs');
const ing = await import('../../skills/everjobs-start/scripts/lib/ingest.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const dedupe = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const net = await import('../../skills/everjobs-start/scripts/lib/net.mjs');
const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const fo = await import('../../skills/everjobs-start/scripts/lib/fillonly.mjs');
const sends = await import('../../skills/everjobs-start/scripts/lib/sends.mjs');
const plat = await import('../../skills/everjobs-start/scripts/lib/platforms.mjs');

const NOW = Date.parse('2026-11-23T10:00:00Z');
const empty = { rules: [], lessons: [] };
const GH = 'https://boards-api.greenhouse.io/v1/boards';
const LV = 'https://api.lever.co/v0/postings';
const AB = 'https://api.ashbyhq.com/posting-api/job-board';
const ghBoard = (name, jobs) => ({ jobs: jobs.map((j) => ({ id: j.id, title: j.title, company_name: name, location: { name: j.loc || 'Berlin, Germany' }, first_published: j.at || '2026-11-15T00:00:00Z', content: '' })) });
const posting = (over = {}) => ({ title: 'Software Engineer', employer: 'Acme, Inc.', city: 'Berlin', region: '', country: 'DE', remote: false, postedAt: '2026-11-16T00:00:00Z', employmentType: 'Full-time', salary: null, applyLinks: [{ url: 'https://www.linkedin.com/jobs/view/1', publisher: 'LinkedIn' }], description: 'x', sourceUrl: 'https://www.linkedin.com/jobs/view/1', employerWebsite: 'https://www.acme.com', ...over });
const doc = (postings) => ({ need: 'job_postings', query: { role: 'software engineer', place: 'Berlin', remote: false, since: null }, status: 'fulfilled', fullResultPath: '/x', postings });
const run = (obj, f) => ing.ingest({ obj, state: store.loadState(), profile: { places: ['Berlin'], includeOld: true }, overlay: empty, fetch: f, now: NOW });
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });
const only = () => Object.values(store.loadState().jobs)[0];

test('step 1: an apply link on Greenhouse, Lever or Ashby is exact; a platform link is ignored', () => {
  const c = emp.classifyLinks([{ url: 'https://www.linkedin.com/jobs/view/1', publisher: 'LinkedIn' }, { url: 'https://jobs.lever.co/acme/abc-1/apply', publisher: 'Lever' }]);
  assert.equal(c.target.ats, 'lever');
  assert.equal(c.target.url, 'https://jobs.lever.co/acme/abc-1');
  assert.equal(c.platform.length, 1);
  assert.equal(emp.classifyLinks([{ url: 'https://www.linkedin.com/jobs/view/1', publisher: '' }]).target, null);
});

test('the guess: normalize, drop one trailing suffix, exactly three candidates', () => {
  assert.deepEqual(emp.employerWords('Acme, Inc.'), ['acme']);
  assert.deepEqual(emp.employerWords('Müller Handels GmbH'), ['müller', 'handels']);
  assert.deepEqual(emp.employerWords('Acme Co Ltd'), ['acme', 'co'], 'only one suffix is dropped');
  assert.deepEqual(emp.employerWords('Inc'), ['inc'], 'a name that is only a suffix stays');
  assert.deepEqual(emp.candidates('Big Data Corp.', 'https://www.bigdata.io/careers'), ['bigdata', 'big-data']);
  assert.deepEqual(emp.candidates('Big Data Corp.', 'https://bigdatalabs.io'), ['bigdata', 'big-data', 'bigdatalabs']);
  assert.deepEqual(emp.candidates('Acme', null), ['acme']);
  assert.equal(emp.websiteLabel('https://www.acme.co.uk/jobs'), 'acme');
  assert.equal(emp.websiteLabel('acme.com'), 'acme');
  assert.equal(emp.websiteLabel('not a url'), null);
});

test('platform and YC URLs are never handed out, and no code fetch reaches them', async () => {
  const j = (url, over = {}) => mkJob({ status: 'apply_ready', fit: 90, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, ...over, employerPosting: { url, system: 'greenhouse', token: 'x', jobId: '1', source: 'apply_link', confidence: 'exact', checkedAt: '' } });
  const run1 = (job) => { const s = store.emptyState(); s.jobs[job.key] = job; s.approvals[job.key] = { sheetHash: 'h' }; return ap.applyNext({ state: s, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).' }, overlay: empty, mode: 'attended', now: NOW, batchOpen: true }); };
  for (const url of ['https://www.linkedin.com/jobs/view/1', 'https://de.indeed.com/viewjob?jk=1', 'https://www.glassdoor.com/job-listing/1', 'https://www.ziprecruiter.com/c/x', 'https://www.workatastartup.com/jobs/1', 'https://news.ycombinator.com/item?id=1', 'https://www.ycombinator.com/companies/x']) {
    assert.equal(run1(j(url)).queue[0].reason, 'platform_url', url);
    assert.equal(plat.isNeverAutomated(url), true, url);
  }
  assert.equal(run1(mkJob({ status: 'apply_ready', employerPosting: null, sheet: { hash: 'h', passed: true, fields: [] } })).queue[0].reason, 'no_apply_link');
  assert.ok(run1(j('https://boards.greenhouse.io/acme/jobs/1')).handout);
  assert.equal(plat.isNeverAutomated('https://boards.greenhouse.io/acme'), false);
  // the code's own fetches refuse these hosts too
  for (const url of ['https://www.workatastartup.com/jobs/1', 'https://news.ycombinator.com/item?id=1', 'https://www.ycombinator.com/jobs', 'https://www.glassdoor.com/x', 'https://www.ziprecruiter.com/x', 'https://de.indeed.com/x', 'https://www.linkedin.com/x']) {
    await assert.rejects(net.guardedFetch(url, {}, async () => ({})), /host not allowed|never-automated host refused/, url);
  }
});

test('fill-only never submits, reaches fill_ready, and "I submitted it" makes the job applied', () => {
  const j = mkJob({ status: 'apply_ready', fit: 90, company: 'Globex', sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] } });
  const s = store.emptyState();
  s.jobs[j.key] = j;
  const next = (o = {}) => ap.applyNext({ state: s, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).' }, overlay: empty, mode: 'attended', now: NOW, batchOpen: true, ...o });
  assert.equal(next().queue[0].reason, 'no_recorded_yes');
  assert.equal(fo.isFillOnly(j, empty), false);
  j.fillOnly = true;
  let h = next().handout;
  assert.equal(h.submit, false);
  assert.equal(h.fillOnly, true);
  assert.equal(h.url, j.employerPosting.url);
  j.fillOnly = false;
  assert.equal(next({ overlay: { rules: [{ effect: 'fill_only', value: true }], lessons: [] } }).handout.submit, false, 'a rule for every job');
  assert.equal(next({ overlay: { rules: [{ effect: 'fill_only', value: 'globex' }], lessons: [] } }).handout.submit, false, 'a rule for a named company');
  assert.equal(next({ overlay: { rules: [{ effect: 'fill_only', value: 'initech' }], lessons: [] } }).handout, null);
  handOut(s, j.key);
  sends.markFillReady(s, j.key, NOW);
  assert.equal(next({ overlay: { rules: [{ effect: 'fill_only', value: true }], lessons: [] } }).handout, null, 'a filled job is not handed out again');
  const wl = work.buildWorkList(s, empty, NOW);
  assert.ok(wl.items.some((i) => i.reason === 'fill_ready' && i.key === j.key));
  assert.equal(wl.items.some((i) => i.reason === 'apply_ready'), false);
  const n = work.notifyLine(s, empty, NOW);
  assert.match(n.line, /1 filled, waiting for your submit/);
  s.notified = n.next;
  assert.equal(work.notifyLine(s, empty, NOW).line, null, 'one notification');
  sends.markSubmitted(s, j.key, store.applyOp, NOW);
  assert.equal(s.jobs[j.key].status, 'submitted');
  assert.equal(s.jobs[j.key].fillReady, null);
  assert.equal(s.applications.length, 1);
  // Said again (an old board tab, or chat after the board), it is the same answer: no second entry.
  assert.equal(sends.markSubmitted(s, j.key, store.applyOp), 'already');
  assert.equal(s.jobs[j.key].status, 'submitted');
  assert.equal(s.applications.length, 1);
  const never = mkJob({ status: 'prepared', key: 'https://boards.greenhouse.io/acme/jobs/32' });
  s.jobs[never.key] = never;
  sends.markSubmitted(s, never.key, store.applyOp);
  assert.deepEqual([s.jobs[never.key].status, s.applications.length], ['submitted', 2], 'they applied to it themselves: it never goes out again');
});

test('fill-only through the CLI: the rule, the handout and fill done', () => {
  const j = mkJob({ status: 'apply_ready', key: 'https://boards.greenhouse.io/acme/jobs/31', sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [{ label: 'Email', value: 'a@b.test', tag: 'fact' }] } });
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.jobs[j.key] = j; });
  assert.equal(runJobs(home, ['fillonly', j.key, 'on']).json.fillOnly, true);
  runJobs(home, ['batch', 'open']);
  assert.equal(runJobs(home, ['apply', 'next']).json.handout.fillOnly, true);
  { const r = endFill(home, ['fill', 'done'], j.key); assert.equal(r.code, 0, r.stdout); }
  runJobs(home, ['batch', 'close']);
  assert.ok(store.loadState().jobs[j.key].fillReady);
  assert.equal(runJobs(home, ['submitted', j.key]).code, 0);
  assert.equal(store.loadState().jobs[j.key].status, 'submitted');
  assert.equal(runJobs(home, ['rules', 'add', '--effect', 'fill_only', '--value', 'true', '--words', 'never submit for me']).json.value, true);
});

