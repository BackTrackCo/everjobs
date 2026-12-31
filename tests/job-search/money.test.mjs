import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();

// The commands built here name the CLI found on PATH, so never this machine's own: they read `tenjin` unless a test puts a stub in place.
process.env.PATH = '/usr/bin:/bin';
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const money = await import(`${S}money.mjs`);
const qs = await import(`${S}questions.mjs`);
const report = await import(`${S}report.mjs`);
const ovl = await import(`${S}overlay.mjs`);
const DAY = 86400000;
const NOW = Date.parse('2026-12-02T10:00:00');
const empty = { rules: [], lessons: [] };
const profile = { search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' };
const J = (...a) => runJobs(home, a);
const reset = (extra = {}) => store.updateState((s) => { for (const k of ['money', 'contactsPlan', 'writing']) delete s[k]; Object.assign(s, store.emptyState(), extra); });
const eligible = { start: { moneyEligible: true } };
const fit = (i, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i}`, status: 'reviewed', mark: 'fit', company: `Co${i}`, employerPosting: null, ...over });

// the plan these tests price: a daily plan with no rule, so the months and amounts are the defaults
const plain = () => { for (const r of J('rules').json || []) J('rules', 'remove', r.id); J('profile', 'set', JSON.stringify({ frequency: 'daily' })); };
const FEATURE_LIST = ['sources', 'contacts', 'writing'];
const put = (s, ...jobs) => { for (const j of jobs) s.jobs[j.key] = j; return s; };

// ---- the setup choice ----------------------------------------------------------------------------------------------------

test('the empty answer, "none" and "free" typed in Other are the free path; text that is not feature IDs is refused and records nothing', () => {
  for (const words of [[], ['none'], ['free'], ['Free for now'], ['No']]) {
    reset({ ...eligible, tenjin: { status: 'missing' } });
    const r = J('money', 'pick', ...words);
    assert.equal(r.code, 0, r.stdout);
    assert.deepEqual([r.json.recorded, r.json.features], ['none', []], words.join(' '));
    const m = store.loadState().money;
    assert.deepEqual([m.answer, m.features, m.noDay], ['free', [], money.dayOf(Date.now())]);
    assert.equal(store.loadState().tenjinSetup || null, null);
  }
  // a declined feature is never turned on, and an unclear answer is neither a pick nor the free path: the agent asks once
  for (const words of [['Just job sources, no hiring managers'], ['maybe later, ask my cat'], ['Better', 'writing']]) {
    reset({ ...eligible, tenjin: { status: 'missing' } });
    const r = J('money', 'pick', ...words);
    assert.equal(r.code, 2, r.stdout);
    assert.match(r.json.error, /nothing was recorded/);
    assert.match(r.json.next, /never one they declined/);
    const s = store.loadState();
    assert.deepEqual([money.hasChoice(s), money.runningFeatures(s), s.tenjinSetup || null], [false, [], null], words.join(' '));
  }
  // IDs in any order, comma or space separated
  assert.deepEqual(money.parseFeatures(['writing,', 'sources']).features, ['sources', 'writing']);
  assert.deepEqual(money.parseFeatures(['sources,contacts,writing']).features, FEATURE_LIST);
  assert.deepEqual(money.parseFeatures(['Hiring', 'managers']).unrecognized, ['hiring', 'managers']);
  // the person sees the fee before picking: one time, above the options, and no option line names it
  const [card] = money.moneyQuestion({ profile: { frequency: 'daily' }, status: 'unfunded' }).questions;
  assert.equal(card.question.split('about a 5% fee to EverVerb').length, 2);
  for (const o of card.options) assert.doesNotMatch(o.description, /fee|%/);
});

test('a pick holds nothing while the payment is under way; each feature alone and all three record their features, amount and day', () => {
  for (const f of [['sources'], ['contacts'], ['writing'], ['sources', 'contacts', 'writing']]) {
    reset({ ...eligible, tenjin: { status: 'missing' } });
    plain();
    const r = J('money', 'pick', f.join(','));
    assert.equal(r.code, 0, r.stdout);
    assert.deepEqual([r.json.recorded, r.json.features], ['pick', f]);
    assert.equal(r.json.amount, money.fundAmount({ frequency: 'daily' }, ovl.loadOverlay(), f, Date.now()));
    const s = store.loadState();
    assert.deepEqual([s.money.answer, s.money.features, s.money.amount], ['pick', f, r.json.amount]);
    for (const x of f) assert.match(s.money.featuresAt[x], /^\d{4}-/, 'the day of the change');
    assert.equal(s.money.sourcesOff, !f.includes('sources'), 'sources run only when picked');
    assert.ok(!s.held.some((h) => h.reason === 'tenjin_setup'), 'the search does not wait for the payment');
    assert.match(s.tenjinSetup.at, /^\d{4}-/, 'the payment under way is recorded, for the line if it does not finish');
    assert.equal(s.money.budget.setBy, 'job-search');
    assert.equal(s.money.budget.usd, r.json.install.budget);
  }
  plain();
});

// ---- the install call: the parent runs it, so it is tested with a stub --------------------------------------------------------

test('static: nothing under scripts/ starts curl, sh or tenjin install; the only commands it runs are tenjin --version, tenjin balance --json and tenjin config get <limit> --json', () => {
  const root = path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'scripts');
  const files = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => path.join(root, f));
  const sites = [];
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    text.split('\n').forEach((line, i) => {
      if (/\b(spawnSync|spawn|execSync|execFileSync|execFile|exec)\(/.test(line) && !/^\s*\/\//.test(line)) sites.push(`${path.relative(root, f)}:${i + 1}: ${line.trim()}`);
      if (/['"`](curl|sh|bash|zsh)['"`]/.test(line) && /spawn|exec|run\(/.test(line)) assert.fail(`${f}:${i + 1} starts a shell or curl`);
    });
  }
  for (const s of sites) assert.doesNotMatch(s, /install|curl|\bsh\b/, s);
  const tj = fs.readFileSync(path.join(root, 'lib', 'tenjin.mjs'), 'utf8');
  assert.deepEqual([...tj.matchAll(/run\(bin, \[([^\]]*)\]/g)].map((m) => m[1]), ["'--version'", "'install', '--help'", "'balance', '--json'", "'config', 'get', key, '--json'"]);
  assert.doesNotMatch(tj, /'install'(?!, '--help')|'fund'/);
});

