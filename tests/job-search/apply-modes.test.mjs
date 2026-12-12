// The four ways of applying, as the person picked them: what the apply step hands out, the board's stage and the report's words agree
// for each; a later plan record keeps what it is not given; one yes switches to sending on my own, with no test form after a yes to an
// application that went out; and a page opened for the person never goes out on its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/job-search/scripts/lib/';
const store = await import(`${S}store.mjs`);
const board = await import(`${S}board.mjs`);
const report = await import(`${S}report.mjs`);
const J = (...a) => runJobs(home, a);
const EEO = 'Decline every voluntary demographic question (test placeholder).';
const BASE = { eeoText: EEO, search: { role: 'software engineer', place: 'Berlin' }, places: ['Berlin'], referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } };
const ep = (n) => ({ url: `https://jobs.site${n}.test/acme/jobs/${n}`, system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed' });
// A job ready to go: a fit job over the unattended bar, its place judged against the person's places, its sheet checked.
const ready = (n, over = {}) => mkJob({ key: `https://jobs.site${n}.test/acme/jobs/${n}`, status: 'apply_ready', company: `Co${n}`, title: 'Software Engineer', city: 'Berlin', fit: 95, mark: 'fit', placeFit: 'yes', placeFitFor: ['Berlin'], employerPosting: ep(n), sheet: { hash: `h${n}`, passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label: 'Email', value: 'a@b.test', tag: 'fact', required: true }] }, ...over });
const reset = (jobs, profile) => {
  for (const f of ['rules.json', 'profile.json']) fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  assert.equal(J('profile', 'set', JSON.stringify(profile)).code, 0);
};
const handout = (unattended) => {
  J('batch', 'close');
  J('batch', 'open', ...(unattended ? ['--unattended'] : []));
  const r = J('apply', 'next', ...(unattended ? ['--unattended'] : []));
  J('batch', 'close');
  return r.json;
};
const view = () => board.boardView({ state: store.loadState(), profile: JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), 'utf8')) });
const reportText = () => J('report').stdout;

test('each way of applying: the apply step, the board and the report say the same thing about one ready job', () => {
  const cases = [
    // [mode, what the apply step does with it, the board's stage, the report's words]
    ['open_only', (h) => assert.equal(h.handouts.length, 0, 'finding only fills nothing'), 'open', /Co1[^\n]*ready for you to apply/],
    ['fill_only', (h) => assert.deepEqual([h.handout.fillOnly, h.handout.submit], [true, false], 'filled, never sent'), 'fill', /Co2[^\n]*to be filled, you press submit/],
    ['attended', (h) => assert.equal(h.queue[0].reason, 'no_recorded_yes', 'it waits for the yes'), 'waiting', /Ready for your yes \(1\):\n- Co3/],
    ['auto_no_new', (h) => assert.deepEqual([h.handout.submit, h.handout.dryRun], [true, false], 'sent on its own'), 'auto', /Co4[^\n]*applying next/],
  ];
  cases.forEach(([mode, handed, stage, said], i) => {
    const j = ready(i + 1);
    reset([j], { ...BASE, applyMode: 'attended' });
    // the person's plan, as setup records it; sending on my own also gets past its test form, as after a yes to a sent application
    assert.equal(J('start', 'record', '--mode', mode, '--no-pick').code, 0);
    if (mode === 'auto_no_new') store.updateState((s) => { s.consent.dryRun = { ...s.consent.dryRun, confirmedAt: new Date().toISOString(), rulesHash: s.consent.unattended.rulesHash }; });
    const auto = mode === 'auto_no_new';
    handed(handout(auto));
    store.updateState((s) => { s.jobs[j.key].inFlight = null; });
    assert.equal(view().jobs.find((x) => x.key === j.key).stage, stage, mode);
    assert.match(reportText(), said, mode);
    assert.doesNotMatch(reportText(), new RegExp(`Co${i + 1}[^\\n]*being prepared`), `${mode}: a ready job is not "being prepared"`);
  });
});

