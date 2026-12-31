import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, handOut, byLabelSheet } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const qs = await import(`${S}questions.mjs`);
const sheet = byLabelSheet(await import(`${S}sheet.mjs`));
const ap = await import(`${S}apply.mjs`);
const work = await import(`${S}work.mjs`);
const approval = await import(`${S}approval.mjs`);
const wants = await import(`${S}wants.mjs`);
const open = await import(`${S}open.mjs`);
const NOW = Date.now();
const empty = { rules: [], lessons: [] };
const J = (...a) => runJobs(home, a);
const reset = (jobs = [], profile = null) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  if (profile) J('profile', 'set', JSON.stringify(profile));
};
const ready = (n, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'apply_ready', company: `Co${n}`, fit: 80, verifiedAt: new Date().toISOString(), sheet: { hash: `h${n}`, passed: true, eeoMissing: false, fields: [{ label: 'Email', value: 'a@b.test', tag: 'fact', required: true }] }, v: 1, ...over });

// ---- fill it, I submit; the mode; may-submit; withdraw ---------------------------------
test('the approval page sends, changes or skips that one job; J approve --fill-only still records fill-only for that job only', () => {
  const a = ready(1);
  const b = ready(2);
  reset([a, b]);
  const ask = J('ask', 'approval', '--key', a.key).json;
  assert.equal(ask.questions.length, 1);
  assert.equal(ask.record[qs.SEND_IT], `J approve ${a.key}`, 'the yes is for this job only');
  assert.match(ask.record['Not this one'], new RegExp(`^J approve ${a.key} --withdraw --skip`));
  assert.ok(!ask.questions[0].options.some((o) => /fill/i.test(o.label)), 'filling for the person to submit is its own mode, not a page option');
  const r = J('approve', a.key, '--fill-only');
  assert.equal(r.code, 0, r.stdout);
  const s = store.loadState();
  assert.equal(s.jobs[a.key].fillOnly, true);
  assert.equal(s.jobs[b.key].fillOnly, undefined, 'other jobs are unchanged');
  J('ask', 'approval', '--key', b.key);
  { const { toSend, fillOnly } = J('approve', b.key).json; assert.deepEqual([toSend, fillOnly], [[b.key], []]); }
  const c = ready(3); const d = ready(4);
  store.updateState((st) => { st.jobs[c.key] = c; st.jobs[d.key] = d; });
  J('ask', 'approve');
  assert.deepEqual(J('approve', '--all', '--fill-only').json.fillOnly.sort(), [c.key, d.key].sort());
  assert.equal(store.loadState().jobs[c.key].fillOnly, true);
});

test('"Approve all listed" covers exactly the forms the report asks about: in Send automatically those are the ones held for a yes, each with its reason or its draft', () => {
  const sent = ready(11, { action: 'send' });
  const drafted = ready(12, { action: 'send', sheet: { hash: 'h12', passed: true, eeoMissing: false, fields: [{ label: 'Why us?', value: 'I like compilers.', tag: 'new_writing', required: true }] } });
  const first = ready(13, { action: 'prepare', fitLine: 'agency: you want to look at it first' });
  const listed = ready(14, { action: 'show', fitLine: 'Hamburg: you only want to see it' });
  const profile = { applyMode: 'auto_no_new', places: ['Berlin'], referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } };
  reset([sent, drafted, first, listed, ready(15, { status: 'submitted', action: 'prepare' })], profile);
  store.updateState((s) => { ap.recordConsent(s, profile); for (const j of Object.values(s.jobs)) j.wantsFor = wants.wantsVersion(JSON.parse(J('profile', 'get').stdout)); });
  const report = J('report').json;
  const asked = (j) => report.needYes.find((x) => x.key === j.key);
  assert.equal(report.needYes.length, 2);
  assert.deepEqual(asked(drafted).answers, [{ label: 'Why us?', value: 'I like compilers.', from: 'written for them' }]);
  assert.equal(asked(first).why, 'agency: you want to look at it first');
  assert.deepEqual(report.toShow, [listed.key]);
  assert.deepEqual(J('ask', 'approve').json.pages.map((p) => p.key).sort(), [drafted.key, first.key].sort());
  assert.equal(J('approve', '--all').code, 0);
  assert.deepEqual(Object.keys(store.loadState().approvals).sort(), [drafted.key, first.key].sort());
});

test('the fill-only mode: every job is handed out as fill-only with no per-job yes, and never submits', () => {
  const j = ready(5);
  const s = store.emptyState();
  s.jobs[j.key] = j;
  const base = { state: s, overlay: empty, now: NOW, batchOpen: true };
  assert.equal(ap.applyNext({ ...base, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).' } }).queue[0].reason, 'no_recorded_yes');
  const h = ap.applyNext({ ...base, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'fill_only' } }).handout;
  assert.deepEqual([h.fillOnly, h.submit], [true, false]);
  assert.equal(ap.applyNext({ ...base, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'open_only' } }).queue[0].reason, 'open_only_mode');
  reset([]);
  assert.equal(J('start', 'record', '--mode', 'fill_only').code, 0);
  assert.equal(J('profile', 'get').json.applyMode, 'fill_only');
  assert.equal(J('start', 'record', '--mode', 'open_only').code, 0);
  assert.equal(J('start', 'record', '--mode', 'nonsense').code, 2);
  assert.equal(work.waitsForPerson(s, { applyMode: 'fill_only' }, { reason: 'apply_ready', key: j.key }), false, 'a fill needs no yes, so the item is work, not a wait');
});

