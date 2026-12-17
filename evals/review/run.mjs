// Eval of the review-everjobs skill on fixed past changes, scored by a judge. Run by hand, not in CI;
// it uses the caller's Claude subscription. Usage: node evals/review/run.mjs [case-id ...]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const read = (p) => readFileSync(join(repo, p), 'utf8');
const ids = process.argv.slice(2);
const cases = JSON.parse(read('evals/review/cases.json')).filter((c) => !ids.length || ids.includes(c.id));
if (!cases.length) throw new Error(`no case named ${ids.join(', ')}`);
// The worktree is at an old commit, so the rules come from this checkout.
const rules =
  `Follow these review rules:\n\n${read('.claude/skills/review-everjobs/SKILL.md')}\n\n` +
  `The repo rules are this AGENTS.md, in place of the one in the folder:\n\n${read('AGENTS.md')}\n\n` +
  'This is an eval: skip set-up step 1 (this folder is at the head), skip the backlog and open-PR steps, ' +
  'post nothing, and print only the review draft. Run single test files only, never `node --test` with no file.';
const out = mkdtempSync(join(tmpdir(), 'everjobs-review-eval-'));

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 << 20 });
  if (r.status === 0) return r.stdout;
  const why = (r.stderr || r.stdout || r.error?.message || '').trim().slice(-500);
  throw new Error(`${cmd} ${args[0]} exited ${r.status ?? r.signal}: ${why}`);
}
const claude = (prompt, args, cwd) =>
  run('claude', ['-p', prompt, '--strict-mcp-config', '--setting-sources', 'project', ...args], cwd);

let failed = false;
for (const c of cases) {
  const dir = mkdtempSync(join(tmpdir(), `everjobs-${c.id}-`));
  try {
    run('git', ['fetch', '-q', 'origin', c.fetch], repo);
    run('git', ['worktree', 'add', '-q', '--detach', dir, c.head], repo);
    // Edit is there only so the reviewer can make a break test and revert it.
    const review = claude(`${rules}\n\nThe change is \`git diff ${c.base}..${c.head}\`. ${c.context}`, [
      '--permission-mode', 'acceptEdits',
      '--allowedTools', 'Read Grep Glob Edit Bash(git log:*) Bash(git show:*) Bash(git diff:*) Bash(git blame:*) Bash(git checkout:*) Bash(node --test:*)',
      '--disallowedTools', 'Bash(gh:*) Bash(git push:*) WebFetch WebSearch',
    ], dir);
    const file = join(out, `${c.id}.md`);
    writeFileSync(file, review);
    console.log(`${c.id}: review in ${file}`);
    const questions = c.expect.map((q, i) => `${i + 1}. ${q}`).join('\n');
    const verdict = claude(
      `Judge this code review. Answer each yes/no question from the review text alone.\n\n${questions}\n\n` +
        `<review>\n${review}\n</review>\n\nReturn only JSON, one entry per question, in order: ` +
        '[{"q": "<question>", "yes": true|false, "why": "one line"}]',
      ['--tools', ''], out);
    const answers = JSON.parse(verdict.slice(verdict.indexOf('['), verdict.lastIndexOf(']') + 1));
    answers.forEach((a, i) => console.log(`${c.id} q${i + 1}: ${a.yes ? 'yes' : 'no'}, ${a.why}`));
  } catch (e) {
    failed = true;
    console.error(`${c.id}: ${e.message}`);
  } finally {
    spawnSync('git', ['worktree', 'remove', '--force', dir], { cwd: repo, stdio: 'ignore' });
    rmSync(dir, { recursive: true, force: true });
  }
}
process.exitCode = failed ? 1 : 0;