test('a later J start record changes only the parts it is given', () => {
  reset([], { ...BASE });
  const profileNow = () => JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), 'utf8'));
  assert.equal(J('start', 'record', '--mode', 'attended', '--every', '3 hours', '--where', 'site', '--no-pick').code, 0);
  const every3h = profileNow().frequency;
  assert.notEqual(every3h, 'daily');
  const r = J('start', 'record', '--mode', 'fill_only');
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual([profileNow().applyMode, profileNow().frequency, profileNow().apply.where], ['fill_only', every3h, 'site'], 'the interval and where the person chose stay');
  assert.match(r.json.next, /applies now/, 'a change after setup runs no first search');
  J('start', 'record', '--where', 'employer');
  assert.deepEqual([profileNow().applyMode, profileNow().apply.where], ['fill_only', 'employer'], 'no --mode keeps the mode');
});

test('one yes switches to sending on my own: no test form after a yes to an application that went out, a test form before one', () => {
  // after a yes: the person approved an application in "Fill and send after your yes", and it went out
  const sent = ready(10, { status: 'submitted' });
  const next = ready(11);
  reset([sent, next], { ...BASE, applyMode: 'attended' });
  store.updateState((s) => { s.approvals[sent.key] = { sheetHash: sent.sheet.hash, at: new Date().toISOString() }; });
  const r = J('start', 'record', '--mode', 'auto_no_new', '--words', 'Yes, send them');
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.consent, { ok: true, testForm: false });
  assert.doesNotMatch(r.json.say, /one filled form/);
  const h = handout(true);
  assert.equal(h.handout.key, next.key, h.refused || JSON.stringify(h.queue));
  assert.deepEqual([h.handout.submit, h.handout.dryRun], [true, false], 'the yes is the consent: it goes out with no second question');
  // a change to the rules brings the test form back, whatever yes went before
  store.updateState((s) => { s.jobs[next.key].inFlight = null; });
  const u = JSON.parse(fs.readFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), 'utf8')).unattended;
  assert.equal(J('profile', 'set', JSON.stringify({ unattended: { ...u, excludeCompanies: ['Initech'] } })).code, 0);
  assert.deepEqual(J('start', 'record', '--mode', 'auto_no_new').json.consent, { ok: true, testForm: true });

  // before any yes: the first unattended handout is a test form
  reset([ready(12)], { ...BASE, applyMode: 'attended' });
  const first = J('start', 'record', '--mode', 'auto_no_new', '--no-pick');
  assert.deepEqual(first.json.consent, { ok: true, testForm: true });
  assert.match(first.json.say, /Before the first one goes out, I'll show you one filled form so you can see how I answer\./);
  const t = handout(true);
  assert.deepEqual([t.handout.submit, t.handout.dryRun], [false, true]);
});

test('after the switch from "Find the jobs", a job whose page was opened for the person waits for a yes', () => {
  const opened = ready(20, { openedAt: new Date().toISOString() });
  reset([opened], { ...BASE, applyMode: 'open_only' });
  store.updateState((s) => { s.approvals.x = { sheetHash: 'hx', at: new Date().toISOString() }; s.jobs.x = ready(21, { key: 'x', status: 'submitted' }); });
  assert.equal(J('start', 'record', '--mode', 'auto_no_new').json.consent.ok, true);
  const h = handout(true);
  assert.equal(h.handouts.length, 0, 'never sent on its own');
  assert.deepEqual(h.queue.find((q) => q.key === opened.key).reason, 'opened_for_you');
  const st = store.loadState().jobs[opened.key];
  assert.equal(st.parked, null, 'it waits for the yes, it is not a stop');
  assert.equal(view().jobs.find((x) => x.key === opened.key).stage, 'waiting');
  assert.match(reportText(), /Ready for your yes \(1\):\n- Co20/);
});
