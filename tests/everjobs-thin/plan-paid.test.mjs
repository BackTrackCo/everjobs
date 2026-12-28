// Cases written from the plan, the paid part. The seller is a stand-in: HOME and PATH hold only it, so no test can pay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { doc, home } from './helpers.mjs';
import { updateState } from '../../skills/everjobs-thin/scripts/lib/store.mjs';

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
    line: (next) => h.write(doc({ paid: next })),
  };
}
const total = (t) => Number(t.spend().reduce((n, s) => n + s.usd, 0).toFixed(6));

test('S1 a new person has free only: the paid command refuses, names the line and records nothing', () => {
  const t = setup({ paid: 'free only', price: 'Price: $0.01 per call' });
  const r = t.search();
  assert.deepEqual([r.ok, r.why], [false, 'free_only'], JSON.stringify(r));
  assert.match(r.say, /free only/);
  assert.deepEqual([t.calls(), t.spend()], [0, []]);
});

test('S2 an unreadable Paid line stops the paid call with the line and the forms, and a free search still stores', () => {
  const t = setup({ paid: 'a bit is fine' });
  const r = t.search();
  assert.deepEqual([r.ok, r.why, r.line], [false, 'block', 'Paid: a bit is fine'], JSON.stringify(r));
  assert.match(JSON.stringify(r.allowed), /free only/);
  assert.equal(t.calls(), 0);
  const free = t.must('find', 'web', t.file({ raw: [{ query: 'q', results: [{ url: 'https://careers.example.invalid/1', title: 'Backend Engineer', company: 'Example Widgets' }] }] }), '--slice', 'one');
  assert.equal(free.new, 1);
});

test('S3 an older readable Paid line is never used again', () => {
  const t = setup({ paid: 'at most 20 USD a month' });
  assert.equal(t.search().ok, true);
  t.write(doc({ paid: 'at most 20 USD a month', extra: 'Paid: free only' }));
  const r = t.search('platform engineer');
  assert.deepEqual([r.ok, r.why], [false, 'block'], JSON.stringify(r));
  assert.equal(t.calls(), 1);
});

test('S4 a Paid line in the free text below the block spends nothing', () => {
  const t = setup({ document: doc({ paid: 'free only', text: 'I like small teams.\nPaid: at most 50 USD a day' }) });
  assert.equal(t.search().why, 'free_only');
  assert.equal(t.calls(), 0);
});

test('S6 the last allowed cent is allowed and the next is refused', () => {
  const t = setup({ price: 'Price: $0.10 per call', run: paidOk(0.1) });
  t.must('paid', 'searches', '0.9');
  assert.equal(t.search().ok, true);
  assert.equal(total(t), 1);
  const r = t.must('status');
  assert.equal(r.spentThisMonth, 1);
  assert.equal(t.j('paid', 'searches', '0.01').why, 'amount');
  assert.equal(t.calls(), 1);
});

test('S7 twenty calls at the same moment never pass the amount', async () => {
  const t = setup({ price: 'Price: $0.20 per call', run: paidOk(0.2), delay: 1000 });
  const files = Array.from({ length: 20 }, (_, i) => t.file(SEARCH(`engineer ${i}`)));
  const all = await t.together(...files.map((f) => ['paid', 'searches', f]));
  assert.equal(t.calls(), 5, JSON.stringify(all.map((r) => r.why || r.results?.[0].status)));
  assert.equal(total(t), 1);
});

test('S11 a lookup with no answer is not paid again, and the next run says it is not known', () => {
  const t = setup({ run: 'exit' });
  assert.equal(t.search().results[0].status, 'held');
  const again = t.search();
  assert.equal(t.calls(), 1);
  assert.equal(again.results[0].status === 'ok', false);
  assert.match(JSON.stringify(again), /unknown|may have been paid|not known|held/i, JSON.stringify(again));
});

test('S11 a call with no clear answer may run once more on a later day, says so, and never a third time', () => {
  const t = setup({ run: 'exit' });
  // the next day: all that is on record happened a day earlier
const nextDay = () => { process.env.TENJIN_SKILLS_DIR = path.dirname(t.dir); updateState((st) => { for (const x of st.spend) x.at = new Date(Date.parse(x.at) - 86400000).toISOString(); }); };
  t.search();
  nextDay();
  const [second] = t.search().results;
  assert.match(second.twice, /may be paid twice: 0.003 USD then and 0.003 USD now/);
  nextDay();
  const [third] = t.search().results;
  assert.deepEqual([t.calls(), third.why, total(t)], [2, 'again', 0.006], 'both may have been paid, so both count');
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
  const t = setup({ price: 'Price: $0.20 per call', run: paidOk(0.2) });
  t.must('paid', 'searches', '1');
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
  t.must('paid', 'searches', '3');
  t.line('at most 2 USD a day');
  assert.equal(t.search().why, 'amount');
  assert.equal(t.calls(), 0);
});

test('S15 a posting that a free read stored in full is not bought again', () => {
  const t = setup({ run: { status: 'fulfilled', cost: ['provider price 0.001 USD'], result: { results: [{ url: 'https://weworkremotely.com/remote-jobs/example-widgets-backend', text: 'The same posting.' }] } }, });
  const url = 'https://weworkremotely.com/remote-jobs/example-widgets-backend';
  t.must('add', t.file([{ company: 'Example Widgets', title: 'Backend Engineer', url, desc: 'The whole posting of a billing engineer. '.repeat(60), found: 'We Work Remotely' }]));
  const r = t.j('paid', 'searches', t.file([{ tool: 'exa-contents', input: { urls: [url] } }]), '--read', url);
  assert.equal(t.calls(), 0, JSON.stringify(r));
});
