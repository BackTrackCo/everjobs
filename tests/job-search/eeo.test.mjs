import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formRead, mkJob, partId, runJobs, tmpHome, writerReads, writerSays } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const J = (...a) => runJobs(home, a);
const file = (name, v) => { const f = path.join(home, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };
const GENDER = { id: 'gender', label: 'Gender', required: true, type: 'multi_value_single_select', options: ['Female', 'Male', 'Decline to self-identify'] };
const RACE = { id: 'race', label: 'Select all that apply', required: true, type: 'multi_value_multi_select', options: ['Asian', 'Black', 'White'] };

test('a voluntary question is asked and filled like any other: what the person says goes to the writer in their words, a list takes several, and other words later change the form', () => {
  J('profile', 'set', JSON.stringify({ places: ['Berlin'], facts: { first_name: 'Ada' } }));
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/1', status: 'shortlisted', company: 'Acme', mark: 'fit', fit: 90, action: 'send', questions: [{ label: 'First Name', required: true, type: 'input_text' }, GENDER, RACE], form: formRead({ 'First Name': 'first_name' }) });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const writer = (answers) => {
    J('work');
    const prompt = writerReads(J('write-prompt', '--round').json);
    const entry = (id) => (answers[id] ? { from: 'said', answer: answers[id] } : { from: 'ask' });
    const r = J('write-result', '--round', '--result', file('round.json', writerSays({ [j.key]: { 'first name': ['first_name'], gender: entry('gender'), race: entry('race') } })), ...partId(home));
    assert.equal(r.code, 0, r.stdout);
    return prompt;
  };
  const values = () => store.loadState().jobs[j.key].sheet.fields.filter((f) => f.id !== 'first name').map((f) => f.value);
  writer({});
  assert.deepEqual(J('ask', 'facts').json.forms[0].open.map((x) => [x.question, x.options]), [[GENDER.label, GENDER.options], [RACE.label, RACE.options]]);
  assert.deepEqual(J('eeo', 'add', 'A woman, Asian and white').json.readAgain, [j.key]);
  assert.match(writer({ gender: 'Female', race: ['Asian', 'White'] }), /A woman, Asian and white/);
  assert.deepEqual([values(), J('ask', 'facts').json.count], [['Female', 'Asian, White'], 0]);
  assert.deepEqual([J('eeo', 'set', 'I would rather not say').json.readAgain, values()], [[j.key], []]);
});
