import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formRead, mkJob, partId, readFromNow, runJobs, tmpHome, writerSays } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const reset = () => { fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'run'), { recursive: true, force: true }); store.updateState((s) => { Object.assign(s, store.emptyState()); }); };

// ---- facts and EEO hold at their trigger ---------------------------------
test('a missing form fact holds only its job as needs_facts, names what is missing, and resumes after the answer', () => {
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/60', status: 'prepared', company: 'Globex', form: formRead({ 'First Name': 'first_name', Phone: 'phone', 'Are you legally authorized to work in the US?': 'none' }) });
  const other = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/61', status: 'prepared' });
  reset();
  store.updateState((s) => { s.jobs[j.key] = j; s.jobs[other.key] = other; });
  runJobs(home, ['profile', 'set', JSON.stringify({ places: ['New York'], facts: { first_name: 'Ada' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'auto_no_new' })]); // an auto mode holds the job; attended asks in the approval
  const qf = path.join(home, 'qf.json');
  fs.writeFileSync(qf, JSON.stringify([{ label: 'First Name', required: true, type: 'input_text' }, { label: 'Phone', required: true, type: 'input_text' }, { label: 'Are you legally authorized to work in the US?', required: true, type: 'input_text' }]));
  runJobs(home, ['sheet', 'build', j.key, '--questions', qf]);
  assert.equal(runJobs(home, ['sheet', 'check', j.key]).code, 4);
  const held = store.loadState().jobs[j.key];
  assert.deepEqual(held.parked.reasons, ['needs_facts']);
  assert.deepEqual(held.missingFacts.sort(), ['Are you legally authorized to work in the US?', 'phone'], 'the right to work is the writer\'s or the person\'s answer for this job, never a stored fact');
  assert.equal(store.loadState().jobs[other.key].parked, null, 'only its own job holds');
  const w = runJobs(home, ['work', '--commit']);
  assert.deepEqual(w.json.notify.filter((n) => n.waits === 'facts'), [{ waits: 'facts', count: 2 }], 'how many questions wait');
  assert.equal(runJobs(home, ['work', '--commit']).json.notify, null, 'one notification');
  // the answer comes, and the job goes back in the queue by itself
  readFromNow(store, j);
  runJobs(home, ['fact', 'set', 'work_status', 'I can work in the US.']);
  const right = held.questions.at(-1).id;
  runJobs(home, ['fact', 'set', 'phone', '(416) 555-0123']);
  runJobs(home, ['write-prompt', '--round']);
  fs.writeFileSync(path.join(home, 'round.json'), JSON.stringify(writerSays({ [j.key]: { 'First Name': ['first_name'], [right]: { from: 'said', answer: 'Yes' }, phone: ['phone'] } })));
  assert.equal(runJobs(home, ['write-result', '--round', '--result', path.join(home, 'round.json'), ...partId(home)]).code, 0);
  assert.equal(store.loadState().jobs[j.key].parked, null);
  const phone = () => store.loadState().jobs[j.key].sheet.fields.find((f) => f.label === 'Phone').value;
  assert.equal(phone(), '(416) 555-0123');
  // a changed fact goes on the form that waits, once the writer read it again
  assert.deepEqual(runJobs(home, ['fact', 'set', 'phone', '+49 151 00000000']).json.readAgain, [j.key]);
  runJobs(home, ['write-prompt', '--round']);
  assert.equal(runJobs(home, ['write-result', '--round', '--result', path.join(home, 'round.json'), ...partId(home)]).code, 0);
  assert.equal(phone(), '+49 151 00000000');
});

test('no question can only be answered inside an open batch: every answer command works outside, and the batch closes first', () => {
  const b = awaitBatch();
  assert.equal(b, true);
});

function awaitBatch() {
  reset();
  runJobs(home, ['batch', 'open', '--unattended']);
  const refused = runJobs(home, ['fact', 'set', 'school', 'Example University']);
  runJobs(home, ['batch', 'close']);
  const ok = runJobs(home, ['fact', 'set', 'school', 'Example University']);
  return refused.code === 4 && ok.code === 0;
}
