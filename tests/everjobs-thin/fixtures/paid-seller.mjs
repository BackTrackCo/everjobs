// A stand-in for the wallet's command (`mcp` over stdio). It never pays anything. It reads what to answer from the file in FAKE_SELLER and
// writes one line to the log for each call that a real wallet would have paid.
import fs from 'node:fs';
import readline from 'node:readline';

const scene = () => JSON.parse(fs.readFileSync(process.env.FAKE_SELLER, 'utf8'));
const out = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
const answer = (id, env, text) => out(id, { content: [{ type: 'text', text: JSON.stringify(env) }, ...(text ? [{ type: 'text', text }] : [])] });
let offers = 0;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return out(m.id, { protocolVersion: '2024-11-05', capabilities: {} });
  if (m.method !== 'tools/call') return;
  const a = m.params.arguments;
  const s = scene();
  if (a.browse) return answer(m.id, { status: 'browse', rows: [{ id: 'profile-tool', label: 'Seller', does: 'A public profile by its link', price: '1\u00a2' }], cost: ['provider price 0 USD'] }, 'rows as text');
  if (a.tool) return answer(m.id, s.spec || { status: 'spec', id: `offer-${++offers}`, cost: ['provider price 0 USD'] }, s.price === null ? 'A tool.' : `A tool.\n${s.price || 'Price: $0.003 per call'}\nTo run it, call request({id: "x"}).`);
  if (a.job) return answer(m.id, s.job);
  fs.appendFileSync(s.log, `${JSON.stringify(a.input)}\n`);
  if (s.run === 'exit') process.exit(1);
  if (s.run === 'silent') return;
  if (s.run === 'kill-caller') { process.kill(process.ppid, 'SIGKILL'); return; }
  const env = s.run.result === undefined ? s.run : { ...s.run, result: JSON.stringify(s.run.result) };
  setTimeout(() => answer(m.id, env), s.delay || 0);
});