// ---- the measured figure, the proof and the runway ----------------------------------------------------------------------------

// A stub CLI whose live daily budget is a file the test can change, so ownership is decided from the live value.
const liveStub = (live, usd = 5) => {
  const dir = path.join(home, '.local', 'bin');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'live-budget'), String(live));
  fs.writeFileSync(path.join(dir, 'tenjin'), `#!/bin/sh\ncase "$1" in --version) echo "9.9.9";; balance) echo '{"ok":true,"data":{"balance":{"atomic":"${usd * 1e6}","usd":"${usd}"}}}';; config) echo "{\\"ok\\":true,\\"data\\":{\\"value\\":{\\"atomic\\":\\"0\\",\\"usd\\":\\"$(cat "${dir}/live-budget")\\"},\\"source\\":\\"file\\"}}";; *) exit 1;; esac\n`, { mode: 0o755 });
  return (v) => fs.writeFileSync(path.join(dir, 'live-budget'), String(v));
};
const dropStub = () => fs.rmSync(path.join(home, '.local', 'bin', 'tenjin'), { force: true });

test('the daily budget Job Search set is raised on a feature that spends more from the live value, never lowered, and never touched once the person owns it', () => {
  const run = (...a) => J(...a).json;
  reset({ ...eligible, tenjin: { status: 'missing' } });
  plain();
  run('rules', 'add', '--effect', 'period_max', '--value', '50', '--words', 'fifty jobs a round');
  const picked = run('money', 'pick', 'sources');
  const rec = store.loadState().money.budget;
  assert.deepEqual([rec.usd, rec.setBy], [picked.install.budget, 'job-search']);
  const set = liveStub(rec.usd);
  store.updateState((s) => { s.tenjin = { status: 'ready', balanceCents: 500 }; });
  assert.equal(run('money', 'budget').budgetRaise, undefined, 'the same features: no change');
  // a feature that spends more: writing raises it, and the command prints the raise
  const w = run('writing', 'on');
  assert.equal(w.on, true);
  assert.ok(w.budgetRaise.usd > rec.usd);
  assert.equal(w.budgetRaise.command, `tenjin config set sessionBudget ${w.budgetRaise.usd}`);
  assert.deepEqual(run('money', 'budget-set', String(w.budgetRaise.usd)), { recorded: true, usd: w.budgetRaise.usd });
  set(w.budgetRaise.usd);
  // turning it off never lowers it
  run('writing', 'off');
  assert.equal(run('money', 'budget').budgetRaise, undefined);
  assert.deepEqual(run('money', 'budget-set', '1'), { recorded: false });
  assert.equal(store.loadState().money.budget.usd, w.budgetRaise.usd);
  // a shorter interval is a higher plan: it raises the sources' budget
  J('profile', 'set', JSON.stringify({ frequency: 'every_60m' }));
  const up = run('money', 'budget').budgetRaise;
  assert.ok(up.usd > w.budgetRaise.usd || up.usd >= 1);
  // the person raised their own budget after a stop: the live value differs, so it is theirs and never lowered or raised again
  set(400);
  run('writing', 'on');
  assert.equal(run('money', 'budget').budgetRaise, undefined);
  assert.equal(store.loadState().money.budget.setBy, null, 'ownership released');
  set(w.budgetRaise.usd);
  assert.equal(run('money', 'budget').budgetRaise, undefined, 'never touched again, even when the values meet');
  // a person whose own limits came first
  reset({ ...eligible, tenjin: { status: 'ready' } });
  run('money', 'pick', 'sources');
  assert.equal(store.loadState().money.budget || null, null);
  assert.equal(run('money', 'budget').budgetRaise, undefined);
  assert.deepEqual(run('money', 'budget-set', '9'), { recorded: false });
  dropStub();
  plain();
});

