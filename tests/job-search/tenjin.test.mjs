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
// the funds watch the steps tell the agent to start in the background
const watchOf = (steps) => /start `(.+?)` \(a read-only watch for the funds\)/.exec(steps)[1];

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
      const unfunded = money.installInfo({ features: ['sources'], status: 'unfunded', platform: 'darwin' });
      assert.equal(unfunded.command, `${want} fund 10`, installed.join(' and '));
      assert.equal(watchOf(unfunded.steps), `${want} balance --wait`, installed.join(' and '));
    }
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

test('after the installer, the fund step and the funds watch run the CLI it left: eververb, tenjin, both, or neither', async () => {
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
  const { command, amount, steps } = money.installInfo({ features: ['sources'], status: 'outdated', platform: 'darwin' });
  const fresh = money.installInfo({ features: ['sources'], status: 'missing', platform: 'darwin' });
  const run = (cmd) => {
    fs.rmSync(log, { force: true });
    const r = spawnSync('/bin/sh', ['-c', cmd], { env: { PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8' });
    return { r, lines: fs.readFileSync(log, 'utf8').trim().split('\n') };
  };
  for (const [left, want] of [[['eververb'], 'eververb'], [['tenjin'], 'tenjin'], [['eververb', 'tenjin'], 'eververb'], [[], null]]) {
    // tenjin is installed before every refresh; the installer replaces it with what it leaves
    stubCli(bin, 'tenjin', log);
    fs.writeFileSync(path.join(dir, 'installer.sh'), `echo "installer $*" >> "${log}"\nrm -f "${bin}/tenjin"\n${left.map((n) => `cp "${store}/${n}" "${bin}/${n}"`).join('\n')}\n`);
    const { r, lines } = run(`${command} && ${watchOf(steps)}`);
    const label = left.join(' and ') || 'neither';
    assert.equal(lines[0], 'installer --refresh --yes', label);
    if (want) {
      assert.equal(r.status, 0, `${label}: ${r.stderr}`);
      assert.deepEqual(lines.slice(1), [`${want} fund ${amount}`, `${want} balance --wait`], label);
    } else {
      assert.notEqual(r.status, 0, 'neither: the fund step fails as a missing command, as before');
      assert.deepEqual(lines.slice(1), [], 'neither: nothing else ran');
    }
    // a fresh install: the installer is the install, then the watch runs what it left
    const f = run(`${fresh.command} && ${watchOf(fresh.steps)}`);
    assert.match(f.lines[0], /^installer .*--fund \d+/, `fresh, ${label}`);
    if (want) assert.deepEqual(f.lines.slice(1), [`${want} balance --wait`], `fresh, ${label}`);
    else assert.notEqual(f.r.status, 0, 'fresh, neither: the watch fails as a missing command');
    for (const n of ['eververb', 'tenjin']) fs.rmSync(path.join(bin, n), { force: true });
  }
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
