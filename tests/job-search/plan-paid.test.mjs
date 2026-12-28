// Cases written from the plan, the paid part. The seller is a stand-in: HOME and PATH hold only it, so no test can pay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { doc, home } from './helpers/env.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ISO = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-paid-iso-'));
const BIN = path.join(ISO, 'bin');
for (const d of [BIN, path.join(ISO, 'home')]) fs.mkdirSync(d);
fs.writeFileSync(path.join(BIN, 'eververb'), `#!${process.execPath}\nimport(${JSON.stringify(pathToFileURL(path.join(HERE, 'fixtures/paid-seller.mjs')).href)});\n`, { mode: 0o755 });
process.on('exit', () => fs.rmSync(ISO, { recursive: true, force: true }));
Object.assign(process.env, { HOME: path.join(ISO, 'home'), PATH: BIN });
delete process.env.NODE_OPTIONS;

const job = (n) => ({ job_title: `Backend Engineer ${n}`, employer_name: `Example Widgets ${n}`, job_apply_link: `https://jobs.example.invalid/${n}`, job_city: 'Toronto', job_description: 'Builds billing services.' });
const paidOk = (usd = 0.002) => ({ status: 'fulfilled', cost: [`provider price ${usd} USD`], settlementTxHash: '0xabc', result: { data: { jobs: [job(1)] } } });
const SEARCH = (query = 'backend engineer') => [{ tool: 'openwebninja-jsearch', input: { query, country: 'ca' } }];

// A fixed clock for the command under test: it starts at the given local time and runs on from there.
const clock = (when) => {
  const code = `const R=Date,d=${when.getTime()}-R.now();globalThis.Date=class extends R{constructor(...a){super(...(a.length?a:[R.now()+d]))}static now(){return R.now()+d}};`;
  process.env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(code)}`;
};

function setup({ paid = 'at most 1 USD a day', document, ...scene } = {}) {
  const log = path.join(ISO, `log-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(`${log}.json`, JSON.stringify({ log, run: paidOk(), ...scene }));
  process.env.FAKE_SELLER = `${log}.json`;
  const h = home({ document: document ?? doc({ paid }) });
  return {
    ...h,
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0),
    spend: () => (fs.existsSync(path.join(h.dir, 'state.json')) ? JSON.parse(fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8')).spend : []),
    search: (query) => h.j('paid', 'searches', h.file(SEARCH(query))),
    spent: (usd) => h.change((s) => { s.spend.push({ id: 'before', at: new Date().toISOString(), for: 'searches', usd, outcome: 'ok' }); }),
    line: (next) => h.write(doc({ paid: next })),
  };
}
const total = (t) => Number(t.spend().reduce((n, s) => n + s.usd, 0).toFixed(6));

test('S2 and S3 an unreadable Paid line stops the paid call, and the older readable one is never used again', () => {
  const t = setup({ paid: 'at most 20 USD a month' });
  assert.equal(t.search().ok, true);
  t.write(doc({ paid: 'at most 20 USD a month', extra: 'Paid: free only' }));
  const r = t.search('platform engineer');
  assert.deepEqual([r.ok, r.why, r.line], [false, 'block', 'Paid: free only'], JSON.stringify(r));
  assert.equal(t.calls(), 1);
});

test('S6 the last allowed cent is allowed and the next is refused', () => {
  const t = setup({ price: 'Price: $0.10 per call', run: paidOk(0.1) });
  t.spent(0.9);
  assert.equal(t.search().ok, true);
  assert.equal(total(t), 1);
  const r = t.must('status');
  assert.equal(r.spentThisMonth, 1);
  assert.equal(t.search('platform engineer').why, 'amount');
  assert.equal(t.calls(), 1);
});

test('S7 eight calls at the same moment never pass the amount', async () => {
  const t = setup({ price: 'Price: $0.20 per call', run: paidOk(0.2), delay: 1000 });
  const files = Array.from({ length: 8 }, (_, i) => t.file(SEARCH(`engineer ${i}`)));
  const all = await t.together(...files.map((f) => ['paid', 'searches', f]));
  assert.equal(t.calls(), 5, JSON.stringify(all.map((r) => r.why || r.results?.[0].status)));
  assert.equal(total(t), 1);
});

test('S11 a call with no clear answer may be made again at once, counts at full price each time, and only the limit stops it', () => {
  const t = setup({ paid: 'at most 0.007 USD a day', run: 'exit' });
  for (const spent of [0.003, 0.006]) {
    const [r] = t.search().results;
    assert.equal(r.status, 'held');
    assert.match(r.reason, /no clear answer.*may have been paid.*0.003 USD counts as spent/);
    assert.equal(total(t), spent);
  }
  assert.equal(t.search().why, 'amount');
  assert.deepEqual([t.calls(), total(t)], [2, 0.006]);
});

test('S12 killed after the amount is reserved and before the seller is called: it still counts and the state loads', () => {
  // the process dies at its first write to the wallet after the reserve
  const code = "import cp from 'node:child_process';import fs from 'node:fs';import {Socket} from 'node:net';const w=Socket.prototype.write;Socket.prototype.write=function(c,...a){if(String(c).includes('\"arguments\":{\"id\"'))process.kill(process.pid,'SIGKILL');return w.call(this,c,...a)};";
  process.env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(code)}`;
  const t = setup({ paid: 'at most 0.003 USD a day' });
  delete process.env.NODE_OPTIONS;
  assert.throws(() => t.search());
  assert.equal(t.calls(), 0);
  assert.deepEqual(t.spend().map((s) => [s.usd, s.outcome]), [[0.003, 'pending']]);
  assert.equal(t.must('status').spentThisMonth, 0.003);
});

test('S13 a day starts at midnight, and the same spend still counts under a week line', () => {
  // a Wednesday, so that yesterday is in the same week
  clock(new Date(2026, 11, 22, 23, 59));
  const t = setup({ price: 'Price: $1 per call', run: paidOk(1) });
  assert.equal(t.search('data engineer').ok, true);
  clock(new Date(2026, 11, 23, 0, 1));
  const later = setup({ price: 'Price: $0.20 per call', run: paidOk(0.2) });
  fs.cpSync(t.dir, later.dir, { recursive: true });
  const r = later.search();
  assert.equal(r.ok, true, JSON.stringify(r));
  later.line('at most 1 USD a week');
  assert.equal(later.search('platform engineer').why, 'amount');
  delete process.env.NODE_OPTIONS;
});

test('S14 a change from a month line to a day line does not reset what was spent today', () => {
  const t = setup({ paid: 'at most 10 USD a month' });
  t.spent(3);
  t.line('at most 2 USD a day');
  assert.equal(t.search().why, 'amount');
  assert.equal(t.calls(), 0);
});

