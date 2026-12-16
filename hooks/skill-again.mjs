// SessionStart hook for the sources compact and resume. A session that loaded everjobs-start gets the skill text printed again
// (Claude Code adds a SessionStart hook's stdout to the context, up to 10,000 characters). Any other session gets nothing.
// Any error ends with exit 0 and no output. It reads two local files and prints.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const SKILL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'everjobs-start');
const MARK = 'Base directory for this skill: ';
// Claude Code writes a skill load as a user row with isMeta true whose first text block starts with this line.
// A person's own message is not isMeta, and a tool result that holds the file does not start with the line.
const LOAD = /^Base directory for this skill: [^\n]*[\\/]skills[\\/]everjobs-start\n/;

const isLoad = (row) => row.type === 'user' && row.isMeta === true && Array.isArray(row.message?.content) && row.message.content.some((b) => b.type === 'text' && LOAD.test(b.text));

async function loaded(file) {
  const input = fs.createReadStream(file, { encoding: 'utf8' });
  try {
    for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
      if (!line.includes(MARK)) continue;
      try { if (isLoad(JSON.parse(line))) return true; } catch {}
    }
    return false;
  } finally { input.destroy(); }
}

async function skillAgain(stdin) {
  const { transcript_path: file } = JSON.parse(stdin);
  if (typeof file !== 'string' || !(await loaded(file))) return '';
  const dir = path.resolve(SKILL_DIR);
  const body = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n\n?/, '').replaceAll('${CLAUDE_SKILL_DIR}', dir);
  return `${MARK}${dir}\n\n${body}\n---\nThis text is here again because the conversation was compacted or resumed. Run the commands of "Start and recover" now. Then \`J work\` names the guide to read before the next step.\n`;
}

try {
  let stdin = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) stdin += chunk;
  process.stdout.write(await skillAgain(stdin));
} catch {}
