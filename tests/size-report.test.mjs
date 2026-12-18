import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'size-report.mjs');

test('the size report counts doc characters, code and test lines and J commands on both refs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'size-report-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: dir, encoding: 'utf8' });
  const write = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  const jobs = (names) => `const x = {\n  async other() {},\n};\nconst commands = {\n${names.map((n) => `  async ${n}() {\n    return 1;\n  },`).join('\n')}\n};\n`;
  git('init', '-q');
  write('skills/everjobs-start/SKILL.md', 'abc\n');
  write('skills/everjobs-start/scripts/jobs.mjs', jobs(['start', "'write-prompt'"]));
  write('tests/a.test.mjs', 'x\ny\n');
  write('README.md', 'not under skills\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  write('skills/everjobs-start/SKILL.md', 'abcé\n');
  write('skills/everjobs-start/scripts/jobs.mjs', jobs(['start', "'write-prompt'", 'stop']));
  write('hooks/h.mjs', 'x\n');
  fs.rmSync(path.join(dir, 'tests', 'a.test.mjs'));
  git('add', '-A');
  git('commit', '-q', '-m', 'head');
  const out = execFileSync(process.execPath, [SCRIPT, 'HEAD^', 'HEAD'], { cwd: dir, encoding: 'utf8' });
  const row = (label) => out.split('\n').find((l) => l.startsWith(`| ${label}`)).split('|').slice(2, 5).map((c) => c.trim());
  assert.deepEqual(row('Docs'), ['4', '5', '+1'], 'characters, not bytes');
  assert.deepEqual(row('Code'), ['11', '15', '+4'], 'hooks count as code');
  assert.deepEqual(row('Tests'), ['2', '0', '-2']);
  assert.deepEqual(row('`J` commands'), ['2', '3', '+1'], 'only the methods of the commands object');
  fs.rmSync(dir, { recursive: true, force: true });
});
