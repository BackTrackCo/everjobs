import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const t = await import('../../skills/everjobs-start/scripts/lib/tenjin.mjs');

const fakeRun = (script) => {
  const calls = [];
  const run = (cmd, args) => {
    calls.push(args.join(' '));
    const hit = script.find(([k]) => args.join(' ') === k);
    return hit ? hit[1](calls) : { code: 1, stdout: '' };
  };
  run.calls = calls;
  return run;
};
const json = (data) => ({ code: 0, stdout: JSON.stringify({ schemaVersion: 1, ok: true, data }) });

test('a CLI whose install help lacks --fund is outdated whatever its version; one that lists it, or whose help does not answer, is present', () => {
  const v = (help) => t.checkTenjin({ bin: '/x/tenjin', run: fakeRun([['--version', () => ({ code: 0, stdout: '0.1.0-alpha.36' })], ...(help ? [['install --help', () => help]] : [])]) });
  assert.equal(v({ code: 0, stdout: 'Usage: tenjin install [options]\n  --yes\n  --refresh' }).status, 'outdated');
  assert.equal(v({ code: 0, stdout: 'Usage: tenjin install [options]\n  --fund <usd>  the amount' }).status, 'present');
  assert.equal(v(null).status, 'present', 'no answer is no evidence');
});

test('versions compare, alpha builds included', () => {
  assert.ok(t.compareVersions('0.1.0-alpha.36', '0.1.0-alpha.35') > 0);
  assert.ok(t.compareVersions('0.1.0-alpha.9', '0.1.0-alpha.35') < 0);
  assert.ok(t.compareVersions('0.1.0', '0.1.0-alpha.99') > 0);
  assert.equal(t.compareVersions('0.1.0-alpha.35', '0.1.0-alpha.35'), 0);
});

test('the Tenjin check answers missing, outdated or present', () => {
  assert.equal(t.checkTenjin({ bin: null }).status, 'missing');
  assert.equal(t.checkTenjin({ bin: '/x/tenjin', run: fakeRun([['--version', () => ({ code: 0, stdout: 'tenjin 0.1.0-alpha.30\n' })]]) }).status, 'outdated');
  assert.equal(t.checkTenjin({ bin: '/x/tenjin', run: fakeRun([['--version', () => ({ code: 0, stdout: '0.1.0-alpha.35' })]]) }).status, 'present');
  assert.equal(t.checkTenjin({ bin: '/x/tenjin', run: fakeRun([['--version', () => ({ code: 0, stdout: '0.2.0' })]]) }).status, 'present');
  assert.equal(t.checkTenjin({ bin: '/x/tenjin', run: fakeRun([]) }).status, 'missing');
});

test('findTenjin looks on PATH, then in ~/.local/bin', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tj-'));
  assert.equal(t.findTenjin({ env: { PATH: '' }, home }), null);
  fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(home, '.local', 'bin', 'tenjin'), '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(t.findTenjin({ env: { PATH: '' }, home }), path.join(home, '.local', 'bin', 'tenjin'));
});

