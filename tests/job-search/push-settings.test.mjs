import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const { pushSettings } = await import(`${S}pushsettings.mjs`);

// Every test reads fixture files in a temporary folder, never the real config of the machine that runs the tests.
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-config-'));
const put = (d, rel, v) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), typeof v === 'string' ? v : JSON.stringify(v)); };
const IN = 'inputNeededNotifEnabled';
const AG = 'agentPushNotifEnabled';

test('the reader returns only the two keys, never writes or copies a file, and never prints another key', () => {
  const d = dir();
  const secret = 'TOKEN-should-never-appear';
  put(d, '.claude.json', { [IN]: true, [AG]: true, apiKey: secret, oauthAccount: { emailAddress: 'someone@x.test' } });
  put(d, 'settings.json', { env: { SECRET: secret } });
  const before = fs.readdirSync(d).map((f) => [f, fs.statSync(path.join(d, f)).mtimeMs, fs.readFileSync(path.join(d, f), 'utf8')]);
  const logs = [];
  const orig = [console.log, console.error, process.stdout.write, process.stderr.write];
  console.log = (...a) => logs.push(a.join(' ')); console.error = console.log;
  process.stdout.write = (c) => { logs.push(String(c)); return true; }; process.stderr.write = process.stdout.write;
  let r;
  try { r = pushSettings({ env: { CLAUDE_CONFIG_DIR: d } }); } finally { [console.log, console.error, process.stdout.write, process.stderr.write] = orig; }
  assert.deepEqual(Object.keys(r).sort(), ['agent', 'input']);
  assert.equal(JSON.stringify(r).includes(secret), false);
  assert.equal(logs.join('').includes(secret), false, 'nothing is printed');
  assert.deepEqual(fs.readdirSync(d).map((f) => [f, fs.statSync(path.join(d, f)).mtimeMs, fs.readFileSync(path.join(d, f), 'utf8')]), before, 'no file was written');
  assert.equal(fs.readdirSync(d).length, 2, 'no copy was made');
});