test('may-submit answers no after fill-only, a withdraw, a changed sheet, a closed batch or a stop', () => {
  const j = ready(6, { wantsFor: wants.wantsVersion({}) });
  reset([j]);
  J('ask', 'approval', '--key', j.key);
  J('approve', j.key);
  // the job was handed out (apply next), which may-submit now requires
  const st = () => { const s = store.loadState(); handOut(s, j.key); return s; };
  const may = (s, profile = {}, hash = 'h6', open = true) => approval.maySubmit(s, profile, empty, j.key, hash, open, { filled: { step: s.jobs[j.key].inFlight.step } }).why;
  assert.equal(may(st()), 'no_read_back', 'only the filled form is still to check');
  assert.equal(may(st(), {}, 'h6', false), 'batch_closed');
  assert.equal(may({ ...st(), sendPause: { at: 'x', why: 'person' } }), 'sending_paused');
  assert.equal(may(st(), { applyMode: 'fill_only' }), 'fill_only');
  assert.equal(may(st(), {}, 'other'), 'sheet_changed');
  const stopped = st(); stopped.jobs[j.key].parked = { key: 'k', reasons: ['captcha'] };
  assert.equal(may(stopped), 'stopped');
  const r = J('approve', j.key, '--withdraw');
  assert.equal(r.code, 0);
  assert.equal(store.loadState().approvals[j.key], undefined);
  assert.equal(may(st()), 'no_recorded_yes');
  assert.equal(J('may-submit', j.key).code, 2);
  assert.equal(J('approve', j.key).code, 0);
  J('fillonly', j.key, 'on');
  assert.equal(may(st()), 'fill_only');
  const a = ready(7); const b = ready(8);
  store.updateState((s) => { s.jobs[a.key] = a; s.jobs[b.key] = b; });
  J('ask', 'approve');
  assert.equal(J('approve', a.key, b.key).code, 0);
  assert.equal(J('approve', '--withdraw', '--all').json.withdrawn >= 2, true);
  assert.deepEqual(Object.keys(store.loadState().approvals), []);
});

test('a form\'s own legal terms are their own question with the form\'s text and link', () => {
  const t = J('ask', 'acknowledge', '--json', JSON.stringify({ company: 'Acme', text: 'I accept the privacy notice', link: 'https://acme.test/privacy' })).json;
  assert.match(t.questions[0].question, /I accept the privacy notice \(https:\/\/acme\.test\/privacy\)/);
  assert.deepEqual(t.questions[0].options.map((o) => o.label), ['Yes, I accept', 'Skip this job']);
});

// ---- just open the pages --------------------------------------------------------------------------
const fakeOpen = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-'));
  const log = path.join(dir, 'log');
  const bin = path.join(dir, 'open');
  fs.writeFileSync(bin, `#!/bin/sh\necho "$1" >> "${log}"\n`, { mode: 0o755 });
  return { bin, urls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []) };
};

test('J open opens the exact https URL in the default browser, allows a deny-listed host, refuses local and plain http', () => {
  assert.equal(open.checkOpenUrl('https://www.linkedin.com/jobs/view/1'), null);
  for (const bad of ['http://acme.test/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://u:p@acme.test/x', 'nonsense']) assert.ok(open.checkOpenUrl(bad), bad);
  const f = fakeOpen();
  process.env.JOB_SEARCH_OPEN_BIN = f.bin;
  try {
    const j = ready(11, { parked: { key: 'login', reasons: ['login'] } });
    reset([j]);
    const item = work.workList({ now: NOW }).items.find((i) => i.key === j.key);
    assert.equal(item.reason, 'open_ready', 'a job the browser stopped at falls back to opening its page');
    assert.equal(item.waitsForPerson, true);
    const r = J('open', j.key);
    assert.equal(r.json.opened, 1, r.stdout);
    assert.deepEqual(f.urls(), [j.employerPosting.url]);
    assert.ok(store.loadState().jobs[j.key].openedAt);
    assert.equal(work.workList({ now: NOW }).items.some((i) => i.key === j.key && i.reason === 'open_ready'), false, 'opened pages are not due again');
    J('submitted', j.key);
    const after = store.loadState();
    assert.equal(after.jobs[j.key].status, 'submitted');
    assert.equal(after.jobs[j.key].applied.source, 'person');
    assert.equal(J('open', 'nonsense').json.results[0].opened, false);
    J('batch', 'open', '--unattended');
    assert.equal(J('open', j.key).code, 4, 'attended turns only');
    J('batch', 'close');
  } finally { delete process.env.JOB_SEARCH_OPEN_BIN; }
});
