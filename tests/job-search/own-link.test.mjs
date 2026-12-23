import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fixture, mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const prep = await import(`${S}prepare.mjs`);
const ap = await import(`${S}apply.mjs`);
const { contentHash, mergeJobs } = await import(`${S}dedupe.mjs`);
const { wantsVersion } = await import(`${S}wants.mjs`);
const router = await import(`${S}router.mjs`);
const routed = await import(`${S}routed.mjs`);
const qs = await import(`${S}questions.mjs`);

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
  const a = ownLink(1, { wantsFor: wantsVersion(PROFILE) });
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

test('a board alias keeps the sheet identity, but a followed form on another site gets its own', () => {
  const a = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/1', status: 'reviewed', fit: 80, placeFit: 'yes' });
  a.hash = contentHash(a);
  reset([a]);
  const q = questionsFile();
  const build = (url) => {
    assert.equal(J('sheet', 'build', a.key, '--questions', q, '--url', url).code, 0);
    return store.loadState().jobs[a.key];
  };
  const original = build(a.key);
  const alias = build('https://job-boards.greenhouse.io/acme/jobs/1');
  assert.equal(alias.sheet.hash, original.sheet.hash);
  const form = 'https://apply.acme.test/form/1?gh_jid=1';
  const followed = build(form);
  assert.equal(followed.employerPosting.url, form);
  assert.notEqual(followed.sheet.hash, original.sheet.hash);
  assert.equal(ap.unattendedRuleFailure(followed, { unattended: { hosts: ['greenhouse'] } }, empty), 'host_not_in_rules');
  assert.equal(ap.unattendedRuleFailure(followed, PROFILE, empty), null);
  const state = store.loadState();
  state.approvals[a.key] = { sheetHash: followed.sheet.hash };
  mergeJobs(state, [a], new Date(NOW).toISOString());
  assert.equal(state.jobs[a.key].employerPosting.url, form, 'a board refresh cannot redirect an approved form');
  assert.equal(state.jobs[a.key].sheet.hash, state.approvals[a.key].sheetHash);
});

test('apply next hands out a page with no open or verified field on the job', () => {
  const j = mkJob({ status: 'apply_ready', fit: 90, ats: null, openConfirmed: undefined, verifiedAt: undefined, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, employerPosting: { url: 'https://apply.acme.test/form/1', system: 'employer_site', token: null, jobId: null, source: 'browser' } });
  const s = store.emptyState();
  s.jobs[j.key] = j;
  s.approvals[j.key] = { sheetHash: 'h' };
  const r = ap.applyNext({ state: s, profile: { eeoText: PROFILE.eeoText }, overlay: empty, mode: 'attended', now: NOW, batchOpen: true });
  assert.equal(r.handout.url, 'https://apply.acme.test/form/1');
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

test('a Greenhouse lookup goes to the browser and respects the destination the person chose', () => {
  const a = mkJob({ status: 'shortlisted', fit: 90, placeFit: 'yes' });
  reset([a]);
  assert.equal(J('stop', a.key, '--kind', 'no_apply').code, 0);
  const url = 'https://jobs.some-aggregator.test/acme-7';
  assert.equal(handIn(a.key, url).code, 0);
  const j = store.loadState().jobs[a.key];
  assert.equal(j.ats, 'greenhouse');
  assert.equal(ap.unattendedRuleFailure(j, { unattended: { hosts: ['greenhouse'] } }, empty), 'host_not_in_rules');
  assert.equal(ap.unattendedRuleFailure(j, PROFILE, empty), null);
  assert.equal(items('prepare_due').find((i) => i.key === a.key)?.url, url);
});

test('no page from the lookup parks the job for the person, and a deny-listed answer is refused', () => {
  const a = shortlisted(15);
  reset([a]);
  J('stop', a.key, '--kind', 'no_apply');
  assert.notEqual(handIn(a.key, 'https://www.linkedin.com/jobs/view/15').code, 0);
  assert.equal(store.loadState().jobs[a.key].parked || null, null);
  assert.equal(handIn(a.key, null, 'none found').code, 0);
  const j = store.loadState().jobs[a.key];
  assert.deepEqual([j.parked.reasons, j.lookup.done], [['no_apply'], 'none']);
  assert.deepEqual(items('employer_page'), []);
});

test('a job with only deny-listed links goes to the lookup with no browser try, and a page found plans it', () => {
  const a = ownLink(16, { key: 'https://www.linkedin.com/jobs/view/16', applyLinks: ['https://www.indeed.com/viewjob?jk=16'] });
  reset([a]);
  assert.deepEqual(items('employer_page').map((i) => i.key), [a.key]);
  assert.deepEqual(items('prepare_due'), []);
  assert.equal(handIn(a.key, 'https://jobs.acme.test/careers/16').code, 0);
  assert.deepEqual(work.plannedJobs(store.loadState(), PROFILE, empty, NOW).map((j) => j.key), [a.key]);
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

test('J route --page with paid sources on makes one call, prints the links without deny-listed ones, and records the try and the spend', async () => {
  const a = shortlisted(20, { lookup: { kind: 'login', at: new Date().toISOString() } });
  withPaid([a]);
  const f = fake(found([hit('https://careers.acme.test/jobs/20', 'Engineer 20'), hit('https://www.linkedin.com/jobs/view/20'), hit('http://plain.acme.test/20')]));
  const r = await routed.routePage({ key: a.key, client: f.client });
  assert.deepEqual(r, { spent: true, links: [{ title: 'Engineer 20', url: 'https://careers.acme.test/jobs/20' }] });
  assert.equal(f.calls().length, 1);
  assert.match(JSON.stringify(f.calls()[0].call.input), /Engineer 20 Co20/);
  assert.equal(store.loadState().jobs[a.key].routedTried.web_search, true);
  assert.equal(paidCalls(), 1);
});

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

test('a paid search that fails prints a line, records the try and prints no links', async () => {
  const a = shortlisted(23, { lookup: { kind: 'login', at: new Date().toISOString() } });
  withPaid([a]);
  const r = await routed.routePage({ key: a.key, client: fake([spec, { status: 'failed', reason: 'the provider failed' }]).client });
  assert.equal(r.spent, true);
  assert.equal(r.links, undefined);
  assert.equal(store.loadState().jobs[a.key].routedTried.web_search, true);
});

test('the approval page and the test form page name the host of the page the answers go to', () => {
  const j = mkJob({ key: 'https://jobs.acme.test/careers/30', ats: null, status: 'apply_ready', company: 'Co30', title: 'Engineer 30', employerPosting: { url: 'https://careers.acme.test/apply/30', system: 'employer_site', token: null, jobId: null, source: 'browser', checkedAt: '2026-12-10T00:00:00Z' }, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [{ label: 'Email', value: 'ada@example.test', tag: 'fact', source: 'facts' }] } });
  const page = (q) => q.questions[0].question;
  assert.match(page(qs.testFormQuestion(j)), /Co30 · Engineer 30 · on careers\.acme\.test\n/);
  assert.match(qs.approvalPage(j).question, /Co30 · Engineer 30 · on careers\.acme\.test\n/);
});
