// The paid work: the money gate, and the one call behind it. A call goes: the price, then under the state lock the gate and the full price on the
// spend log, then the call, once, with the lock free. The answer is on disk before anything else is done with it, and the real cost settles the
// record. A call that ended with no clear answer may be sent once more on a later day, never a third time.
import fs from 'node:fs';
import path from 'node:path';
import { PAID_FOR } from './block.mjs';
import { blockError, periodStart } from './gates.mjs';
import { isNever } from './sites.mjs';
import { documentFile, home, newId, readOr, resumeText, sha, writeAtomic } from './store.mjs';
import { needsPage, storeText, takeResults } from './find/results.mjs';
import { findCli, moneyOf, thrown, TIMEOUTS, wallet } from './paid/router.mjs';
import { linksOf, noSave, onlyFree, personalOf, priceOf, rowsOf, valuesOf, pageText } from './paid/tools.mjs';

// A cost on record that is no number is never counted as nothing: then all is spent, and nothing more is paid.
export const spent = (state, per, now) => state.spend.filter((s) => Date.parse(s.at) >= periodStart(now, per)).reduce((n, s) => n + (Number.isFinite(s.usd) ? s.usd : Infinity), 0);
// Null when the line "Paid" allows `usd` more for `what`, else the refusal. With no price: whether anything is left at all.
function refusal(state, block, what, usd, now) {
  if (!block.ok) return blockError(block);
  if (!block.paid) return { ok: false, why: 'free_only', say: 'The document says free only.' };
  if (!block.paid.on.includes(what)) return { ok: false, why: 'not_for_this', say: `The document pays for ${block.paid.on.join(', ')} only.` };
  const had = spent(state, block.paid.per, now);
  if (usd === null ? had >= block.paid.usd : had + usd > block.paid.usd + 1e-9) return { ok: false, why: 'amount', say: `This would pass ${block.paid.usd} USD a ${block.paid.per}: ${had.toFixed(4)} is spent.` };
  return null;
}
const left = (state, block, now) => Number((block.paid.usd - spent(state, block.paid.per, now)).toFixed(4));

// The gate and the record alone, for a paid call that is made elsewhere.
function record(o, { write, usage }) {
  return write((state, now, { block }) => {
    if (o.settle) { const s = state.spend.find((x) => x.id === o.settle && !x.settled); const usd = o._[0]?.trim() ? Number(o._[0]) : NaN; if (!s || !(usd >= 0) || !Number.isFinite(usd)) throw usage('J paid <USD it cost> --settle <id>, once'); Object.assign(s, { usd, settled: true }); return { ok: true, id: s.id, usd }; }
    const [what, price] = o._;
    const usd = Number(price);
    if (!PAID_FOR.includes(what) || !(usd > 0) || !Number.isFinite(usd)) throw usage(`J paid ${PAID_FOR.join('|')} <price in USD>. Without a known price nothing is paid.`);
    const no = refusal(state, block, what, usd, now);
    if (no) return no;
    const s = { id: newId(), at: new Date(now).toISOString(), for: what, usd };
    state.spend.push(s);
    return { ok: true, id: s.id, left: left(state, block, now) };
  });
}

// ---- the answers on disk ----
const folder = (name) => path.join(home(), 'paid', name);
const keep = (c, env) => writeAtomic(folder(`pending/${c.id}.json`), JSON.stringify({ ...c, pid: process.pid, env: noSave(c.tool) ? { ...env, result: undefined } : env }));
const drop = (c) => fs.rmSync(folder(`pending/${c.id}.json`), { force: true });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const resultOf = (env) => { try { return typeof env.result === 'string' ? JSON.parse(env.result) : env.result; } catch { return env.result; } };
function answerFile(c, result) {
  const file = folder(`${c.id}.json`);
  writeAtomic(file, JSON.stringify(result, null, 1));
  return file;
}

