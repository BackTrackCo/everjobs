import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, lastCheck } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const J = (...a) => runJobs(home, a);
const PROFILE = { places: ['New York'], facts: { first_name: 'Ada', email: 'ada@example.test' }, eeoText: 'Decline.', resumeText: 'Ada.', updates: false };
const Q = [{ label: 'First name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }];

function setup() {
  const a = mkJob({ key: 'https://jobs.acme.test/careers/1', ats: null, status: 'shortlisted', fit: 90, employerPosting: null, openConfirmed: false, company: 'Co1', title: 'Eng 1', questions: Q });
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.jobs[a.key] = a; });
  J('profile', 'set', JSON.stringify(PROFILE));
  const f = path.join(home, 'q.json');
  fs.writeFileSync(f, JSON.stringify(Q));
  assert.equal(J('sheet', 'build', a.key, '--questions', f, '--url', 'https://a.acme.test/apply').code, 0);
  const h1 = store.loadState().jobs[a.key].sheet.hash;
  store.updateState((s) => { s.approvals[a.key] = { sheetHash: h1, at: new Date().toISOString() }; });
  return { a, f };
}

const sheetOf = (k) => store.loadState().jobs[k].sheet;
const yes = (k) => { const a = store.loadState().approvals[k]; return Boolean(a && sheetOf(k) && a.sheetHash === sheetOf(k).hash); };

test('a yes is bound to the apply page by the sheet hash: the same page keeps it, another page does not match it', () => {
  const { a, f } = setup();
  assert.equal(J('sheet', 'build', a.key, '--questions', f, '--url', 'https://a.acme.test/apply').code, 0);
  assert.ok(yes(a.key), 'the same page keeps the yes');
  assert.equal(J('sheet', 'build', a.key, '--questions', f, '--url', 'https://b.other.test/apply').code, 0);
  assert.equal(yes(a.key), false);
});

test('a first stop at a sign-in and a lookup page with the same fields: the yes does not match, and approve --all records nothing for the new page', () => {
  const { a, f } = setup();
  const h1 = sheetOf(a.key).hash;
  store.updateState((s) => { s.jobs[a.key].status = 'apply_ready'; s.jobs[a.key].sheet.passed = true; s.shownApprove = { at: new Date().toISOString(), sheets: { [a.key]: h1 } }; });
  J('stop', a.key, '--kind', 'login');
  const hf = path.join(home, 'h.json');
  fs.writeFileSync(hf, JSON.stringify({ need: 'careers_page', jobKey: a.key, status: 'fulfilled', applyUrl: 'https://c.third.test/apply', reason: 'x' }));
  assert.equal(J('ingest', hf).code, 0);
  assert.equal(J('sheet', 'build', a.key, '--questions', f).code, 0);
  assert.notEqual(sheetOf(a.key).hash, h1, 'the hash carries the page');
  assert.equal(yes(a.key), false);
  store.updateState((s) => { s.jobs[a.key].status = 'apply_ready'; s.jobs[a.key].sheet.passed = true; });
  J('approve', '--all');
  assert.equal(yes(a.key), false, 'the shown record of the old page does not approve the new one');
  assert.equal(J('approve', a.key, '--hash', h1).code === 0 && yes(a.key), false, 'the old hash is not accepted');
});

test('a lookup page for a job that had no link (no lookup record) drops the sheet that was built for the old page', () => {
  const { a } = setup();
  return import('../../skills/everjobs-start/scripts/lib/ingest.mjs').then(async ({ ingest }) => {
    const { loadOverlay } = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
    store.updateState((st) => { st.jobs[a.key].url = 'https://www.linkedin.com/jobs/view/1'; st.jobs[a.key].employerPosting = { url: 'https://www.linkedin.com/jobs/view/1', system: 'employer_site', token: null, jobId: null, source: 'browser' }; });
    assert.equal(store.loadState().jobs[a.key].lookup, undefined);
    await ingest({ obj: { need: 'careers_page', jobKey: a.key, status: 'fulfilled', applyUrl: 'https://c.third.test/apply', reason: 'x' }, state: store.loadState(), profile: PROFILE, overlay: loadOverlay(), fetch: async () => { throw new Error('no fetch'); }, now: Date.now() });
    const j = store.loadState().jobs[a.key];
    assert.equal(j.employerPosting.url, 'https://c.third.test/apply');
    assert.equal(j.sheet, null);
    assert.equal(yes(a.key), false);
  });
});

test('a yes stored before the page was in the hash no longer matches: a plain re-ask, nothing goes out', () => {
  const { a, f } = setup();
  store.updateState((s) => { s.approvals[a.key] = { sheetHash: 'oldformhash0000', at: new Date().toISOString() }; s.jobs[a.key].status = 'apply_ready'; });
  assert.equal(J('sheet', 'build', a.key, '--questions', f, '--url', 'https://a.acme.test/apply').code, 0);
  assert.equal(yes(a.key), false);
  const r = lastCheck(home, a.key, sheetOf(a.key).hash);
  assert.notEqual(r.code, 0, 'no submit without a yes for this hash');
});

test('a lookup hand-in with no applyUrl key is refused: no park, the one lookup stays', () => {
  const { a } = setup();
  J('stop', a.key, '--kind', 'login');
  const hf = path.join(home, 'h2.json');
  fs.writeFileSync(hf, JSON.stringify({ need: 'careers_page', jobKey: a.key, status: 'fulfilled', url: 'https://c.third.test/apply', reason: 'x' }));
  J('ingest', hf);
  const j = store.loadState().jobs[a.key];
  assert.equal(j.parked || null, null);
  assert.equal(j.lookup.done, undefined);
});

test('a stored careers result in the old format is dropped without a park', async () => {
  const { a } = setup();
  J('stop', a.key, '--kind', 'login');
  const { ingest } = await import('../../skills/everjobs-start/scripts/lib/ingest.mjs');
  const { loadOverlay } = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
  await ingest({ obj: { need: 'careers_page', jobKey: a.key, status: 'fulfilled', reason: 'old' }, state: store.loadState(), profile: PROFILE, overlay: loadOverlay(), fetch: async () => { throw new Error('no fetch'); }, now: Date.now() });
  const j = store.loadState().jobs[a.key];
  assert.equal(j.parked || null, null);
  assert.equal(j.lookup.done, undefined);
});

test('a sheet build with no stored apply page and no --url is refused', () => {
  const a = mkJob({ key: 'https://jobs.acme.test/careers/2', ats: null, status: 'shortlisted', fit: 90, employerPosting: null, company: 'Co2', title: 'Eng 2', questions: Q });
  store.updateState((s) => { s.jobs[a.key] = a; });
  const f = path.join(home, 'q.json');
  fs.writeFileSync(f, JSON.stringify(Q));
  const r = J('sheet', 'build', a.key, '--questions', f);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr + r.stdout, /--url/);
  assert.equal(store.loadState().jobs[a.key].sheet || null, null);
});

test('a stored apply page on a deny-listed host is not an apply link', async () => {
  const { applyLinkOf } = await import('../../skills/everjobs-start/scripts/lib/platforms.mjs');
  assert.equal(applyLinkOf({ url: 'https://www.linkedin.com/jobs/view/1', employerPosting: { url: 'https://www.linkedin.com/jobs/view/1' } }), null);
  assert.equal(applyLinkOf({ url: 'https://www.linkedin.com/jobs/view/1', employerPosting: { url: 'https://careers.acme.test/1' } }), 'https://careers.acme.test/1');
});
