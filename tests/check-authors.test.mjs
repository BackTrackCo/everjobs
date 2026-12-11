import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { badEmails, badReason } from '../scripts/check-authors.mjs';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-authors.mjs');

test('machine addresses are bad: no domain, no dot, .local, localhost', () => {
  const bad = [
    'user@Some-MacBook.local',
    'user@hostname',
    'user@',
    'user',
    'user@box.localdomain',
    'user@localhost',
    'user@app.localhost',
    'user@LOCALHOST',
    'user@Mac.LOCAL',
  ];
  for (const e of bad) assert.notEqual(badReason(e), null, `${e} should be bad`);
  assert.deepEqual(badEmails(bad), bad);
});

test('GitHub noreply and normal domains pass', () => {
  const good = [
    '20358261+A1igator@users.noreply.github.com',
    'noreply@anthropic.com',
    'dev@example.co.uk',
    'someone@localhost.example.com',
    'someone@locals.example.org',
    'a@b.io',
  ];
  for (const e of good) assert.equal(badReason(e), null, `${e} should pass`);
  assert.deepEqual(badEmails(good), []);
});

test('badEmails keeps only the bad ones, trimmed, in input order', () => {
  assert.deepEqual(
    badEmails(['  noreply@anthropic.com ', 'x@Box.local', '', 'y@host']),
    ['x@Box.local', '', 'y@host'],
  );
});

test('CLI exits 0 on clean input and names each bad address with exit 1', () => {
  const ok = spawnSync(process.execPath, [script], {
    input: '20358261+A1igator@users.noreply.github.com\nnoreply@anthropic.com\n',
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);

  const fail = spawnSync(process.execPath, [script], {
    input: 'noreply@anthropic.com\nuser@Some-MacBook.local\nuser@hostname\n',
    encoding: 'utf8',
  });
  assert.equal(fail.status, 1);
  assert.match(fail.stderr, /user@Some-MacBook\.local/);
  assert.match(fail.stderr, /user@hostname/);
  assert.doesNotMatch(fail.stderr, /noreply@anthropic\.com/);
});

test('CLI fails on an empty line between two good addresses', () => {
  const r = spawnSync(process.execPath, [script], {
    input: 'noreply@anthropic.com\n\n20358261+A1igator@users.noreply.github.com\n',
    encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /empty line/);
});

test('CLI with no input exits 0', () => {
  const r = spawnSync(process.execPath, [script], { input: '', encoding: 'utf8' });
  assert.equal(r.status, 0);
});