// Puts a record to what it cost, then stores what came. It is safe to run twice: the next run does it for an answer that this one kept.
async function finish(kit, c, env) {
  const money = moneyOf(env);
  const usd = kit.write((state) => {
    const s = state.spend.find((x) => x.id === c.id);
    if (!s) return money.usd;
    if (env.status !== 'running') Object.assign(s, { usd: money.usd ?? s.usd, outcome: money.outcome, settled: true });
    if (money.usd === 0 && money.outcome !== 'empty' && c.search) state.search.history = state.search.history.filter((h) => h.id !== c.search);
    Object.assign((state.search?.history || []).find((h) => h.id === c.search) || {}, { outcome: s.outcome });
    return s.usd;
  });
  const out = { usd, ...(c.twice ? { twice: c.twice } : {}) };
  // the wallet's sentence can name the seller
  const why = { reason: String(env.reason || `the answer was ${env.status}`).replace(/One call to .+? costs /, 'This call costs ') };
  if (money.outcome === 'approval') { drop(c); return { ...out, status: 'needs_approval', ...why, ...(env.nextStep ? { wallet: env.nextStep } : {}) }; }
  if (money.outcome === 'unpaid') { drop(c); return { ...out, status: 'not_run', ...why }; }
  if (money.outcome === 'empty') { drop(c); return { ...out, status: 'empty' }; }
  if (money.outcome === 'unknown') { if (env.status !== 'running') drop(c); return { ...out, status: 'held', ...why, ...(env.job ? { job: env.job } : {}) }; }
  const result = resultOf(env);
  if (result === undefined) { drop(c); return { ...out, status: 'held', reason: 'the answer of this paid call is gone, and it is not bought again' }; }
  const small = JSON.stringify(result).length <= 2000;
  if (c.kind === 'other') {
    const put = noSave(c.tool) ? { result } : { file: answerFile(c, result) };
    drop(c);
    return { ...out, status: 'ok', ...put };
  }
  if (c.kind === 'page') {
    drop(c);
    return { ...out, status: 'ok', links: linksOf(result).filter((l) => l.url.startsWith('https://') && !isNever(l.url)).map((l) => ({ title: l.title, url: l.url })) };
  }
  if (c.kind === 'read') {
    const text = pageText(result, c.url);
    if (text) kit.write((state) => {
      const j = state.jobs[c.key];
      if (!j) return;
      const before = j.hash;
      // a score of the text that the reader was handed still counts for the text that it now reads
      if (storeText(j, text) && j.reviewRead) j.reviewRead.readFrom = { from: before, to: j.hash };
    });
    drop(c);
    return text ? { ...out, status: 'ok', text } : { ...out, status: 'held', reason: 'the page returned no text' };
  }
  // Jobs, posts and links are stored. What code cannot read goes back to the helper: a short answer as it is, else a file.
  const { items, postings, results } = rowsOf(result);
  const got = { items: 0, added: 0, known: 0, posts: 0 };
  const not = []; // rows that were bought and not stored, with the reason
  for (const [name, rows] of Object.entries({ postings, results })) {
    if (!rows.length) continue;
    const r = await takeResults({ obj: { [name]: rows }, foundBy: c.search });
    for (const k of Object.keys(got)) got[k] += r[k];
    not.push(...r.refused, ...r.notes);
  }
  const unread = items === null ? null : items - postings.length - results.length;
  const back = { ...(not.length ? { notStored: not } : {}), ...(unread === 0 && items ? {} : { ...(unread ? { unread } : {}), ...(small || noSave(c.tool) ? { result } : { file: answerFile(c, result) }) }) };
  kit.write((state) => Object.assign((state.search?.history || []).find((h) => h.id === c.search) || {}, { found: got.items, new: got.added, ...(!items && small && !noSave(c.tool) ? { answer: result } : {}) }));
  drop(c);
  if (items === 0) return { ...out, status: 'empty', ...back };
  if (items === null) return { ...out, status: 'ok', ...back };
  return { ...out, status: 'ok', found: got.items, new: got.added, known: got.known, posts: got.posts, ...back };
}

// A paid call that the wallet still runs is asked for, free, until it settles.
async function collect(client, env) {
  const until = Date.now() + TIMEOUTS.collect;
  while (env.status === 'running' && env.job && Date.now() < until) {
    await new Promise((r) => setTimeout(r, TIMEOUTS.poll));
    try {
      await client.start();
      const next = await client.request({ job: env.job }, TIMEOUTS.spec);
      // only these say something of the call itself: any other answer of the check is no proof that nothing was paid
      if (!['fulfilled', 'unverified', 'failed', 'running'].includes(next.status)) break;
      env = { ...next, job: env.job };
    } catch { break; }
  }
  return env;
}

// Stores what an earlier run paid for and did not finish. Nothing is paid.
async function recover(kit, client) {
  let names = [];
  try { names = fs.readdirSync(folder('pending')); } catch {}
  const done = [];
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    try {
      const { pid, env, ...c } = JSON.parse(readOr(folder(`pending/${name}`)));
      if (pid !== process.pid && alive(pid)) continue;
      const now = client && env.status === 'running' ? await collect(client, env) : env;
      done.push({ tool: c.tool, what: c.what, ...(await finish(kit, c, now)) });
    } catch (e) { done.push({ file: name, status: 'kept', reason: e.message }); }
  }
  return done;
}

