// How much of the person's Claude plan is used, read the way Claude Code prints it for them (`/usage`). It is text for the model to
// read: code parses none of it, decides nothing and saves nothing. It can fail (an API key, a gateway, the usage service).
import { spawn } from 'node:child_process';
import os from 'node:os';

const TIMEOUT_MS = 60000;

export function claudeUsage({ timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let child;
    // from a neutral folder, so that no project settings load
    try { child = spawn('claude', ['-p', '/usage'], { cwd: os.tmpdir(), stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return resolve({ text: null, why: String((e && e.code) || e) }); }
    let out = '';
    // a timer of our own, cleared at every end: the `timeout` of spawn keeps the process up when `claude` is not there
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const end = (r) => { clearTimeout(timer); resolve(r); };
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', (e) => end({ text: null, why: String((e && e.code) || e) }));
    child.on('close', (code) => end(code === 0 && out.trim() ? { text: out.trim(), why: null } : { text: null, why: code === null ? 'no answer in time' : code === 0 ? 'it printed nothing' : `exit ${code}` }));
  });
}
