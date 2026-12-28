import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FIX, mkJob, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const paths = await import('../../skills/everjobs-start/scripts/lib/paths.mjs');
const seed = (jobs) => store.updateState((s) => { for (const j of jobs) s.jobs[j.key] = j; });

test('writes are atomic: no temp files linger, file is valid JSON, mode 0600', () => {
  store.updateState((s) => { s.chrome = 'x'; });
  const dir = paths.stateDir();
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock')), []);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).chrome, 'x');
  assert.equal(fs.statSync(path.join(dir, 'state.json')).mode & 0o777, 0o600);
});

test('unknown ops are refused and land nothing', () => {
  assert.throws(() => store.applyOps([{ op: 'contact', key: 'k', name: 'A', title: 'Engineer', sourceUrl: 'https://example.test/team', how: 'team page', cares: 'tools' }, { op: 'delete_everything' }]), /unknown op/);
  assert.equal(store.loadState().contacts.k, undefined);
  assert.throws(() => store.applyOps([{ op: 'signal', kind: 'x' }]), /unknown op/, 'the signal op is gone');
  assert.throws(() => store.applyOps([{ op: 'answer', label: 'a', value: '1' }]), /unknown op/, 'answers live in answers.json, not in ops');
});

test('every illegal transition is refused, every legal one lands', () => {
  const g = JSON.parse(fs.readFileSync(path.join(FIX, '..', '..', '..', 'skills', 'everjobs-start', 'graph.json'), 'utf8'));
  for (const from of g.statuses) {
    for (const to of g.statuses) {
      const j = mkJob({ status: from });
      seed([j]);
      const legal = g.transitions[from].includes(to);
      if (legal) { store.applyOps([{ op: 'transition', key: j.key, to }]); assert.equal(store.loadState().jobs[j.key].status, to); }
      else assert.throws(() => store.applyOps([{ op: 'transition', key: j.key, to }]), /illegal transition/, `${from} -> ${to}`);
    }
  }
});

test('a contact needs a source link; an approval must name the current sheet hash', () => {
  const j = mkJob({ sheet: { hash: 'abc', passed: false } });
  seed([j]);
  assert.throws(() => store.applyOps([{ op: 'contact', key: j.key, name: 'A', title: 'VP' }]), /source link/);
  assert.throws(() => store.applyOps([{ op: 'approve', key: j.key, sheetHash: 'zzz' }]), /current sheet hash/);
  assert.throws(() => store.applyOps([{ op: 'approve', key: j.key, sheetHash: 'abc' }]), /passed its check/);
  store.updateState((st) => { st.jobs[j.key].sheet.passed = true; });
  store.applyOps([{ op: 'approve', key: j.key, sheetHash: 'abc' }]);
  assert.equal(store.loadState().approvals[j.key].sheetHash, 'abc');
});

test('two processes writing 100 ops each land all 200', async () => {
  store.updateState((s) => { s.contacts = {}; });
  const writer = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'writer.mjs');
  const run = (tag) => new Promise((res, rej) => {
    const p = spawn(process.execPath, [writer, tag, '100'], { env: { ...process.env, HOME: home, TENJIN_SKILLS_DIR: process.env.TENJIN_SKILLS_DIR }, stdio: 'inherit' });
    p.on('exit', (c) => (c === 0 ? res() : rej(new Error(`writer exit ${c}`))));
  });
  await Promise.all([run('a'), run('b')]);
  assert.equal(store.loadState().contacts.writer.length, 200);
});

test('a write waits nearly a minute for a lock that another live process holds, and then lands', () => {
  // Helpers queue their writes on this lock. When a write gave up after 15 s, its work was lost. The clock here runs 5 s for each look at it.
  const lockFile = path.join(paths.stateDir(), 'state.lock');
  fs.writeFileSync(lockFile, String(process.pid));
  const { now } = Date;
  let waited = 0;
  Date.now = () => { waited += 5000; if (waited > 50_000) fs.rmSync(lockFile, { force: true }); return now() + waited; };
  try { store.updateState((s) => { s.chrome = 'waited'; }); } finally { Date.now = now; }
  assert.equal(store.loadState().chrome, 'waited');
});

test('a stale lock whose pid is gone is reclaimed', () => {
  fs.writeFileSync(path.join(paths.stateDir(), 'state.lock'), '999999');
  store.updateState((s) => { s.chrome = 'again'; });
  assert.equal(store.loadState().chrome, 'again');
});
