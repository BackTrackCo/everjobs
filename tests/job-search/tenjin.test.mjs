import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const t = await import('../../skills/everjobs-start/scripts/lib/tenjin.mjs');

// ---- eververb or tenjin, whichever is installed -----------------------------------------------------------------------------------
// tenjin-cli moves itself to the eververb package, which has no `tenjin` command. Stub CLIs only: each logs its own name and arguments,
// says it is a release with --fund, and holds the given balance (none by default: unfunded). Nothing here runs the real CLI.
const stubCli = (dir, name, log, usd = 0) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\ncase "$1" in --version) echo "0.1.0";; install) echo "  --fund <usd>";; balance) echo '{"ok":true,"data":{"balance":{"atomic":"${Math.round(usd * 1e6)}","usd":"${usd}"}}}';; esac\n`, { mode: 0o755 });
};

test('findTenjin takes eververb when it is installed, else tenjin; eververb anywhere comes before tenjin on PATH', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tj-'));
  const bin = path.join(dir, 'bin');
  const local = path.join(dir, '.local', 'bin');
  const log = path.join(dir, 'log');
  const find = () => t.findTenjin({ env: { PATH: bin }, home: dir });
  assert.equal(find(), null, 'neither');
  assert.equal(t.checkTenjin({ bin: find() }).status, 'missing', 'neither is the not-installed path');
  stubCli(bin, 'tenjin', log);
  assert.equal(find(), path.join(bin, 'tenjin'), 'only tenjin');
  assert.equal(t.cliName(find()), 'tenjin');
  stubCli(bin, 'eververb', log);
  assert.equal(find(), path.join(bin, 'eververb'), 'both: eververb');
  assert.equal(t.cliName(find()), 'eververb');
  fs.rmSync(path.join(bin, 'tenjin'));
  assert.equal(find(), path.join(bin, 'eververb'), 'only eververb');
  fs.rmSync(path.join(bin, 'eververb'));
  stubCli(bin, 'tenjin', log);
  stubCli(local, 'eververb', log);
  assert.equal(find(), path.join(local, 'eververb'), 'eververb in ~/.local/bin comes before tenjin on PATH');
  assert.equal(t.cliName(null), 'tenjin', 'no CLI: commands read as before');
});

const balance = (atomic, usd) => ({ code: 0, stdout: JSON.stringify({ schemaVersion: 1, command: 'balance', ok: true, data: { address: '0x0', balance: { atomic: String(atomic), usd }, low: false } }) });

test('the skill reads Tenjin with --version, balance --json and config get sessionBudget --json only, and runs nothing that changes a setting', () => {
  const calls = [];
  const run = (cmd, args) => { calls.push(args.join(' ')); return args[0] === '--version' ? { code: 0, stdout: '0.1.0-alpha.35' } : args[0] === 'install' ? { code: 0, stdout: '--fund <usd>' } : balance(1, '$0.000001'); };
  t.hintState({ bin: '/x/tenjin', run });
  assert.deepEqual(calls, ['--version', 'install --help', 'balance --json']);
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'scripts', 'lib', 'tenjin.mjs'), 'utf8');
  const cmds = [...src.matchAll(/run\(bin, \[([^\]]*)\]/g)].map((m) => m[1].replace(/['\s]/g, ''));
  assert.deepEqual(cmds.sort(), ['--version', 'balance,--json', 'config,get,key,--json', 'install,--help'].sort());
  assert.doesNotMatch(src, /config set|'set'|subagents|deepseek/i);
  assert.doesNotMatch(src, /'install'(?!, '--help')/, 'only the help of install is read');
});