test('no limit change in an unattended turn', () => {
  reset({ ...eligible, tenjin: { status: 'missing' } });
  J('money', 'pick', 'sources');
  liveStub(store.loadState().money.budget.usd);
  store.updateState((s) => { s.tenjin = { status: 'ready', balanceCents: 500 }; });
  J('profile', 'set', JSON.stringify({ frequency: 'every_60m' }));
  store.updateState((s) => { s.batch = { mode: 'unattended', openedAt: new Date().toISOString(), touchedAt: new Date().toISOString(), denied: [] }; });
  assert.equal(J('money', 'budget').json.budgetRaise, undefined);
  assert.equal(J('writing', 'on').code, 4, 'no install or funding in an unattended turn');
  assert.equal(J('writing', 'off').code, 0, 'a stop works in any turn');
  store.updateState((s) => { s.batch = null; });
  dropStub();
  J('profile', 'set', JSON.stringify({ frequency: 'daily' }));
});

// ---- review round: each blocking finding ------------------------------------------------------------------------------------------
const stubTenjin = (usd) => {
  const dir = path.join(home, '.local', 'bin');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tenjin'), `#!/bin/sh\ncase "$1" in --version) echo "9.9.9";; balance) echo '{"ok":true,"data":{"balance":{"atomic":"${Math.round(usd * 1e6)}","usd":"${usd}"}}}';; *) exit 1;; esac\n`, { mode: 0o755 });
  return dir;
};

