// Prints the size of the skill on two git refs as a Markdown table, for the PR comment of .github/workflows/size.yml.
// A number to see, not a gate. Usage: node scripts/size-report.mjs <base-ref> [head-ref]
import { execFileSync } from 'node:child_process';

const [base, head = 'HEAD'] = process.argv.slice(2);
if (!base) {
  console.error('usage: node scripts/size-report.mjs <base-ref> [head-ref]');
  process.exit(2);
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
const SKILL = 'skills/everjobs-start';

const lines = (text) => (text.match(/\n/g) || []).length + (text && !text.endsWith('\n') ? 1 : 0);
// The J commands: one row of the tables in INTERFACE.md each, counted by their first word. A ref from before the rewrite of the skill has
// none, and there every command is one method of the `commands` object in jobs.mjs, at two spaces of indent.
const commandCount = (files, read) => {
  if (files.includes(`${SKILL}/INTERFACE.md`) && files.includes(`${SKILL}/scripts/j.mjs`)) {
    return new Set([...read(`${SKILL}/INTERFACE.md`).matchAll(/^\| `J ([a-z]+)/gm)].map((m) => m[1])).size;
  }
  if (!files.includes(`${SKILL}/scripts/jobs.mjs`)) return null;
  const src = read(`${SKILL}/scripts/jobs.mjs`);
  const start = src.indexOf('\nconst commands = {\n');
  if (start < 0) return null;
  const body = src.slice(start, src.indexOf('\n};\n', start));
  return body.split('\n').filter((l) => /^ {2}(async )?('[\w-]+'|[A-Za-z_$][\w$]*)\s*\(/.test(l)).length;
};

const measure = (ref) => {
  const files = git('ls-tree', '-r', '-z', '--name-only', ref).split('\0').filter(Boolean);
  const read = (f) => git('show', `${ref}:${f}`);
  const sum = (re, count) => files.filter((f) => re.test(f)).reduce((n, f) => n + count(read(f)), 0);
  return {
    docs: sum(/^skills\/.*\.md$/, (t) => [...t].length),
    code: sum(/^(skills|hooks)\/.*\.m?js$/, lines),
    tests: sum(/^tests\/.*\.m?js$/, lines),
    commands: commandCount(files, read),
  };
};

const a = measure(base);
const b = measure(head);
const num = (n) => (n === null ? 'n/a' : n.toLocaleString('en-US'));
const change = (x, y) => (x === null || y === null ? 'n/a' : `${y >= x ? '+' : ''}${(y - x).toLocaleString('en-US')}`);
const rows = [
  ['Docs under `skills/` (characters)', 'docs'],
  ['Code under `skills/` and `hooks/` (lines)', 'code'],
  ['Tests under `tests/` (lines)', 'tests'],
  ['`J` commands', 'commands'],
];
console.log([
  '<!-- size-report -->',
  '### Size of the skill',
  '',
  '| | main | with this PR | change |',
  '| --- | --: | --: | --: |',
  ...rows.map(([label, k]) => `| ${label} | ${num(a[k])} | ${num(b[k])} | ${change(a[k], b[k])} |`),
  '',
  'A number to see, not a gate: a PR that grows the skill says why in its description. Code and tests count `.mjs` and `.js` lines.',
].join('\n'));
