import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const GOT = { strong: { status: 'reviewed', mark: 'fit' }, maybe: { status: 'reviewed', mark: 'possible' }, no: { status: 'skipped' }, new: { status: 'new' } };
// A made-up key. The scorer reads the data folder beside it.
const KEY = { sure: { pile: 'strong', by: 'person' }, close: { pile: 'strong', by: 'models', also: 'maybe' }, doubt: { pile: 'maybe', by: 'person' }, bad: { pile: 'no', by: 'models' } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'score-'));
test.after(() => fs.rmSync(dir, { recursive: true }));
const url = (id) => `https://jobs.test/${id}`;
fs.mkdirSync(path.join(dir, 'data'));
fs.copyFileSync(path.join(import.meta.dirname, '..', 'evals', 'score.mjs'), path.join(dir, 'score.mjs'));
fs.writeFileSync(path.join(dir, 'data', 'labels.json'), JSON.stringify({ sam: KEY }));
fs.writeFileSync(path.join(dir, 'data', 'jobs.json'), JSON.stringify(Object.keys(KEY).map((id) => ({ id, url: url(id) }))));

const score = (...runs) => {
  const files = runs.map((piles, i) => {
    const file = path.join(dir, `${i}.json`);
    fs.writeFileSync(file, JSON.stringify({ jobs: Object.fromEntries(Object.entries(piles).filter(([, p]) => p).map(([id, p]) => [url(id), GOT[p] || p])) }));
    return file;
  });
  const r = spawnSync(process.execPath, [path.join(dir, 'score.mjs'), 'sam', ...files], { encoding: 'utf8' });
  return [r.status, r.stdout];
};

test('a review that loses a strong job fails, however good its total is; a close call marked maybe is left to a person', () => {
  const right = { sure: 'strong', close: 'strong', doubt: 'maybe', bad: 'no' };
  for (const [name, code, text, ...runs] of [
    ['all right', 0, /4\/4 right/, right],
    ['another mistake shows in the total', 0, /2\/4 right; strong but not strong: bad;/, { ...right, doubt: 'no', bad: 'strong' }],
    ['skipped', 1, /lost: sure, skipped/, { ...right, sure: 'no' }],
    ['marked maybe', 1, /lost: sure, marked maybe/, { ...right, sure: 'maybe' }],
    ['not reviewed', 1, /lost: sure, not reviewed/, { ...right, sure: 'new' }],
    ['not in the state', 1, /lost: sure, not reviewed/, { ...right, sure: null }],
    ['closed', 1, /lost: sure, closed/, { ...right, sure: { status: 'closed', mark: 'fit' } }],
    ['a close call marked maybe', 2, /a person settles: close, marked maybe/, { ...right, close: 'maybe' }],
    ['a close call skipped', 1, /lost: close, skipped/, { ...right, close: 'no' }],
    ['one bad run among good ones', 1, /lost: sure, marked maybe/, right, { ...right, sure: 'maybe' }, right],
  ]) {
    const [got, out] = score(...runs);
    assert.equal(got, code, name);
    assert.match(out, text, name);
  }
});
