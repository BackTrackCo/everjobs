import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { movePin } from '../../scripts/pin-catalog.mjs';
import { ROOT } from './helpers/env.mjs';

const OLD = '2aa0d629da758c802dd372097b863c47588035e1';
const NEW = 'b6edbe0e47b9f0a1d8b6c3f9f0a1b2c3d4e5f6a7';
const catalog = (extra = {}) => JSON.stringify({ name: 'eververb', plugins: [{ name: 'everjobs', source: { source: 'github', repo: 'BackTrackCo/everjobs', sha: OLD }, description: 'd', ...extra }, { name: 'other', source: { source: 'github', repo: 'a/b', sha: OLD } }], metadata: { description: 'x' } }, null, 2) + '\n';

test('the pin moves for everjobs only, and the rest of the catalog stays as it was', () => {
  const r = movePin(catalog(), NEW);
  assert.deepEqual([r.changed, r.old], [true, OLD]);
  const next = JSON.parse(r.text);
  assert.equal(next.plugins[0].source.sha, NEW);
  assert.equal(next.plugins[1].source.sha, OLD);
  assert.equal(r.text, catalog().replace(OLD, NEW), 'same layout, one value changed');
});

test('the same pin is unchanged, and a bad sha or a missing entry is an error', () => {
  assert.equal(movePin(catalog(), OLD).changed, false);
  assert.throws(() => movePin(catalog(), 'main'), /40 hex/);
  assert.throws(() => movePin(catalog(), NEW.toUpperCase()), /40 hex/);
  assert.throws(() => movePin(JSON.stringify({ plugins: [] }), NEW), /no everjobs entry/);
  assert.throws(() => movePin(catalog().replace('BackTrackCo/everjobs', 'someone/else'), NEW), /no everjobs entry/);
});

test('the script edits a file and prints the old and the new sha', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pin-')), 'marketplace.json');
  fs.writeFileSync(f, catalog());
  const run = () => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pin-catalog.mjs'), f, NEW], { encoding: 'utf8' });
  assert.equal(run().stdout.trim(), `${OLD} ${NEW}`);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).plugins[0].source.sha, NEW);
  assert.equal(run().stdout.trim(), 'unchanged');
});

test('the workflow does nothing without its credential, writes only the pin branch, and reads no untrusted text', () => {
  const y = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release-pin.yml'), 'utf8');
  assert.match(y, /workflow_run:\s+workflows: \[Test\]\s+types: \[completed\]\s+branches: \[main\]/);
  assert.match(y, /conclusion == 'success'/);
  assert.match(y, /if \[ -z "\$CATALOG_PIN_TOKEN" \]/);
  assert.match(y, /steps\.gate\.outputs\.go == 'true'/);
  assert.match(y, /push --force origin everjobs-pin/);
  const jobEnv = y.slice(y.indexOf('    env:'), y.indexOf('    steps:'));
  assert.doesNotMatch(jobEnv, /CATALOG_PIN_TOKEN/, 'the token is in the env of the steps that use it, not of the job');
  assert.doesNotMatch(y, /pr merge|--auto|gh pr review|approve/);
  assert.doesNotMatch(y, /\$\{\{ github\.event\.(?!workflow_run\.(head_sha|html_url|conclusion|event))/);
  assert.doesNotMatch(y, /head_commit|head_branch|pull_request\./);
});
