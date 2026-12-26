// `jobs.md` in the state folder: a view of the person's jobs that the report and the work list write.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, noReferrals, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const file = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'jobs.md');

const at = new Date().toISOString();
const url = (n) => `https://boards.greenhouse.io/acme/jobs/${n}`;
const job = (n, company, over = {}) => mkJob({ key: url(n), company, status: 'reviewed', fit: 80, checkedAt: at, ...over });
const sheet = (over = {}) => ({ hash: 'h', passed: true, eeoMissing: false, fields: [], ...over });
const jobs = [
  job(1, 'Asks', { status: 'prepared', awaitingApproval: false, sheet: sheet({ unanswered: [{ id: 'q1', label: 'Do you hold a security clearance?', factKey: 'clearance' }] }) }),
  job(2, 'Yes', { status: 'apply_ready', fit: 90, sheet: sheet({ fields: [{ id: 'f', label: 'Why us?', value: 'PRIVATE ANSWER', tag: 'new_writing' }] }) }),
  job(3, 'Code', { status: 'apply_ready', sheet: sheet(), fillReady: { at, tab: 't', email_code: true } }),
  job(4, 'Submit', { status: 'apply_ready', sheet: sheet({ fields: [{ id: 'f', label: 'Phone', value: 'PRIVATE PHONE' }] }), fillReady: { at, tab: 't' } }),
  job(5, 'Going', { status: 'shortlisted', fit: 99 }),
  job(11, 'Queued', { fit: 95 }),
  job(6, 'Gone', { status: 'submitted', statusAt: '2026-11-03T10:00:00.000Z' }),
  job(7, 'Later', { fit: 76 }),
  job(8, 'Sooner', { fit: 85 }),
  job(9, 'Skipped', { status: 'skipped', skipReason: 'no' }),
  job(10, 'Closed', { status: 'closed' }),
];
const setup = () => {
  store.updateState((s) => { Object.assign(s, store.emptyState(), { jobsFileSaid: false, start: {} }); for (const j of structuredClone(jobs)) s.jobs[j.key] = j; });
  runJobs(home, ['profile', 'set', JSON.stringify({ applyMode: 'attended', search: { role: 'engineer' } })]);
  noReferrals();
};
const section = (title) => fs.readFileSync(file, 'utf8').split(/^## /m).find((s) => s.startsWith(title)) || '';
const sectionOf = (company) => fs.readFileSync(file, 'utf8').split(/^## /m).slice(1).filter((s) => s.includes(`**${company}**`)).map((s) => s.split(' (')[0]);

test('the report writes each job into one section, for the owner only, with no answer of the person', () => {
  setup();
  // one place is left in this period, for the best reviewed job; the others stay saved
  runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', '4', '--words', 'four a day']);
  assert.equal(runJobs(home, ['report']).code, 0);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  for (const c of ['Asks', 'Yes', 'Code', 'Submit']) assert.deepEqual(sectionOf(c), ['Needs you'], c);
  assert.match(section('Needs you'), /Do you hold a security clearance\?/);
  assert.match(section('Needs you'), /verification code/);
  assert.match(section('Needs you'), /Submit it now/);
  assert.deepEqual(sectionOf('Going'), ['In progress']);
  assert.deepEqual(sectionOf('Queued'), ['Waiting its turn']);
  assert.deepEqual(sectionOf('Gone'), ['Sent']);
  assert.match(section('Sent'), /2026-11-03/);
  assert.deepEqual(sectionOf('Sooner'), ['Saved for later']);
  assert.ok(section('Saved').indexOf('Sooner') < section('Saved').indexOf('Later'), 'best first');
  assert.match(section('Saved'), new RegExp(`<${url(7)}>`));
  const text = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /Skipped|Closed|PRIVATE/);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.tmp')), []);
});

test('a change of state moves or removes the job when the work list is written again', () => {
  setup();
  runJobs(home, ['work']);
  assert.deepEqual(sectionOf('Submit'), ['Needs you']);
  store.updateState((s) => {
    Object.assign(s.jobs[url(4)], { status: 'submitted', statusAt: at, fillReady: null });
    s.jobs[url(8)].status = 'skipped';
  });
  runJobs(home, ['work']);
  assert.deepEqual(sectionOf('Submit'), ['Sent']);
  assert.deepEqual(sectionOf('Sooner'), []);
});

test('the pick that waits is under Needs you, and its path is not said yet', () => {
  setup();
  store.updateState((s) => { s.jobs = { [url(7)]: s.jobs[url(7)] }; s.start = { pick: { status: 'pending' } }; });
  assert.doesNotMatch(runJobs(home, ['report']).stdout, /jobs\.md/);
  assert.deepEqual(sectionOf('Later'), ['Needs you']);
});

test('the report says where the file is one time', () => {
  setup();
  assert.doesNotMatch(runJobs(home, ['report', '--unattended']).stdout, /jobs\.md/, 'nobody reads an unattended report');
  assert.ok(runJobs(home, ["report"]).stdout.includes(path.dirname(file)));
  assert.doesNotMatch(runJobs(home, ['report']).stdout, /jobs\.md/);
  assert.doesNotMatch(runJobs(home, ['report', '--all']).stdout, /jobs\.md/);
  assert.deepEqual(fs.readdirSync(home).sort(), ['.claude', '.tenjin-skills'], 'nothing outside the state folder');
});

test('the header gives the local time of the machine with its offset', async () => {
  const { jobsView } = await import('../../skills/everjobs-start/scripts/lib/jobsfile.mjs');
  const zone = process.env.TZ;
  try {
    for (const [tz, written] of [['Asia/Kolkata', '2026-01-02 04:30 (UTC+05:30)'], ['America/Toronto', '2026-01-01 18:00 (UTC-05:00)']]) {
      process.env.TZ = tz;
      assert.ok(jobsView(store.emptyState(), {}, { rules: [], lessons: [] }, Date.parse('2026-01-01T23:00:00Z')).text.includes(written), tz);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
