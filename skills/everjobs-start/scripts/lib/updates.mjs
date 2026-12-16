import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { check as autoUpdateCheck, configDirOf, PLUGIN_ID, CATALOG } from './autoupdate.mjs';
import { SKILL_DIR } from './paths.mjs';
import { loadState, updateState } from './store.mjs';

// What an update leaves in state, and what runs it. Everything here is exact (files, flags, a clock, a child's exit code).
// `state.release`: { check: { lastAt, ok, why } }.
const HOUR = 3600000;
// Between two checks from the loop. A rest, not a limit on jobs: it only keeps the loop from asking the catalog every few minutes.
export const CHECK_EVERY_MS = 6 * HOUR;
const CHECK_STEP_MS = 120000;
// The plugin commands of Claude Code, never a model run.
const CLAUDE_BIN = 'claude';

const upd = (s) => (s.release ||= {});

// Pass one J call to the version that took over. The child is the same command with the same input and output; the exit code is its own.
// The child gets this folder as `JOB_SEARCH_HANDED_OVER`, so the new version knows that this session still holds the old instructions.
export function passCall(script, argv) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...argv], { stdio: 'inherit', env: { ...process.env, JOB_SEARCH_HANDED_OVER: SKILL_DIR } });
    const forward = (sig) => () => { try { child.kill(sig); } catch {} };
    const handlers = ['SIGTERM', 'SIGINT', 'SIGHUP'].map((sig) => [sig, forward(sig)]);
    for (const [sig, fn] of handlers) process.on(sig, fn);
    const done = (code) => { for (const [sig, fn] of handlers) process.off(sig, fn); resolve(code); };
    child.on('error', () => done(null));
    child.on('close', (code, signal) => done(signal ? 1 : code));
  });
}

// A watcher that a handed-over `J watch` started exits when the command that started it is gone (a session that ended), so it never runs on its own.
export function exitWithParent() {
  const parent = process.ppid;
  const t = setInterval(() => { try { process.kill(parent, 0); } catch (e) { if (e && e.code === 'ESRCH') process.exit(0); } }, 5000);
  t.unref();
  return () => clearInterval(t);
}

// The new instructions for the session that still holds the old ones: the body of the SKILL.md of the version that now answers.
export function instructionsOf(skillDir = SKILL_DIR) {
  // `${CLAUDE_SKILL_DIR}` in the text is the path of the new folder here, because the session only knows the old one.
  try { return fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim().replaceAll('${CLAUDE_SKILL_DIR}', skillDir); } catch { return null; }
}

const truthy = (v) => v !== undefined && v !== '' && !/^(0|false|no|off)$/i.test(String(v));

// Whether the loop may check for a new version now. After the person's yes to updates (the catalog entry is on), at a quiet moment:
// no open batch, nothing new due (the caller checks), not checked within CHECK_EVERY_MS. DISABLE_AUTOUPDATER turns it off, and a dev install never checks.
export function checkDue({ state = loadState(), now = Date.now(), env = process.env, configDir = configDirOf(env), scriptDir } = {}) {
  if (truthy(env.DISABLE_AUTOUPDATER)) return { due: false, why: 'disabled' };
  const c = autoUpdateCheck({ configDir, scriptDir });
  if (!['on', 'known-on'].includes(c.why)) return { due: false, why: c.why === 'dev' ? 'dev' : 'not_on' };
  const last = Date.parse(((state.release || {}).check || {}).lastAt);
  if (Number.isFinite(last) && now - last < CHECK_EVERY_MS) return { due: false, why: 'rest' };
  return { due: true, why: 'due' };
}

// The runner: `claude plugin marketplace update eververb`, then `claude plugin update everjobs@eververb`. A new version marks this folder as
// replaced, and the next tick hands over. A failure is recorded and waits for the next rest; it never stops the loop.
const stepsOf = () => [['plugin', 'marketplace', 'update', CATALOG], ['plugin', 'update', PLUGIN_ID]];
function runClaude(args) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(CLAUDE_BIN, args, { stdio: 'ignore' }); } catch (e) { return resolve({ code: null, error: String(e && e.code || e) }); }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, CHECK_STEP_MS);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: null, error: String(e && e.code || e) }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code }); });
  });
}
export async function runUpdateCheck({ runner = runClaude, now = Date.now() } = {}) {
  let why = null;
  for (const args of stepsOf()) {
    const r = await runner(args);
    if (r.code !== 0) { why = r.error || `exit ${r.code}`; break; }
  }
  updateState((s) => { upd(s).check = { lastAt: new Date(now).toISOString(), ok: why === null, ...(why ? { why } : {}) }; });
  return { ok: why === null, why };
}
