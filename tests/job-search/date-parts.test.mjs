import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FIX, mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const sends = await import('../../skills/everjobs-start/scripts/lib/sends.mjs');
const facts = await import(`${S}facts.mjs`);
const sheet = await import(`${S}sheet.mjs`);
const parts = await import(`${S}parts.mjs`);
const J = (...a) => runJobs(home, a);
const LIVE = JSON.parse(fs.readFileSync(path.join(FIX, 'live-date-parts.json'), 'utf8'));
const file = (v) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-')), 'x.json'); fs.writeFileSync(f, JSON.stringify(v)); return f; };
const reset = () => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'answers.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  J('profile', 'set', JSON.stringify({ facts: { email: 'ada@example.test' } }));
};
const job = (n, extra = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'prepared', company: `Acme Placeholder ${n}`, ...extra });

test('J facts answer records each part as the form spells it, the sheet field carries the parts, and an unmatched answer goes to needsMapping', () => {
  reset();
  const j = job(3);
  store.updateState((s) => { s.jobs[j.key] = j; });
  J('sheet', 'build', j.key, '--questions', file(LIVE));
  J('ask', 'facts');
  const id = Object.keys(store.loadState().factPlan)[0];
  assert.equal(id, 'fact:start_date');
  const bad = J('facts', 'answer', id, 'sometime next year');
  assert.deepEqual(bad.json.needsMapping, [j.key]);
  assert.equal(loadAnswers().length, 0, 'nothing is guessed');
  J('ask', 'facts');
  assert.equal(J('facts', 'answer', id, 'March 2027', '--parts', 'not json').code, 2);
  const ok = J('facts', 'answer', id, 'March 2027', '--parts', JSON.stringify([{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }]));
  assert.deepEqual(ok.json.needsMapping, []);
  const entry = loadAnswers()[0];
  assert.deepEqual(entry.parts, [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }]);
  const f = store.loadState().jobs[j.key].sheet.fields.find((x) => x.label === 'When can you start a new role?');
  assert.deepEqual(f.parts, entry.parts);
  assert.equal(f.value, 'March 2027');
  assert.equal(store.loadState().jobs[j.key].sheet.unanswered.length, 0);
});

function loadAnswers() {
  const f = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'answers.json');
  try { return JSON.parse(fs.readFileSync(f, 'utf8')).entries; } catch { return []; }
}

test('a required date with a part left out is blank, whether the page gives its parts together or as rows of their own', () => {
  const f = { id: 'start', label: 'When can you start a new role?', value: 'March 2027', tag: 'fact', required: true, parts: [{ name: 'Month', value: 'March' }, { name: 'Year', value: '2027' }] };
  const blank = (rows) => sends.readBack({ fields: [f] }, rows).blank.map((x) => x.id);
  const together = (year) => [{ id: f.id, label: f.label, parts: [{ name: 'Month', value: 'March' }, { name: 'Year', value: year }] }];
  const apart = (year) => [{ id: 'm', label: 'Month', value: 'March' }, { id: 'y', label: 'Year', value: year }];
  assert.deepEqual([together('2027'), apart('2027'), together(''), apart('')].map(blank), [[], [], ['start'], ['start']]);
});
