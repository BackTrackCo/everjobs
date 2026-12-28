import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fixture, mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const { mergeJobs } = await import(`${S}dedupe.mjs`);
const work = await import(`${S}work.mjs`);
const router = await import(`${S}router.mjs`);
const routed = await import(`${S}routed.mjs`);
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

test('--url stores the page the form is on, and refuses http, the deny list and a different page while handed out; a search that finds the job again never moves it', () => {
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
  store.updateState((s) => { mergeJobs(s, [{ ...s.jobs[a.key], employerPosting: { ...ep, url: 'https://other.test/form' } }], new Date().toISOString()); });
  assert.equal(store.loadState().jobs[a.key].employerPosting.url, 'https://apply.acme.test/form/3');
});

// ---- the stop, the one lookup and the second try ----------------------------------------------------------------------
const handIn = (key, applyUrl, reason = 'found') => {
  const f = path.join(home, 'lookup.json');
  fs.writeFileSync(f, JSON.stringify({ need: 'careers_page', jobKey: key, status: 'fulfilled', applyUrl, reason }));
  return J('ingest', f);
};
const items = (reason) => work.buildWorkList(store.loadState(), empty, NOW, PROFILE).items.filter((i) => i.reason === reason);
const shortlisted = (n, over = {}) => ownLink(n, { status: 'shortlisted', questions: QUESTIONS, ...over });

test('a first login, account or no_apply stop does not park: the job waits for the lookup and is not planned meanwhile', () => {
  for (const [n, kind] of [[10, 'login'], [11, 'account'], [12, 'no_apply']]) {
    const a = shortlisted(n);
    reset([a]);
    assert.equal(J('stop', a.key, '--kind', kind).code, 0);
    const j = store.loadState().jobs[a.key];
    assert.equal(j.parked || null, null, kind);
    assert.equal(j.lookup.kind, kind);
    assert.equal(j.sheet || null, null);
    assert.deepEqual(items('employer_page').map((i) => i.key), [a.key], kind);
    assert.deepEqual(items('prepare_due'), [], 'no browser try while the lookup is due');
    assert.deepEqual(work.plannedJobs(store.loadState(), PROFILE, empty, NOW), []);
  }
});

test('a captcha stop still parks the job at once', () => {
  const a = shortlisted(13);
  reset([a]);
  J('stop', a.key, '--kind', 'captcha');
  const j = store.loadState().jobs[a.key];
  assert.deepEqual([j.parked.reasons, j.lookup], [['captcha'], undefined]);
});

test('a page from the lookup gives one more try at that page, and a second stop parks the job with no new lookup', () => {
  const a = shortlisted(14);
  reset([a]);
  J('stop', a.key, '--kind', 'login');
  assert.equal(handIn(a.key, 'https://careers.acme.test/jobs/14').code, 0);
  const j = store.loadState().jobs[a.key];
  assert.deepEqual([j.employerPosting.url, j.employerPosting.source, j.lookup.done], ['https://careers.acme.test/jobs/14', 'lookup', 'link']);
  assert.deepEqual(items('employer_page'), []);
  assert.equal(items('prepare_due')[0].url, 'https://careers.acme.test/jobs/14');
  J('stop', a.key, '--kind', 'account');
  const after = store.loadState().jobs[a.key];
  assert.deepEqual(after.parked.reasons, ['account']);
  assert.deepEqual(items('employer_page'), [], 'no loop');
  assert.notEqual(handIn(a.key, 'https://other.acme.test/14').code, 0, 'a second hand-in is refused');
});

// ---- the paid search of the same subagent: J route --page ----------------------------------------------------------
const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');
const EXA = fixture('router/exa-search.json');
function fake(answers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
  const sf = path.join(dir, 'script.json');
  const lf = path.join(dir, 'log.jsonl');
  fs.writeFileSync(sf, JSON.stringify({ continueAcross: true, answers }));
  const bin = path.join(dir, 'tenjin');
  fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${sf}" FAKE_LOG="${lf}" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  return { client: new router.RouterClient({ bin, timeouts: { ...router.TIMEOUTS, shutdown: 300 } }), calls: () => (fs.existsSync(lf) ? fs.readFileSync(lf, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.call && l.call.input) : []) };
}
const spec = { ...EXA.step1.json, __text: EXA.step1.text };
const found = (results) => [spec, { ...EXA.step2.envelope, result: JSON.stringify({ results }) }];
const hit = (url, title = 'Engineer') => ({ id: url, title, url, highlights: ['text'] });
const withPaid = (jobs, on = true) => { reset(jobs); store.updateState((s) => { s.money = { answer: 'pick', features: on ? ['sources'] : [] }; }); };
const paidCalls = () => (store.loadState().paidCalls || []).filter((c) => c.need === 'page_search').reduce((n, c) => n + c.n, 0);

test('a second J route --page for the same job spends nothing', async () => {
  const a = shortlisted(21, { lookup: { kind: 'login', at: new Date().toISOString() } });
  withPaid([a]);
  await routed.routePage({ key: a.key, client: fake(found([hit('https://careers.acme.test/jobs/21')])).client });
  const g = fake(found([hit('https://careers.acme.test/jobs/21')]));
  const r = await routed.routePage({ key: a.key, client: g.client });
  assert.deepEqual([r.spent, g.calls().length, paidCalls()], [false, 0, 1]);
});

test('J route --page with paid sources off spends nothing', async () => {
  const a = shortlisted(22);
  withPaid([a], false);
  const f = fake(found([hit('https://careers.acme.test/jobs/22')]));
  const r = await routed.routePage({ key: a.key, client: f.client });
  assert.deepEqual([r.spent, r.why, f.calls().length, paidCalls()], [false, 'paid sources are off', 0, 0]);
  assert.equal((store.loadState().jobs[a.key].routedTried || {}).web_search, undefined);
  assert.deepEqual(J('route', '--page', a.key).json.spent, false);
});