test('J contacts count 0 stops the weekly picks: before the next batch, and with automatic work already queued; a manual request still works and the budget is not touched', async () => {
  const work = await import(`${S}work.mjs`);
  const setup = () => {
    reset({ ...eligible, tenjin: { status: 'missing' } });
    J('profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' }));
    J('contacts', 'count', '5');
    J('ask', 'money'); J('money', 'pick', 'sources,contacts');
    store.updateState((s) => { for (let i = 1; i <= 14; i++) { const j = fit(i, { employerPosting: { url: 'https://x', confidence: 'exact' }, fit: 100 - i }); s.jobs[j.key] = j; } });
  };
  const items = (at) => work.workList({ now: at }).items.filter((i) => i.reason === 'contacts_requested').map((i) => i.key);
  const t0 = Date.now();
  // stop before the next weekly batch: the first five are done, then the stop, day 7 queues nothing
  setup();
  const first = items(t0 + 1000);
  assert.equal(first.length, 5);
  store.updateState((s) => { for (const k of first) s.contacts[k] = [{ name: 'A Manager', title: 'Engineering Manager', source: 'https://x.test' }]; });
  const stop = J('contacts', 'count', '0');
  assert.equal(stop.code, 0);
  assert.equal(stop.json.stopped, true);
  assert.equal(store.loadState().contactsPlan.on, false);
  assert.equal(items(t0 + 7 * DAY + 60000).length, 0, 'day 7: nothing queued');
  assert.equal(items(t0 + 30 * DAY).length, 0, 'and nothing later');
  // the budget was not touched by the stop
  assert.equal(stop.json.budgetRaise, undefined);
  // a manual request still works
  const key = Object.keys(store.loadState().jobs).find((k) => !first.includes(k));
  J('contacts', 'request', key);
  assert.deepEqual(items(t0 + 8 * DAY), [key]);
  // stop with automatic work already queued and not started: it is gone, a started one and a manual one stay
  setup();
  const queued = items(t0 + 1000);
  assert.equal(queued.length, 5);
  store.updateState((s) => { s.contacts[queued[0]] = [{ name: 'A Manager', title: 'Engineering Manager', source: 'https://x.test' }]; });
  const manual = Object.keys(store.loadState().jobs).find((k) => !queued.includes(k));
  J('contacts', 'request', manual);
  const stop2 = J('contacts', 'count', 'off');
  assert.equal(stop2.json.removed, 4);
  assert.deepEqual(items(t0 + 2000), [manual], 'the queued automatic work is gone; the manual request stays');
  assert.ok(store.loadState().contactsRequested.includes(queued[0]), "the job whose contacts were found stays requested");
  assert.equal(items(t0 + 8 * DAY).length, 1, 'no new weekly batch');
  assert.equal(J('rules').json.find((r) => r.effect === 'contact_count').value, 5, 'the count rule is kept');
});

// ---- each feature's own switches -----------------------------------------------------------------------------------------------------

test('J sources off keeps the search on its free paths, also with Tenjin ready, and J sources on brings the paid sources back', async () => {
  const work = await import(`${S}work.mjs`);
  reset({ start: { firstAt: '2026-11-01T00:00:00Z' }, tenjin: { status: 'ready', balanceCents: 500 }, money: { answer: 'pick', features: ['sources', 'writing'] } });
  plain();
  const prof = { search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' };
  const search = (state) => work.buildWorkList(state, empty, NOW, prof).items.find((i) => i.reason === 'search_due');
  assert.equal(search(store.loadState()).routed, true);
  const off = J('sources', 'off').json;
  assert.deepEqual([off.on, off.feature], [false, 'sources']);
  assert.equal(money.sourcesOff(store.loadState()), true);
  assert.equal(search(store.loadState()).routed, false, 'the free search is due, not the routed round');
  assert.deepEqual(money.featuresOf(store.loadState()), ['writing'], 'the other features stay');
  const gate = J('search', 'paid', '--file', path.join(home, 'none.json'));
  assert.notEqual(gate.code, 0);
  stubTenjin(5);
  const read = J('route', '--read', 'k');
  assert.equal(read.json.why, 'paid sources are off', 'the paid read is skipped');
  assert.equal(J('sources', 'on').json.on, true);
  assert.equal(money.sourcesOff(store.loadState()), false);
  assert.equal(search(store.loadState()).routed, true);
  fs.rmSync(path.join(home, '.local', 'bin', 'tenjin'), { force: true });
  plain();
});

// ---- limits the person owns: an ask in place of a change -------------------------------------------------------------------------------
// A stub CLI with a live daily budget and a live per-call limit, each a file the test can change.
const limitStub = (budget, call = 1, usd = 500) => {
  const dir = path.join(home, '.local', 'bin');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'live-budget'), String(budget));
  fs.writeFileSync(path.join(dir, 'live-call'), String(call));
  fs.writeFileSync(path.join(dir, 'tenjin'), `#!/bin/sh\ncase "$1" in --version) echo "9.9.9";; balance) echo '{"ok":true,"data":{"balance":{"atomic":"${usd * 1e6}","usd":"${usd}"}}}';; config) case "$3" in maxAutoSpend) f=live-call;; *) f=live-budget;; esac; echo "{\\"ok\\":true,\\"data\\":{\\"value\\":{\\"atomic\\":\\"0\\",\\"usd\\":\\"$(cat "${dir}/$f")\\"},\\"source\\":\\"file\\"}}";; *) exit 1;; esac\n`, { mode: 0o755 });
};
const HOURLY = { frequency: 'every_60m' };
const readyOwn = (features, money = {}) => {
  reset({ ...eligible, tenjin: { status: 'ready', balanceCents: 50000 }, money: features ? { answer: 'pick', features, noDay: '2026-01-01', ...money } : { noDay: '2026-01-01' } });
  plain();
  J('profile', 'set', JSON.stringify(HOURLY));
};