// One call. `c`: {kind, for, tool, input, sig, what, once: true for one job, ...}. `stop` true: the rest of a file is not sent.
async function buy(kit, client, c) {
  let spec;
  try {
    await client.start();
    spec = await client.request({ tool: c.tool }, TIMEOUTS.spec);
  } catch (e) { return { status: 'not_run', reason: e.message }; }
  if (spec.status === 'needs_approval') return { status: 'needs_approval', reason: spec.reason || 'the wallet asks for approval', stop: true };
  if (spec.status !== 'spec' || !spec.id) return { status: 'not_run', reason: spec.reason || 'the tool is not offered' };
  const usd = priceOf(spec, c.input);
  if (!usd) return { status: 'not_run', reason: 'its price is not known, so nothing is paid' };
  const r = kit.write((state, now, { block }) => {
    const before = state.spend.filter((s) => s.sig === c.sig && s.outcome !== 'unpaid' && s.outcome !== 'approval');
    const last = before.at(-1);
    const unclear = (s) => ['unknown', 'pending'].includes(s?.outcome);
    const again = (say) => ({ no: { why: 'again', say } });
    if (unclear(last) && unclear(before.at(-2))) return again('This call ended with no clear answer twice, so it may have been paid twice. It is not made again.');
    if (last?.outcome === 'pending' && now - Date.parse(last.at) < TIMEOUTS.run + TIMEOUTS.collect) return again('This same call may still run. Look again later.');
    if (last && Date.parse(last.at) >= periodStart(now, 'day')) return again(`This same call was made today already.${unclear(last) ? ' It ended with no clear answer, so it may have been paid.' : ''}`);
    if (last && c.once && !unclear(last)) return again('This was paid for this job already.');
    const no = refusal(state, block, c.for, usd, now);
    if (no) return { no, stop: true };
    const s = { id: newId(), at: new Date(now).toISOString(), for: c.for, usd, what: c.what, sig: c.sig, search: null, outcome: 'pending', settled: false };
    const twice = unclear(last) ? `The same call on ${last.at.slice(0, 10)} ended with no clear answer, so this may be paid twice: ${last.usd} USD then and ${usd} USD now.` : undefined;
    if (c.kind === 'search') {
      const search = (state.search ||= {});
      search.history ||= [];
      s.search = `s${(search.seq = (search.seq || 0) + 1)}`;
      search.history.push({ id: s.search, kind: 'paid', input: { tool: c.tool, ...c.input }, at: s.at, found: 0, new: 0, outcome: 'pending' });
    }
    state.spend.push(s);
    return { id: s.id, at: s.at, search: s.search, twice };
  });
  if (r.no) return { status: 'not_run', why: r.no.why, reason: r.no.say, stop: r.stop };
  const made = { ...c, id: r.id, at: r.at, search: r.search, twice: r.twice, input: undefined };
  let env;
  try { env = await client.request({ id: spec.id, input: c.input }, TIMEOUTS.run); } catch (e) { env = thrown(e); }
  try {
    keep(made, env);
    if (env.status === 'running') { env = await collect(client, env); keep(made, env); }
    const out = await finish(kit, made, env);
    return { ...out, stop: out.status === 'needs_approval' };
  } catch (e) { return { status: 'held', usd, reason: `paid, and not stored yet: ${e.message}. The next paid run stores it and pays nothing.` }; }
}

// The same input in another order is the same call.
const inOrder = (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v);
const sigOf = (...parts) => sha(JSON.stringify(parts, inOrder).toLowerCase()).slice(0, 16);
const personal = () => personalOf(readOr(resumeText()) || '', readOr(documentFile()) || '');

