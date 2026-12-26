import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const EVALS = path.join(import.meta.dirname, '..', 'evals');
const GOT = { strong: { status: 'reviewed', mark: 'fit' }, maybe: { status: 'reviewed', mark: 'possible' }, no: { status: 'skipped' }, new: { status: 'new' } };

// Scores made-up results with the scorer in `evals`. Each run gives the pile of each posting by id; a posting left out is not in the state.
function score(evals, person, ...runs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'score-'));
  const url = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(evals, 'data', 'jobs.json'), 'utf8')).map((j) => [j.id, j.url]));
  const files = runs.map((piles, i) => {
    const jobs = Object.fromEntries(Object.entries(piles).map(([id, p]) => [url[id], typeof p === 'string' ? GOT[p] : p]));
    fs.writeFileSync(path.join(dir, `${i}.json`), JSON.stringify({ jobs }));
    return path.join(dir, `${i}.json`);
  });
  const r = spawnSync(process.execPath, [path.join(evals, 'score.mjs'), person, ...files], { encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true });
  assert.equal(r.stderr, '');
  return { code: r.status, text: r.stdout, runs: r.stdout.split(/^(?=run \d+: )/m) };
}

// A made-up key: the scorer reads the data folder beside it.
const made = fs.mkdtempSync(path.join(os.tmpdir(), 'score-key-'));
test.after(() => fs.rmSync(made, { recursive: true }));
const KEY = { sure: { pile: 'strong', by: 'person' }, close: { pile: 'strong', by: 'models', also: 'maybe' }, doubt: { pile: 'maybe', by: 'person' }, bad: { pile: 'no', by: 'models' } };
fs.mkdirSync(path.join(made, 'data'));
fs.copyFileSync(path.join(EVALS, 'score.mjs'), path.join(made, 'score.mjs'));
fs.writeFileSync(path.join(made, 'data', 'labels.json'), JSON.stringify({ sam: KEY }));
fs.writeFileSync(path.join(made, 'data', 'jobs.json'), JSON.stringify(Object.keys(KEY).map((id) => ({ id, url: `https://jobs.test/${id}` }))));
const RIGHT = { sure: 'strong', close: 'strong', doubt: 'maybe', bad: 'no' };

test('a run that finds every strong job passes, and another mistake still shows in the total', () => {
  const good = score(made, 'sam', RIGHT);
  assert.equal(good.code, 0);
  assert.match(good.text, /4\/4 right/);
  assert.match(good.text, /strong jobs: 2 of 2 found\n/);
  const other = score(made, 'sam', { ...RIGHT, doubt: 'no', bad: 'strong' });
  assert.equal(other.code, 0);
  assert.match(other.text, /2\/4 right; strong but not strong: bad;/);
  assert.match(other.text, /doubt: wrong in 1 of 1; key maybe/);
});

test('a strong job that is skipped, marked maybe, never reached or closed is lost, and the run fails', () => {
  const lost = { 'skipped (too senior)': { ...GOT.no, skipReason: 'too senior' }, 'marked maybe (one doubt)': { ...GOT.maybe, fitLine: 'one doubt' }, 'not reviewed': 'new', closed: { status: 'closed', mark: 'fit' } };
  for (const [words, got] of Object.entries(lost)) {
    const r = score(made, 'sam', { ...RIGHT, sure: got });
    assert.equal(r.code, 1, words);
    assert.ok(r.text.includes('strong jobs: 1 of 2 found. FAIL: 1 lost\n') && r.text.includes(`lost: sure, ${words}\n`), r.text);
  }
  const { sure, ...without } = RIGHT;
  assert.match(score(made, 'sam', without).text, /lost: sure, not reviewed/);
});

test('a close call marked maybe is left to a person; skipped, it is lost', () => {
  const open = score(made, 'sam', { ...RIGHT, close: 'maybe' });
  assert.equal(open.code, 2);
  assert.match(open.text, /4\/4 right/);
  assert.match(open.text, /strong jobs: 1 of 2 found\. Not settled\n +a person settles: close, marked maybe/);
  assert.doesNotMatch(open.text, /FAIL|lost/);
  const skipped = score(made, 'sam', { ...RIGHT, close: 'no' });
  assert.equal(skipped.code, 1);
  assert.match(skipped.text, /lost: close, skipped/);
});

test('one bad run among good ones fails, and the text says which', () => {
  const r = score(made, 'sam', RIGHT, { ...RIGHT, sure: 'maybe' }, { ...RIGHT, close: 'maybe' });
  assert.equal(r.code, 1);
  assert.deepEqual(r.runs.filter((x) => x).map((x) => [/FAIL/.test(x), /Not settled/.test(x)]), [[false, false], [true, false], [false, true]]);
});

// The two results that used to look good, on the real key. The labels are read here, so a label that a person settles keeps this true.
test('on the real key: the key passes, skipping everything fails, and marking every strong job maybe never passes', () => {
  const { about, ...key } = JSON.parse(fs.readFileSync(path.join(EVALS, 'data', 'labels.json'), 'utf8'));
  const demoted = [];
  for (const [person, labels] of Object.entries(key)) {
    const run = (pile) => score(EVALS, person, Object.fromEntries(Object.entries(labels).map(([id, l]) => [id, pile(l)])));
    const strong = Object.entries(labels).filter(([, l]) => l.pile === 'strong');
    const sure = strong.filter(([, l]) => l.also !== 'maybe').map(([id]) => id);
    assert.equal(run((l) => l.pile).code, 0, person);
    const none = run(() => 'no');
    assert.equal(none.code, 1, person);
    for (const [id] of strong) assert.ok(none.text.includes(`lost: ${id}, skipped`), id);
    const down = run((l) => (l.pile === 'strong' ? 'maybe' : l.pile));
    assert.equal(down.code, sure.length ? 1 : 2, person);
    for (const [id] of strong) assert.ok(down.text.includes(`${sure.includes(id) ? 'lost' : 'a person settles'}: ${id}, marked maybe`), id);
    demoted.push(down.code);
  }
  assert.ok(demoted.includes(1));
});