// ---- eververb or tenjin, whichever is installed -----------------------------------------------------------------------------------
// tenjin-cli moves itself to the eververb package, which has no `tenjin` command. Stub CLIs only: each logs its own name and arguments,
// says it is a release with --fund, and holds the given balance (none by default: unfunded). Nothing here runs the real CLI.
const stubCli = (dir, name, log, usd = 0) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\ncase "$1" in --version) echo "0.1.0";; install) echo "  --fund <usd>";; balance) echo '{"ok":true,"data":{"balance":{"atomic":"${Math.round(usd * 1e6)}","usd":"${usd}"}}}';; esac\n`, { mode: 0o755 });
};
const names = (log) => (fs.existsSync(log) ? [...new Set(fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' ')[0]))] : []);

test('findTenjin takes eververb when it is installed, else tenjin; PATH comes before ~/.local/bin for both names', () => {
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
  assert.equal(find(), path.join(bin, 'tenjin'), 'tenjin on PATH comes before eververb in a ~/.local/bin that is not on PATH');
  assert.equal(t.cliName(find()), 'tenjin', 'so the printed command names one the shell can run');
  const later = path.join(dir, 'later');
  stubCli(later, 'eververb', log);
  assert.equal(t.findTenjin({ env: { PATH: [bin, later].join(path.delimiter) }, home: dir }), path.join(later, 'eververb'), 'on PATH, eververb in a later entry comes before tenjin in an earlier one');
  fs.rmSync(path.join(bin, 'tenjin'));
  assert.equal(find(), path.join(local, 'eververb'), 'neither on PATH: ~/.local/bin');
  stubCli(local, 'tenjin', log);
  assert.equal(find(), path.join(local, 'eververb'), 'neither on PATH: eververb in ~/.local/bin comes before tenjin there');
  assert.equal(t.cliName(null), 'tenjin', 'no CLI: commands read as before');
});

test('the commands Job Search prints name the CLI that is installed', async () => {
  const money = await import('../../skills/everjobs-start/scripts/lib/money.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tj-'));
  const saved = process.env.PATH;
  try {
    for (const [installed, want] of [[['eververb'], 'eververb'], [['tenjin'], 'tenjin'], [['eververb', 'tenjin'], 'eververb']]) {
      const bin = path.join(dir, installed.join('-'));
      for (const n of installed) stubCli(bin, n, path.join(dir, 'log'));
      process.env.PATH = bin;
      assert.equal(money.budgetCommand(4), `${want} config set sessionBudget 4`, installed.join(' and '));
      assert.equal(money.perCallCommand(2), `${want} config set maxAutoSpend 2`, installed.join(' and '));
      assert.equal(money.installInfo({ features: ['sources'], status: 'unfunded', platform: 'darwin' }).command, `${want} fund 5`, installed.join(' and '));
    }
    // eververb only in a ~/.local/bin that is not on PATH, tenjin on PATH: the commands name tenjin, the one the shell can run by name
    const local = path.join(home, '.local', 'bin');
    stubCli(local, 'eververb', path.join(dir, 'log'));
    process.env.PATH = path.join(dir, 'tenjin');
    assert.equal(money.budgetCommand(4), 'tenjin config set sessionBudget 4');
    assert.equal(money.installInfo({ features: ['sources'], status: 'unfunded', platform: 'darwin' }).command, 'tenjin fund 5');
    fs.rmSync(local, { recursive: true, force: true });
  } finally {
    process.env.PATH = saved;
  }
});

test('the runway ask on J tenjin names the installed CLI in its fund command', async () => {
  const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const local = path.join(home, '.local', 'bin');
  for (const [installed, want] of [[['eververb'], 'eververb'], [['tenjin'], 'tenjin'], [['eververb', 'tenjin'], 'eververb']]) {
    fs.rmSync(local, { recursive: true, force: true });
    for (const n of installed) stubCli(local, n, path.join(home, 'runway-log'), 0.05);
    store.updateState((s) => { for (const k of ['money', 'contactsPlan', 'writing']) delete s[k]; Object.assign(s, store.emptyState(), { tenjin: { status: 'ready' }, money: { answer: 'pick', features: ['sources'] } }); });
    runJobs(home, ['profile', 'set', JSON.stringify({ frequency: 'daily' })]);
    const r = runJobs(home, ['tenjin']).json;
    const label = installed.join(' and ');
    assert.deepEqual([r.status, r.kind], ['ready', 'runway'], label);
    assert.ok(r.install.amount > 0, label);
    assert.equal(r.install.command, `${want} fund ${r.install.amount}`, label);
  }
  fs.rmSync(local, { recursive: true, force: true });
});

test('J tenjin reads the installed CLI and J money pick prints its fund command: eververb, tenjin, both, or neither', () => {
  for (const [installed, want] of [[['eververb'], 'eververb'], [['tenjin'], 'tenjin'], [['eververb', 'tenjin'], 'eververb'], [[], null]]) {
    const local = path.join(home, '.local', 'bin');
    fs.rmSync(local, { recursive: true, force: true });
    const log = path.join(home, `log-${installed.join('-') || 'none'}`);
    for (const n of installed) stubCli(local, n, log);
    const label = installed.join(' and ') || 'neither';
    const st = runJobs(home, ['tenjin']);
    assert.equal(st.code, 0, st.stdout + st.stderr);
    assert.equal(st.json.status, want ? 'unfunded' : 'missing', label);
    const pick = runJobs(home, ['money', 'pick', 'sources']).json;
    if (want) assert.equal(pick.install.command, `${want} fund ${pick.amount}`, label);
    else assert.match(pick.install.command, /^curl -fsSL https:\/\/tenjin\.sh\/install\.sh \| sh -s -- .*--fund \d+/, 'neither: the installer, as before');
    assert.deepEqual(names(log), want ? [want] : [], `${label}: only ${want || 'no CLI'} ran`);
  }
  fs.rmSync(path.join(home, '.local', 'bin'), { recursive: true, force: true });
});

test('after a refresh, the fund step runs the CLI the installer left: eververb, tenjin, both, or neither', async () => {
  const money = await import('../../skills/everjobs-start/scripts/lib/money.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tj-'));
  const bin = path.join(dir, 'bin');
  const store = path.join(dir, 'store');
  const log = path.join(dir, 'log');
  stubCli(store, 'eververb', log);
  stubCli(store, 'tenjin', log);
  // a stand-in for curl serves an installer that leaves the given CLIs in bin, as tenjin.sh does (eververb from the release on): no network
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/sh\ncat "${dir}/installer.sh"\n`, { mode: 0o755 });
  const { command, amount } = money.installInfo({ features: ['sources'], status: 'outdated', platform: 'darwin' });
  for (const [left, want] of [[['eververb'], 'eververb'], [['tenjin'], 'tenjin'], [['eververb', 'tenjin'], 'eververb'], [[], null]]) {
    fs.rmSync(log, { force: true });
    // tenjin is installed before every refresh; the installer replaces it with what it leaves
    stubCli(bin, 'tenjin', log);
    fs.writeFileSync(path.join(dir, 'installer.sh'), `echo "installer $*" >> "${log}"\nrm -f "${bin}/tenjin"\n${left.map((n) => `cp "${store}/${n}" "${bin}/${n}"`).join('\n')}\n`);
    const r = spawnSync('/bin/sh', ['-c', command], { env: { PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8' });
    const label = left.join(' and ') || 'neither';
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
    assert.equal(lines[0], 'installer --refresh --yes', label);
    if (want) {
      assert.equal(r.status, 0, `${label}: ${r.stderr}`);
      assert.deepEqual(lines.slice(1), [`${want} fund ${amount}`], label);
    } else {
      assert.notEqual(r.status, 0, 'neither: the fund step fails as a missing command, as before');
      assert.deepEqual(lines.slice(1), [], 'neither: nothing else ran');
    }
    for (const n of ['eververb', 'tenjin']) fs.rmSync(path.join(bin, n), { force: true });
  }
  // eververb left only in a ~/.local/bin that is not on PATH, tenjin still on PATH: the fund step runs tenjin, as findTenjin picks it
  fs.rmSync(log, { force: true });
  stubCli(bin, 'tenjin', log);
  const local = path.join(dir, '.local', 'bin');
  fs.writeFileSync(path.join(dir, 'installer.sh'), `echo "installer $*" >> "${log}"\nmkdir -p "${local}"\ncp "${store}/eververb" "${local}/eververb"\n`);
  const off = spawnSync('/bin/sh', ['-c', command], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir }, encoding: 'utf8' });
  assert.equal(off.status, 0, off.stderr);
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['installer --refresh --yes', `tenjin fund ${amount}`]);
  assert.equal(t.findTenjin({ env: { PATH: `${bin}:/usr/bin:/bin` }, home: dir }), path.join(bin, 'tenjin'), 'the same pick as the printed commands');
  // PowerShell picks the name the same way when the command runs (not run here: no PowerShell on the test machines)
  assert.match(money.installInfo({ features: ['sources'], status: 'outdated', platform: 'win32' }).command, /install\.ps1\)\)\) --refresh --yes && & \$\(if \(Get-Command eververb -ErrorAction SilentlyContinue\) \{ 'eververb' \} else \{ 'tenjin' \}\) fund \d+$/);
});

