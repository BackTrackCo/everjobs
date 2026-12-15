import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const temp = await import('../../skills/everjobs-start/scripts/lib/tempdirs.mjs');
const J = (...a) => runJobs(home, a);

test('a review folder goes once its jobs are ranked, and a folder nobody read again goes after a day', () => {
  const j = mkJob({ status: 'new', hash: 'h1' });
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.jobs[j.key] = j; });
  const shown = J('review', 'show', j.key);
  assert.equal(shown.code, 0, shown.stdout);
  assert.ok(fs.existsSync(shown.json.file));
  const r = J('ops', JSON.stringify([{ op: 'rank', key: j.key, rev: 'h1', fit: 80, mark: 'fit', placeFit: 'yes', line: 'ok' }]));
  assert.equal(r.code, 0, r.stdout);
  assert.equal(fs.existsSync(shown.json.file), false, 'the review file is removed after the rank');
  assert.equal(fs.existsSync(path.dirname(shown.json.file)), false, 'and its folder');
  // an old folder is swept, a young one stays, and a folder of another name is never touched
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'job-search-posts-'));
  const young = fs.mkdtempSync(path.join(os.tmpdir(), 'job-search-check-'));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'unrelated-'));
  const longAgo = new Date(Date.now() - 3 * 86400000);
  fs.utimesSync(old, longAgo, longAgo);
  temp.sweepTemp();
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(young), true);
  assert.equal(fs.existsSync(other), true);
  fs.rmSync(young, { recursive: true, force: true });
  fs.rmSync(other, { recursive: true, force: true });
});

test('a group file is removed once review show has read it, and a file outside the skill\'s folders is never removed', () => {
  const j = mkJob({ status: 'new', hash: 'h2' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const dir = temp.makeTemp('check');
  const group = path.join(dir, 'group-1.json');
  fs.writeFileSync(group, JSON.stringify([j.key]));
  assert.equal(J('review', 'show', '--file', group).code, 0);
  assert.equal(fs.existsSync(group), false);
  assert.equal(fs.existsSync(dir), false, 'the empty folder goes too');
  const mine = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'unrelated-')), 'keys.json');
  fs.writeFileSync(mine, JSON.stringify([j.key]));
  assert.equal(J('review', 'show', '--file', mine).code, 0);
  assert.equal(fs.existsSync(mine), true, 'a file of the person\'s own stays');
  fs.rmSync(path.dirname(mine), { recursive: true, force: true });
});

test('a review file also goes when its last waiting job is skipped', () => {
  const a = mkJob({ status: 'new', hash: 'h3' });
  const b = mkJob({ status: 'new', hash: 'h4' });
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.jobs[a.key] = a; s.jobs[b.key] = b; });
  const shown = J('review', 'show', a.key, b.key);
  assert.equal(J('ops', JSON.stringify([{ op: 'rank', key: a.key, rev: 'h3', fit: 80, mark: 'fit', placeFit: 'yes', line: 'ok' }])).code, 0);
  assert.equal(fs.existsSync(shown.json.file), true, 'one job still waits');
  assert.equal(J('ops', JSON.stringify([{ op: 'transition', key: b.key, to: 'skipped', reason: 'not a job' }])).code, 0);
  assert.equal(fs.existsSync(shown.json.file), false);
});