test('a ready install with a low budget of its own gets one ask with the current and the needed value; a yes names the config command, a no changes nothing', () => {
  readyOwn(['sources', 'writing']);
  const need = money.budgetFor(HOURLY, ovl.loadOverlay(), ['sources', 'writing'], Date.now());
  assert.ok(need > 2);
  limitStub(2);
  const t = J('tenjin').json;
  assert.deepEqual([t.ask, t.kind], ['money', 'limit']);
  assert.equal(t.budgetRaise, undefined, 'Job Search never changes a limit it did not set');
  assert.match(t.question.questions[0].question, new RegExp(`^Your daily Tenjin limit is \\$2 and these features need about \\$${need}\\. Raise the daily limit\\?$`));
  assert.deepEqual(t.install.commands, [`tenjin config set sessionBudget ${need}`]);
  assert.equal(qs.validateAsk(t.question).length, 0);
  // the same ask comes from J ask money
  assert.equal(J('ask', 'money').json.kind, 'limit');
  // a yes: the parent runs the command; the ledger keeps the ask, and no feature changes
  assert.equal(J('tenjin', 'ask-done', 'yes', '--kind', 'limit').code, 0);
  const s = store.loadState();
  assert.deepEqual([s.money.asks.at(-1).kind, s.money.asks.at(-1).answer], ['limit', 'yes']);
  assert.deepEqual(s.money.features, ['sources', 'writing']);
  assert.equal(s.money.budget, undefined, 'no budget of Job Search\'s own is recorded');
  assert.equal(J('tenjin').json.ask, undefined, 'not asked again');
  // a no on a fresh state: nothing changes, the report says the limit held the features back, and there is no ask on that day or after
  readyOwn(['sources', 'writing']);
  limitStub(2);
  assert.equal(J('tenjin').json.kind, 'limit');
  assert.equal(J('tenjin', 'ask-done', 'no', '--kind', 'limit').code, 0);
  const after = store.loadState();
  assert.equal(after.money.noDay, money.dayOf(Date.now()));
  assert.deepEqual(after.money.features, ['sources', 'writing']);
  assert.deepEqual(after.money.limited.budget, { from: 2, usd: need }, 'kept for the report');
  assert.equal(J('tenjin').json.ask, undefined, 'none on the day of a no');
  assert.match(J('report', '--all').stdout, new RegExp(`Your Tenjin limit held some paid work back: the daily limit is \\$2 and these features need about \\$${need}\\.`));
  dropStub();
});

// ---- a change that moves the cost: the new month, and the asks that are due now ------------------------------------------------------------
const dailyOwn = (features, { balance = 50000, budget, money = {} } = {}) => {
  reset({ ...eligible, tenjin: { status: 'ready', balanceCents: balance }, money: { answer: 'pick', features, noDay: '2026-01-01', ...(budget ? { budget } : {}), ...money } });
  plain();
};

// ---- a ready Tenjin is asked the same question; no choice and an empty pick are all off ----------------------------------------------