// The calls of one command: each {kind, ...} of `buy`, or a result that stands already.
function callsOf(o, kit, state, block) {
  const [what, where] = o._;
  const read = o.read !== undefined;
  const j = read || o.page !== undefined ? kit.jobOf(state, o.read ?? o.page) : null;
  const refuse = (why, say) => ({ no: { ok: false, spent: false, why, say } });
  if (read) {
    if (j.left) return refuse('left_out', 'This job was left out.');
    // Only a snippet of a web or paid search, or no text, is read for money. Every other text came whole.
    if (j.desc && !j.snippet) return refuse('employer_text', 'The whole text of this posting is stored. Judge from it.');
    if (!/^https?:\/\//.test(j.url || '')) return refuse('no_link', 'This job has no link to read.');
  } else if (j && !needsPage(j, block)) return refuse('no_page_needed', 'No search for a page is due for this job.');
  const list = where ? kit.input(where) : null;
  if (!Array.isArray(list) || !list.length || (j && list.length > 1) || list.some((r) => typeof r?.tool !== 'string' || !r.input || typeof r.input !== 'object' || Array.isArray(r.input))) return refuse('bad_file', `Nothing was paid. The file is [{"tool": "<id>", "input": {...}}]. J paid tools "${read ? 'read the full text of a web page' : j ? 'web search' : '<what you need>'}" lists tools, and J paid tools --id <id> gives the inputs of one.${read ? ` The page: ${j.url}` : j ? ' One search for one job.' : ''}`);
  const names = personal();
  const named = list.map((r) => names(r.input)).find(Boolean);
  if (named) return refuse('bad_file', `Nothing was paid. An input holds the person's ${named}, and a paid call never names them.`);
  // another page's text would become this job's posting
  if (read) {
    const links = valuesOf(list[0].input).map((x) => x.v.trim()).filter((v) => /^\S+\.\S+$|:\/\//.test(v));
    if (links.length !== 1 || links[0] !== j.url) return refuse('bad_file', `Nothing was paid. The input holds this link and no other: ${j.url}`);
  }
  return { calls: list.map(({ tool, input }) => {
    const call = { for: what, tool, input, what: `${tool}: ${JSON.stringify(input).slice(0, 160)}` };
    if (j) return { ...call, kind: read ? 'read' : 'page', key: j.key, url: j.url, sig: sigOf(read ? 'read' : 'page', j.key), once: true };
    if (what === 'searches' && onlyFree(input)) return { done: { tool, input, status: 'not_run', why: 'free_read', reason: 'these sites are read for nothing (J find)' } };
    return { ...call, kind: what === 'searches' ? 'search' : 'other', sig: sigOf(tool, input) };
  }) };
}

// What the wallet offers for a need, or one tool's own text with its inputs. Free: nothing is reserved and nothing is sent to a seller.
async function tools(o, kit) {
  const [, need] = o._;
  if (!need === !o.id) throw kit.usage('J paid tools "<what you need>", J paid tools --id <id>');
  const bin = findCli();
  if (!bin) return { ok: false, why: 'no_tool', say: 'EverVerb is not installed here, so nothing paid can run.' };
  const client = wallet(bin);
  try {
    await client.start();
    const r = await client.request(o.id ? { tool: o.id } : { browse: need }, TIMEOUTS.spec);
    return o.id ? { ok: r.status === 'spec', text: (r.text || r.reason || '').replace(/^(To run it, |Next: ).*$/gm, '').trim() } : { ok: Array.isArray(r.rows), tools: (r.rows || []).slice(0, 8).map(({ id, does, price }) => ({ id, does, price })) };
  } finally { await client.close(); }
}

async function paid(o, kit) {
  const [what, where] = o._;
  if (what === 'tools') return tools(o, kit);
  const one = o.read !== undefined || o.page !== undefined;
  const file = where === '-' || (Boolean(where) && Number.isNaN(Number(where)) && fs.existsSync(where));
  if (o.settle || (!one && !file)) return record(o, kit);
  if (!PAID_FOR.includes(what) || (one && what !== 'searches')) throw kit.usage('J paid searches <file>, J paid searches --read <key> <file>, J paid searches --page <key> <file>, J paid contacts <file>, J paid tools "<need>"');
  const bin = findCli();
  const client = bin && wallet(bin);
  try {
    const recovered = await recover(kit, client);
    const more = recovered.length ? { recovered } : {};
    const gate = kit.write((state, now, { block }) => ({ state, block, no: refusal(state, block, what, null, now) }));
    if (gate.no) return { ...gate.no, ...more };
    const { calls, no } = callsOf(o, kit, gate.state, gate.block);
    if (no) return { ...no, ...more };
    if (!client) return { ok: false, why: 'no_tool', say: 'EverVerb is not installed here, so nothing paid can run.', ...more };
    const results = [];
    let stopped = null;
    for (const c of calls) {
      if (c.done) { results.push(c.done); continue; }
      const head = { tool: c.tool, input: c.input };
      if (stopped) { results.push({ ...head, status: 'not_run', reason: 'an earlier call of this file was refused' }); continue; }
      const { stop, ...r } = await buy(kit, client, c);
      results.push({ ...head, ...r });
      if (stop) stopped = r;
    }
    const rest = kit.write((state, now, { block }) => (block.ok && block.paid ? { left: left(state, block, now) } : {}));
    const bad = stopped && { why: stopped.status === 'needs_approval' ? 'needs_approval' : stopped.why, say: stopped.status === 'needs_approval' ? `EverVerb asks for your approval before this call, so it was not made: ${stopped.reason}` : stopped.reason };
    if (one) {
      const { tool, input, status, why, reason, usd, ...got } = results[0];
      return { ok: status === 'ok', spent: usd > 0, ...(status === 'ok' ? got : { why: why || status, say: bad?.say || reason, ...(got.twice ? { twice: got.twice } : {}) }), ...rest, ...more };
    }
    return { ok: !bad, ...(bad || {}), results, ...rest, ...more };
  } finally { await client?.close(); }
}

export const paidCommands = (kit) => ({ paid: (o) => paid(o, kit) });
