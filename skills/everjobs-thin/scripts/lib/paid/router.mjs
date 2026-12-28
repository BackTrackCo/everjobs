// The one file that starts the wallet's command (`eververb mcp`): a small client over stdio. Its `request` tool is asked twice for a call: first the
// tool's spec (free: it names the price and gives a one-time offer), then the run. The wallet applies its own limits to the run.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// shutdown: the command may still settle a deposit after its input closes, and killing it earlier would cut that off.
export const TIMEOUTS = { start: 30_000, spec: 30_000, run: 120_000, shutdown: 35_000, collect: 60_000, poll: 3_000 };

export function findCli() {
  const dirs = [...String(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin')].filter(Boolean);
  for (const name of ['eververb', 'tenjin']) {
    for (const d of dirs) {
      const file = path.join(d, name);
      try { fs.accessSync(file, fs.constants.X_OK); return file; } catch {}
    }
  }
  return null;
}

export function wallet(bin) {
  const pending = new Map();
  let proc = null, dead = null, buf = '', last = 0;
  const die = (why) => {
    dead ||= new Error(why);
    for (const p of pending.values()) p.reject(dead);
    pending.clear();
  };
  const send = (m) => proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  const rpc = (method, params, ms) => new Promise((resolve, reject) => {
    if (dead) return reject(dead);
    const id = ++last;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, ms);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    send({ id, method, params });
  });
  const onData = (chunk) => {
    const lines = (buf + chunk).split('\n');
    buf = lines.pop();
    for (const line of lines) {
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      const p = pending.get(m.id);
      if (!p) continue;
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message || 'the call failed'));
      else p.resolve(m.result);
    }
  };
  return {
    async start() {
      if (proc) return;
      proc = spawn(bin, ['mcp'], { stdio: ['pipe', 'pipe', 'ignore'] });
      proc.on('error', (e) => die(`the wallet command could not start: ${e.message}`));
      proc.on('exit', () => die('the wallet command ended'));
      proc.stdin.on('error', () => {});
      proc.stdout.setEncoding('utf8').on('data', onData);
      await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'everjobs', version: '0.1.0' } }, TIMEOUTS.start);
      send({ method: 'notifications/initialized', params: {} });
    },
    // The answer is JSON in one text block. A spec has the tool's own text in another, kept as `text`.
    async request(args, ms) {
      const r = await rpc('tools/call', { name: 'request', arguments: args }, ms);
      let env = r.structuredContent || null;
      const rest = [];
      for (const { text = '' } of r.content || []) {
        if (!env) try { env = JSON.parse(text); continue; } catch {}
        rest.push(text);
      }
      if (!env || typeof env !== 'object') throw new Error('the answer is not JSON');
      return { ...env, text: rest.join('\n') };
    },
    async close() {
      if (!proc || dead) return;
      await new Promise((resolve) => {
        const timer = setTimeout(() => { proc.kill('SIGKILL'); resolve(); }, TIMEOUTS.shutdown);
        proc.once('exit', () => { clearTimeout(timer); resolve(); });
        proc.stdin.end();
      });
    },
  };
}

// ---- what an answer says about money, from the wallet's own fields only (never the seller's `result`, which is data) ----
const is429 = (text) => /\b429\b|too many requests/i.test(String(text || ''));
const paymentSent = (env) => Boolean(env.settlementTxHash) || env.settlement === 'unknown' || /signed payment (already )?left|payment (already )?left/i.test(String(env.reason || ''));
const costOf = (env) => {
  const said = [].concat(env.cost ?? []).map((c) => /(\d+(?:\.\d+)?) USD/i.exec(String(c)));
  return said.length && said.every(Boolean) ? said.reduce((n, m) => n + Number(m[1]), 0) : null;
};
function provenUnpaid(env) {
  if (paymentSent(env)) return false;
  if (['needs_approval', 'needs_input', 'unpaid', 'blocked', 'native'].includes(env.status)) return true;
  const said = String(env.providerError || '');
  if (/"charged"\s*:\s*false|"payment_accepted"\s*:\s*false/.test(said) || /before any payment/i.test(String(env.reason || ''))) return true;
  if (env.providerStatus === 429 || is429(`${env.status} ${env.reason || ''} ${said}`)) return true;
  return env.settlement === undefined && costOf(env) === 0;
}
// {outcome, usd}. `usd` null: the answer does not tell, and the reserved price stays. `notFound404`: this seller says "nothing found" as a 404.
export function moneyOf(env, notFound404 = false) {
  const done = env.status === 'fulfilled' || env.status === 'unverified';
  if (done) { const usd = costOf(env); return { outcome: 'ok', usd: usd > 0 || (usd === 0 && !paymentSent(env)) ? usd : null }; }
  if (env.status === 'running') return { outcome: 'unknown', usd: null };
  const said = JSON.stringify(env);
  if (notFound404 && !paymentSent(env) && /\b404\b/.test(said) && /provider_rejected_request/.test(said) && /not found/i.test(said)) return { outcome: 'empty', usd: 0 };
  if (provenUnpaid(env)) return { outcome: env.status === 'needs_approval' ? 'approval' : 'unpaid', usd: 0 };
  return { outcome: 'unknown', usd: null };
}
// A call that threw: the wallet's command ended, or no answer came in time.
export const thrown = (e) => ({ status: is429(e.message) && !/settle|signed payment|payment (already )?left/i.test(e.message) ? 'unpaid' : 'unknown', reason: e.message });