test('no choice yet is all off: the free paths run, nothing paid runs, and the next attended turn asks', async () => {
  const work = await import(`${S}work.mjs`);
  reset({ start: { firstAt: '2026-11-01T00:00:00Z' }, tenjin: { status: 'ready', balanceCents: 50000 }, contactsPlan: { on: true, since: '2026-11-01T00:00:00Z', lastAt: null } });
  const s = store.loadState();
  assert.equal(money.hasChoice(s), false);
  assert.deepEqual(money.runningFeatures(s), [], 'the weekly plan does not turn contacts on');
  assert.equal(money.sourcesOff(s), true);
  assert.equal(money.runwayAsk(s, { frequency: 'daily' }, empty, Date.now(), { attended: true }), null);
  assert.deepEqual(work.weeklyContacts(store.loadState(), empty, Date.now()), [], 'no weekly hiring managers before a pick');
  const item = work.buildWorkList(s, empty, Date.now(), profile).items.find((i) => i.reason === 'search_due');
  assert.equal(item.routed, false, 'no routed round before a pick');
  assert.equal(work.askFirst(s, 'daily_search').kind, 'setup', 'asked at the next attended turn');
  assert.equal(work.askFirst(s, 'daily_search', { unattended: true }), null, 'never in an unattended turn');
  // an older state that still maps add5 and add10 keeps its sources and contacts; free is none
  assert.deepEqual(money.runningFeatures({ ...s, money: { answer: 'add5' } }), ['sources']);
  assert.deepEqual(money.runningFeatures({ ...s, money: { answer: 'add10' } }), ['sources', 'contacts']);
  assert.deepEqual(money.runningFeatures({ ...s, money: { answer: 'free' } }), []);
});

test('a pick that leaves hiring managers out clears the queued automatic lookups, keeps the manual ones, and a lookup queued before is never offered or routed', async () => {
  const work = await import(`${S}work.mjs`);
  dailyOwn(['sources', 'contacts'], { balance: 50000 });
  store.updateState((s) => {
    s.contactsPlan = { on: true, since: '2026-12-01T00:00:00Z', lastAt: '2026-12-02T00:00:00Z', auto: [fit(1).key, fit(2).key] };
    s.contactsRequested = [fit(1).key, fit(2).key, fit(3).key]; // 1 and 2 queued by the weekly plan, 3 asked for by the person
    put(s, fit(1), fit(2), fit(3));
  });
  const keysOf = () => store.loadState().contactsRequested;
  // state queued before the fix: contacts are off already, the automatic lookups are still in the queue
  store.updateState((s) => { s.money = { ...s.money, features: ['sources'] }; });
  const items = () => J('work').json.items.filter((i) => i.reason === 'contacts_requested').map((i) => i.key);
  assert.deepEqual(items(), [fit(3).key], 'the automatic lookups are not offered while hiring managers are off');
  assert.deepEqual(work.lookupKeys(store.loadState()), [fit(3).key]);
  // the new pick that excludes contacts clears them
  store.updateState((s) => { s.money = { ...s.money, features: ['sources', 'contacts'] }; });
  assert.equal(J('money', 'pick', 'sources').code, 0);
  assert.deepEqual(keysOf(), [fit(3).key], 'the unstarted automatic lookups are gone, the manual one stays');
  assert.equal(store.loadState().contactsPlan.on, false);
  // none does the same
  dailyOwn(['sources', 'contacts']);
  store.updateState((s) => { s.contactsPlan = { on: true, auto: [fit(1).key] }; s.contactsRequested = [fit(1).key, fit(3).key]; put(s, fit(1), fit(3)); });
  assert.equal(J('money', 'pick', 'none').code, 0);
  assert.deepEqual(keysOf(), [fit(3).key]);
  // with the balance restored, the route command still refuses an automatic lookup while hiring managers are off
  store.updateState((s) => { s.tenjin = { status: 'ready', balanceCents: 50000 }; s.contactsRequested = [fit(1).key, fit(3).key]; s.contactsPlan = { on: false, auto: [fit(1).key] }; });
  stubTenjin(500);
  const r = J('contacts', 'route', fit(1).key);
  assert.ok(!(r.json.routed || []).some((l) => l.job === fit(1).key && l.status !== 'not_searched'), 'the automatic lookup is not sent to the router');
  dropStub();
});
