import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const J = (...a) => runJobs(home, a);
const EEO = 'Decline every voluntary demographic question (test placeholder).';
const q = (label, extra = {}) => ({ label, required: true, type: 'input_text', ...extra });
const reset = () => {
  for (const f of ['answers.json', 'profile.json']) fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  J('profile', 'set', JSON.stringify({ eeoText: EEO, applyMode: 'attended', facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test' } }));
};

// A prepared job with one open form question. The sheet is rebuilt from `questions` when the questions are asked.
function openJob(n, company, label, extra = {}) {
  const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'prepared', company, title: 'Engineer', verifiedAt: new Date().toISOString(), questions: [q('First Name'), q('Last Name'), q('Email'), q(label, extra)] });
  j.sheet = { job: j.key, fields: [], unanswered: [{ label, why: 'no fact, earlier answer or checked draft', ask: true }], forbidden: [], unmapped: [], hash: `h${n}`, passed: false };
  store.updateState((s) => { s.jobs[j.key] = j; });
  return j;
}

test('a held job always shows in J work with its next step', () => {
  reset();
  const held = openJob(1, 'Held Placeholder', 'Pick one?');
  store.updateState((s) => { s.jobs[held.key].parked = { key: `${held.key}@x`, reasons: ['needs_facts'] }; });
  const w = J('work');
  assert.equal(w.code, 0, w.stdout.slice(0, 300));
  const entry = w.json.inventory.find((i) => i.key === held.key);
  assert.ok(entry, 'listed');
  assert.match(entry.next, /J ask facts/);
  assert.match(entry.next, /--skip/);
});

// ---- the free search runs the scored round, and no country is dropped before the review --------------------------------------------
const work = await import(`${S}work.mjs`);

// ---- review round: each finding has its behaviour test --------------------------------------------------------------------------

