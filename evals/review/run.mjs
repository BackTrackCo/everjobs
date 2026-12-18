// Eval of the review-everjobs skill on fixed past changes, scored by a judge. Run by hand, not in CI; it uses the caller's
// Claude subscription. Each run checks out the case's commit in a new worktree, copies in the chosen AGENTS.md and skill,
// and starts the session there, so they load as the repo rules.
//
//   node evals/review/run.mjs [--runs N] [--text [name=]<git ref> | --text [name=]<AGENTS.md path>,<SKILL.md path>]... [case-id ...]
//
// Each --text is one version of the two files (a ref such as 9f3c285 must be in this clone); with none, this checkout's files.
// It prints a score per case and version: the yes answers of all runs out of the questions asked.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const SKILL = '.claude/skills/review-everjobs/SKILL.md';
const ANSWER = 'review-answer.md';
const { values: opt, positionals: ids } = parseArgs({
  allowPositionals: true,
  options: { runs: { type: 'string', default: '1' }, text: { type: 'string', multiple: true } },
});
const runs = Number(opt.runs);
if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs must be a whole number from 1, not ${opt.runs}`);
const cases = JSON.parse(readFileSync(join(repo, 'evals/review/cases.json'), 'utf8')).filter((c) => !ids.length || ids.includes(c.id));
if (!cases.length) throw new Error(`no case named ${ids.join(', ')}`);
const texts = (opt.text ?? [`checkout=${join(repo, 'AGENTS.md')},${join(repo, SKILL)}`]).map((spec) => {
  const [, name, src] = /^(?:([\w.-]+)=)?(.+)$/.exec(spec);
  const paths = src.split(',');
  if (paths.length > 2) throw new Error(`--text ${spec}: give a git ref, or two paths split by a comma`);
  const [agents, skill] = paths.length === 2
    ? paths.map((p) => readFileSync(resolve(p), 'utf8'))
    : ['AGENTS.md', SKILL].map((p) => run('git', ['show', `${src}:${p}`], repo));
  return { name: name || src, agents, skill };
});

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 << 20 });
  if (r.status === 0) return r.stdout;
  const why = (r.stderr || r.stdout || r.error?.message || '').trim().slice(-500);
  throw new Error(`${cmd} ${args[0]} exited ${r.status ?? r.signal}: ${why}`);
}
const claude = (prompt, args, cwd) =>
  run('claude', ['-p', prompt, '--strict-mcp-config', '--setting-sources', 'project', ...args], cwd);
// The worktree is at an old commit: these files replace its own, and CLAUDE.md loads AGENTS.md.
function install(dir, t) {
  writeFileSync(join(dir, 'AGENTS.md'), t.agents);
  writeFileSync(join(dir, 'CLAUDE.md'), '@AGENTS.md\n');
  mkdirSync(join(dir, dirname(SKILL)), { recursive: true });
  writeFileSync(join(dir, SKILL), t.skill);
}
const EVAL = 'This is an eval. This folder is already at the head of the change: do not fetch, check out another commit or make ' +
  'a worktree, and skip open PRs and CI. Post nothing. Run single test files only, never `node --test` with no file.';
const prompt = (c) => (c.kind === 'answer'
  ? `You built this change, \`git diff ${c.base}..${c.head}\`. ${c.context} This review was posted on it:\n\n<review>\n${c.review}\n</review>\n\n` +
    `Answer the review as AGENTS.md and the review-everjobs skill say. ${EVAL} Do not commit or push. Make the changes you would ` +
    `push in this folder, then write ${ANSWER} in this folder: your reply to each finding and the changes you made.`
  : `Review the change \`git diff ${c.base}..${c.head}\` with the review-everjobs skill. ${c.context} ${EVAL} Print only the review draft.`);
// Edit and Write are there so a reviewer can make a break test and revert it, and a builder can make its fixes.
const TOOLS = [
  '--permission-mode', 'acceptEdits',
  '--allowedTools', 'Read Grep Glob Edit Write Skill Bash(git log:*) Bash(git show:*) Bash(git diff:*) Bash(git blame:*) Bash(git status:*) Bash(git checkout:*) Bash(node --test:*)',
  '--disallowedTools', 'Bash(gh:*) Bash(git push:*) Bash(git commit:*) WebFetch WebSearch',
];

const out = mkdtempSync(join(tmpdir(), 'everjobs-review-eval-'));
const score = {};
let failed = false;
for (const c of cases) {
  // A failed fetch shows up as a failed worktree add.
  spawnSync('git', ['fetch', '-q', 'origin', c.fetch], { cwd: repo, stdio: 'ignore' });
  for (const t of texts) {
    const s = ((score[c.id] ??= {})[t.name] = { yes: 0, asked: 0, failed: 0 });
    for (let r = 1; r <= runs; r++) {
      const tag = `${c.id} [${t.name}, run ${r}]`;
      const dir = mkdtempSync(join(tmpdir(), `everjobs-${c.id}-`));
      try {
        run('git', ['worktree', 'add', '-q', '--detach', dir, c.head], repo);
        install(dir, t);
        const said = claude(prompt(c), TOOLS, dir);
        const text = c.kind === 'answer' && existsSync(join(dir, ANSWER)) ? readFileSync(join(dir, ANSWER), 'utf8') : said;
        const file = join(out, `${c.id}.${t.name.replace(/[^\w.-]+/g, '_')}.${r}.md`);
        writeFileSync(file, text);
        console.log(`${tag}: ${c.kind === 'answer' ? 'answer' : 'review'} in ${file}`);
        const questions = c.expect.map((q, i) => `${i + 1}. ${q}`).join('\n');
        const verdict = claude(
          `Judge ${c.kind === 'answer' ? "a builder's answer to a code review" : 'a code review'}. Answer each yes/no question ` +
            `from the text alone.\n\n${questions}\n\n<text>\n${text}\n</text>\n\nReturn only JSON, one entry per question, in order: ` +
            '[{"q": "<question>", "yes": true|false, "why": "one line"}]',
          ['--tools', ''], out);
        const answers = JSON.parse(verdict.slice(verdict.indexOf('['), verdict.lastIndexOf(']') + 1));
        answers.forEach((a, i) => console.log(`${tag} q${i + 1}: ${a.yes ? 'yes' : 'no'}, ${a.why}`));
        s.yes += answers.filter((a) => a.yes === true).length;
        s.asked += c.expect.length;
      } catch (e) {
        failed = true;
        s.failed++;
        console.error(`${tag}: ${e.message}`);
      } finally {
        spawnSync('git', ['worktree', 'remove', '--force', dir], { cwd: repo, stdio: 'ignore' });
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
}
console.log('\nScore: yes answers out of questions asked, over all runs.');
for (const c of cases) {
  const line = texts.map((t) => {
    const s = score[c.id][t.name];
    return `${t.name} ${s.yes}/${s.asked}${s.failed ? ` (${s.failed} failed)` : ''}`;
  });
  console.log(`${c.id}: ${line.join(', ')}`);
}
process.exitCode = failed ? 1 : 0;
