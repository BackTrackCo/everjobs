import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const money = await import('../../skills/everjobs-start/scripts/lib/money.mjs');

// A fake tenjin under the temporary HOME that logs every call.
const bin = path.join(home, '.local', 'bin');
fs.mkdirSync(bin, { recursive: true });
const verFile = path.join(home, 'version.txt');
const log = path.join(home, 'calls.log');
fs.writeFileSync(path.join(bin, 'tenjin'), `#!/bin/sh
echo "$@" >> "${log}"
case "$*" in
  "--version") cat "${verFile}" ;;
  "install --help") echo "--fund <usd>" ;;
  "balance --json") printf '{"schemaVersion":1,"command":"balance","ok":true,"data":{"balance":{"atomic":"5000000","usd":"$5"}}}\\n' ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
`, { mode: 0o755 });
const seed = (status, version) => {
  fs.rmSync(log, { force: true });
  fs.writeFileSync(verFile, version);
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.tenjin = { ...s.tenjin, status }; });
};

test('the install and refresh lines carry no --no-router: the install leaves the router on', () => {
  for (const platform of ['darwin', 'win32']) {
    assert.doesNotMatch(money.installCommand(5, 3, platform), /--no-router/);
    assert.doesNotMatch(money.refreshCommand(platform), /--no-router/);
  }
});

test('no J tenjin output carries a config command, on any path, attended or unattended', () => {
  for (const [status, version] of [['missing', '0.1.0-alpha.38'], ['outdated', '0.1.0-alpha.38'], ['outdated', '0.1.0-alpha.37'], ['ready', '0.1.0-alpha.38'], ['unfunded', '0.1.0-alpha.38'], ['ready', '0.1.0-alpha.99']]) {
    for (const args of [['tenjin'], ['tenjin', '--unattended']]) {
      for (const mine of [false, true]) {
        seed(status, version);
        if (mine) store.updateState((s) => { s.tenjin.installedBySkill = '2026-12-01T00:00:00.000Z'; });
        const r = runJobs(home, args);
        assert.equal(r.code, 0);
        assert.ok(!/router\.enabled|config set|offersOff|offers-done/.test(r.stdout), `${status} ${version} ${args.join(' ')} ${mine}`);
      }
    }
  }
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  assert.ok(!/config set/.test(calls), 'the script runs no config set');
});