const balance = (atomic, usd) => ({ code: 0, stdout: JSON.stringify({ schemaVersion: 1, command: 'balance', ok: true, data: { address: '0x0', balance: { atomic: String(atomic), usd }, low: false } }) });

test('the hint state: missing, outdated, unfunded or ready', () => {
  const run = (version, bal) => fakeRun([['--version', () => ({ code: 0, stdout: version })], ['balance --json', () => bal]]);
  assert.equal(t.hintState({ bin: null }).status, 'missing');
  assert.equal(t.hintState({ bin: '/x/tenjin', run: run('0.1.0-alpha.30', balance(5000000, '$5.00')) }).status, 'outdated');
  assert.equal(t.hintState({ bin: '/x/tenjin', run: run('0.1.0-alpha.35', balance(0, '$0.00')) }).status, 'unfunded');
  assert.equal(t.hintState({ bin: '/x/tenjin', run: run('0.1.0-alpha.35', balance(5000000, '$5.00')) }).status, 'ready');
  assert.equal(t.hintState({ bin: '/x/tenjin', run: run('0.1.0-alpha.110', balance(1, '$0.000001')) }).status, 'ready', 'a later build prints the same shape');
});

test('the balance is read in both known shapes, and an unreadable one is not called unfunded', () => {
  const r = (out) => t.readBalance({ bin: '/x/tenjin', run: () => ({ code: 0, stdout: out }) });
  assert.equal(r(JSON.stringify({ ok: true, data: { balance: { atomic: '0', usd: '$0.00' } } })).atomic, 0n);
  assert.equal(r(JSON.stringify({ ok: true, data: { balance: { usd: '$2.50' } } })).atomic, 2500000n);
  assert.equal(r('not json').ok, false);
  assert.equal(t.hintState({ bin: '/x/tenjin', run: fakeRun([['--version', () => ({ code: 0, stdout: '0.1.0-alpha.35' })]]) }).status, 'ready');
});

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
