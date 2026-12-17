import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const prep = await import(`${S}prepare.mjs`);
const ap = await import(`${S}apply.mjs`);

const NOW = Date.parse('2026-12-10T12:00:00Z');
const empty = { rules: [], lessons: [] };
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const J = (...a) => runJobs(home, a);
const PROFILE = { places: ['New York'], facts: { first_name: 'Ada', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', resumeText: 'Ada builds compilers.', updates: false };
const reset = (jobs = []) => {
  fs.rmSync(path.join(dir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify(PROFILE));
};
// A job whose only link is its own page, with nothing confirmed about it.
const ownLink = (n, over = {}) => mkJob({ key: `https://jobs.acme.test/careers/${n}`, ats: null, status: 'reviewed', fit: 90 - n, employerPosting: null, openConfirmed: false, company: `Co${n}`, title: `Engineer ${n}`, ...over });
const QUESTIONS = [{ label: 'First name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }];
const questionsFile = () => { const f = path.join(home, 'q.json'); fs.writeFileSync(f, JSON.stringify(QUESTIONS)); return f; };

test('a job at its own link is planned, and its prepare_due item carries the link', async () => {
  const a = ownLink(1);
  reset([a]);
  assert.deepEqual(work.plannedJobs(store.loadState(), PROFILE, empty, NOW).map((j) => j.key), [a.key]);
  await prep.prepareInCode({ fetch: null, profile: PROFILE });
  const item = work.buildWorkList(store.loadState(), empty, NOW, PROFILE).items.find((i) => i.reason === 'prepare_due');
  assert.equal(item.key, a.key);
  assert.equal(item.url, a.key);
});

test('a job whose only link is on the deny list is not planned and its item has no link', () => {
  const a = ownLink(2, { key: 'https://www.linkedin.com/jobs/view/2' });
  reset([a]);
  assert.deepEqual(work.plannedJobs(store.loadState(), PROFILE, empty, NOW), []);
});

test('--url stores the page the form is on, and refuses http, the deny list and a different page while handed out', () => {
  const a = ownLink(3);
  reset([a]);
  const q = questionsFile();
  assert.notEqual(J('sheet', 'build', a.key, '--questions', q, '--url', 'http://jobs.acme.test/apply/3').code, 0);
  assert.notEqual(J('sheet', 'build', a.key, '--questions', q, '--url', 'https://www.linkedin.com/jobs/view/3').code, 0);
  assert.equal(store.loadState().jobs[a.key].employerPosting, null);
  assert.equal(J('sheet', 'build', a.key, '--questions', q, '--url', 'https://apply.acme.test/form/3').code, 0);
  const ep = store.loadState().jobs[a.key].employerPosting;
  assert.deepEqual([ep.url, ep.source], ['https://apply.acme.test/form/3', 'browser']);
  store.updateState((s) => { s.jobs[a.key].inFlight = { at: new Date().toISOString(), host: 'x' }; });
  assert.notEqual(J('sheet', 'build', a.key, '--questions', q, '--url', 'https://other.test/form').code, 0);
  assert.equal(store.loadState().jobs[a.key].employerPosting.url, 'https://apply.acme.test/form/3');
});

test('--url never replaces a board posting', () => {
  const a = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/9', status: 'reviewed', fit: 80 });
  reset([a]);
  assert.equal(J('sheet', 'build', a.key, '--questions', questionsFile(), '--url', 'https://apply.acme.test/form/9').code, 0);
  assert.equal(store.loadState().jobs[a.key].employerPosting.url, 'https://boards.greenhouse.io/acme/jobs/9');
});

test('apply next hands out a page with no open or verified field on the job', () => {
  const j = mkJob({ status: 'apply_ready', fit: 90, ats: null, openConfirmed: undefined, verifiedAt: undefined, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, employerPosting: { url: 'https://apply.acme.test/form/1', system: 'employer_site', token: null, jobId: null, source: 'browser' } });
  const s = store.emptyState();
  s.jobs[j.key] = j;
  s.approvals[j.key] = { sheetHash: 'h' };
  const r = ap.applyNext({ state: s, profile: { eeoText: PROFILE.eeoText }, overlay: empty, mode: 'attended', now: NOW, batchOpen: true });
  assert.equal(r.handout.url, 'https://apply.acme.test/form/1');
});
