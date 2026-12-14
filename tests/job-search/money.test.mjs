import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const money = await import(`${S}money.mjs`);
const prices = await import(`${S}prices.mjs`);
const qs = await import(`${S}questions.mjs`);
const report = await import(`${S}report.mjs`);
const tenjinLib = await import(`${S}tenjin.mjs`);
const ovl = await import(`${S}overlay.mjs`);
const ing = await import(`${S}ingest.mjs`);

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
// A person who picked Stay free at setup today, whose first search found `found` fit jobs: the aim is the recommended 20 (no rule set).
const shortFirst = (status, found = 2) => {
  plain();
  const now = new Date().toISOString();
  reset({ tenjin: { status }, start: { firstAt: now }, money: { answer: 'free', features: [], noDay: money.dayOf(Date.now()) } });
  store.updateState((s) => { s.search.history = [{ id: 's1', kind: 'sweep', at: now }]; for (let i = 0; i < found; i++) put(s, fit(900 + i, { firstSeen: now })); });
};
// The Paid extras page of the card after the pick (`J ask after-pick`), or null when the card has none.
const extrasPage = (card) => { for (const c of card.cards || []) { const i = c.ids.indexOf('more_sources'); if (i >= 0) return c.questions[i]; } return null; };

// ---- the setup choice ----------------------------------------------------------------------------------------------------
test('J ask money: the paid extras card, an option for each feature with its own month, and Stay free; no amount, no total', () => {
  reset({ ...eligible, tenjin: { status: 'missing' } });
  plain();
  const r = J('ask', 'money');
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(qs.validateAsk(r.json), []);
  const [x] = r.json.questions;
  assert.equal(x.multiSelect, true);
  assert.equal(x.header, 'Paid extras');
  assert.deepEqual(x.options.map((o) => o.label), ['More job sources (Recommended)', 'Hiring managers', 'Better writing', 'Stay free']);
  const months = prices.featureMonths({ frequency: 'daily' }, ovl.loadOverlay(), Date.now());
  x.options.slice(0, 3).forEach((o, i) => {
    assert.ok(o.description.endsWith(`About ${prices.dollars(months[FEATURE_LIST[i]])} a month.`), o.description);
    assert.equal((o.description.match(/\$/g) || []).length, 1, 'its own month and nothing else about money');
  });
  assert.doesNotMatch(x.options[3].description, /\$/, 'Stay free costs nothing');
  assert.doesNotMatch(x.question, /\$|total|tier/i, 'the question shows no amount, no total and no tier');
  assert.equal(x.question, money.MONEY_QUESTION + money.INSTALLER_SENTENCE, 'a missing Tenjin: the card says a pick installs it');
  assert.deepEqual(money.parseFeatures(['Stay free']), { features: [], unrecognized: [] }, 'the Stay free label is the free path');
  assert.doesNotMatch(JSON.stringify(r.json), /neon/i, 'nothing the person sees names Neon');
  assert.equal(r.json.install, undefined, 'no amount before the pick');
  assert.equal(r.json.budgets, undefined);
  assert.doesNotMatch(JSON.stringify(r.json.questions), /limit|\$1 a call|\$5 a day/i, 'a skill install shows no limits');
});

test('J ask money: "As many as possible" raises the months; unfunded names no installer; outdated names the update and the installer', () => {
  reset({ ...eligible, tenjin: { status: 'unfunded' } });
  plain();
  const monthOf = (q, i) => Number(q.options[i].description.match(/About \$(\d+\.\d\d) a month/)[1]);
  const base = J('ask', 'money').json.questions[0];
  J('start', 'record', '--mode', 'attended', '--frequency', 'daily', '--no-limit', '--where', 'employer');
  store.updateState((s) => { s.tenjin = { status: 'unfunded' }; });
  const all = J('ask', 'money').json.questions[0];
  assert.deepEqual(all.options.map((o) => o.label), base.options.map((o) => o.label));
  assert.ok(monthOf(all, 0) > monthOf(base, 0) && monthOf(all, 2) > monthOf(base, 2));
  assert.equal(all.question, money.MONEY_QUESTION, 'an installed Tenjin: no installer sentence');
  store.updateState((s) => { s.tenjin = { status: 'outdated', version: '0.1.0-alpha.20' }; });
  const o = J('ask', 'money').json.questions[0];
  assert.match(o.question, /^Your Tenjin \(0\.1\.0-alpha\.20\) is out of date, so I update it first\./);
  assert.ok(o.question.endsWith(money.INSTALLER_SENTENCE), 'an outdated Tenjin: the installer sentence too');
});

test('J ask money asks a ready Tenjin and an older state too, asks nothing once the choice was made, and never in an unattended turn', () => {
  reset({ ...eligible, tenjin: { status: 'ready' } });
  assert.notEqual(J('ask', 'money').json.asked, false, 'a ready Tenjin gets the same question');
  reset({ tenjin: { status: 'missing' } });
  assert.notEqual(J('ask', 'money').json.asked, false, 'an older state with no pick is asked');
  reset({ ...eligible, tenjin: { status: 'missing' } });
  store.updateState((s) => { s.batch = { mode: 'unattended', openedAt: new Date().toISOString(), touchedAt: new Date().toISOString(), denied: [] }; });
  assert.equal(J('ask', 'money').code, 4);
  assert.equal(J('money', 'pick', 'sources').code, 4, 'no pick in an unattended turn');
  store.updateState((s) => { s.batch = null; });
  assert.equal(J('money', 'pick', 'none').code, 0);
  assert.equal(J('ask', 'money').json.asked, false, 'the choice is made once');
});

test('Stay free, the empty answer, "none" and "free" typed in Other are the free path; text that is not feature IDs is refused and records nothing', () => {
  for (const words of [[], ['none'], ['free'], ['Free for now'], ['No'], ['Stay', 'free'], ['Stay free']]) {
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
test('the install command that the pick prints runs with the computed amount and the budget of the picked features only (stub tenjin)', () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'stub-bin-'));
  const log = path.join(bin, 'args.txt');
  // a stand-in for curl serves an installer that, like the real one, passes its arguments to `tenjin install`: no network
  fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/sh\nprintf '%s\\n' 'printf "install %s\\\\n" "$*" >> "${log}"'\n`, { mode: 0o755 });
  const picks = [];
  for (const f of ['sources', 'sources,writing']) {
    reset({ ...eligible, tenjin: { status: 'missing' } });
    plain();
    const { install, amount } = J('money', 'pick', f).json;
    picks.push({ install, amount });
    const r = spawnSync('/bin/sh', ['-c', install.command], { env: { PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), picks.map((p) => `install --max-auto-spend 1 --session-budget ${p.install.budget} --fund ${p.amount} --no-router`), 'the installer got the flags once');
  assert.ok(picks[1].install.budget > picks[0].install.budget, 'a pick with writing is sized larger');
  assert.equal(money.installCommand(5, 3, 'darwin'), 'curl -fsSL https://tenjin.sh/install.sh | sh -s -- --max-auto-spend 1 --session-budget 3 --fund 5 --no-router');
  assert.equal(money.installCommand(5, 3, 'win32'), '& ([scriptblock]::Create((irm https://tenjin.sh/install.ps1))) --max-auto-spend 1 --session-budget 3 --fund 5 --no-router');
  assert.equal(money.budgetCommand(4), 'tenjin config set sessionBudget 4');
});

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
test('the measured 30-day figure replaces the estimate after 7 days of use', () => {
  const s = store.emptyState();
  s.tenjin = { status: 'ready' };
  s.money = { answer: 'pick', features: ['sources'], asks: [] };
  const est = money.monthCents(s, profile, empty, NOW);
  assert.deepEqual([est.measured, est.cents > 0], [false, true]);
  const paid = (daysAgo) => ({ id: `s${daysAgo}`, kind: 'paid', paid: true, tool: 'exa-search', at: new Date(NOW - daysAgo * DAY).toISOString() });
  s.search.history = [paid(3), paid(2)];
  assert.equal(money.monthCents(s, profile, empty, NOW).measured, false, 'three days of use');
  s.search.history = [paid(10), paid(9), paid(2)];
  s.paidCalls = [{ need: 'careers_page', cents: 0.6, at: new Date(NOW - 8 * DAY).toISOString() }];
  const m = money.monthCents(s, profile, empty, NOW);
  assert.equal(m.measured, true);
  // 3 searches at 0.4 cents plus one call of 0.6 cents over 10 days, as 30 days
  assert.equal(m.cents, Math.round(((3 * 0.4 + 0.6) / 10) * 30 * 10) / 10);
});

test('recordPaidCall keeps routed needs; the searches of the history are not counted twice', () => {
  const s = store.emptyState();
  money.recordPaidCall(s, 'careers_page', NOW);
  money.recordPaidCall(s, 'board_search', NOW);
  money.recordPaidCall(s, 'not_a_need', NOW);
  assert.deepEqual(s.paidCalls.map((c) => [c.need, c.cents]), [['careers_page', 0.6]]);
  assert.equal(typeof ing.ingest, 'function');
});

test('the report with Tenjin ready: the proof counts fit jobs found only by paid searches, and the runway needs a readable balance', () => {
  const s = store.emptyState();
  s.tenjin = { status: 'ready', balanceCents: 400 };
  s.money = { answer: 'pick', features: ['sources'] };
  s.search.history = [{ id: 's1', paid: true, tool: 'exa-search', at: new Date(NOW - DAY).toISOString() }, { id: 's2', paid: false, kind: 'sweep', at: new Date(NOW - DAY).toISOString() }, { id: 's3', paid: true, tool: 'exa-search', at: new Date(NOW - DAY).toISOString() }];
  put(s, fit(1, { foundBy: 's1' }), fit(2, { foundBy: 's1', alsoFoundBy: ['hn'] }), fit(3, { foundBy: 's1', alsoFoundBy: ['s3'] }), fit(6, { foundBy: 's1', alsoFoundBy: ['s2'] }), fit(4, { foundBy: 'hn' }), fit(5, { foundBy: 's1', mark: 'possible' }));
  const p = money.proofOf(s, NOW);
  assert.deepEqual([p.only, p.fit], [2, 5], 'a possible job is not counted, and a job a free source also found is not "only"');
  const { lines } = money.moneyLines(s, profile, empty, NOW);
  assert.match(lines[0], /^2 of your 5 fit jobs were found only by Tenjin's searches, for 0\.8¢\.$/);
  assert.match(lines[1], /^Tenjin: 0\.8¢ in the last 30 days, \$4\.00 left, about \d+ months at this pace \(an estimate until a week of use\)\.$/);
  s.tenjin.balanceCents = null;
  assert.equal(money.moneyLines(s, profile, empty, NOW).lines.length, 1, 'no runway line when the balance cannot be read');
  assert.equal(money.runwayOf(s, profile, empty, NOW), null);
  assert.match(report.renderReport(s, empty, { now: NOW, moneyLines: lines }), /found only by Tenjin's searches/);
});

test('the balance is read in cents by the Tenjin check', () => {
  const run = (cmd, args) => (args[0] === '--version' ? { code: 0, stdout: '0.1.0-alpha.40' } : args[0] === 'install' ? { code: 0, stdout: '--fund <usd>' } : { code: 0, stdout: JSON.stringify({ ok: true, data: { balance: { atomic: '3500000', usd: '3.50' } } }) });
  const h = tenjinLib.hintState({ run, bin: 'tenjin' });
  assert.deepEqual([h.status, h.balanceCents], ['ready', 350]);
  const unreadable = (cmd, args) => (args[0] === '--version' ? { code: 0, stdout: '0.1.0-alpha.40' } : args[0] === 'install' ? { code: 0, stdout: '--fund <usd>' } : { code: 1, stdout: 'x' });
  assert.equal(tenjinLib.hintState({ run: unreadable, bin: 'tenjin' }).balanceCents, null);
});

test('the runway ask: under 14 days, once while low, in an attended turn only, and again after the runway recovers', () => {
  const s = store.emptyState();
  s.tenjin = { status: 'ready', balanceCents: 5 };
  s.money = { answer: 'pick', features: ['sources'] };
  const ask = (state, attended = true) => money.runwayAsk(state, profile, empty, NOW, { attended });
  const a = ask(s);
  assert.equal(a.kind, 'runway');
  assert.match(a.question.questions[0].question, /^Your Tenjin balance is \$0\.05 and lasts about \d+ more days? at this pace\. Add \$5 once so that it lasts about 3 months\?$/);
  assert.equal(ask(s, false), null, 'never in a woken turn');
  s.money = money.recordAnswer(s, 'no', NOW, 'runway');
  assert.equal(ask(s), null, 'once');
  s.tenjin.balanceCents = 100000;
  assert.equal(ask({ ...s, money: { ...s.money, runwayLow: false } }), null, 'a long runway asks nothing');
  const never = store.emptyState();
  never.tenjin = { status: 'ready', balanceCents: null };
  assert.equal(ask(never), null, 'never only at zero, and never on an unreadable balance');
});

test('the text after the install pins the funding step, the Terms line, the fee sentence and no limits', () => {
  reset({ ...eligible, tenjin: { status: 'missing' } });
  const { install } = J('money', 'pick', 'sources').json;
  assert.match(install.steps, /run the funding step.s own command .*then follow that command.s own next step \(Pay in the browser\)/);
  assert.match(install.steps, /relay the Terms and Privacy line as the install output asks/);
  assert.ok(install.steps.includes('"Tenjin charges 15% of the estimated tool cost for paid recommendations. Tool use is billed separately."'), 'the fee sentence, in the same message');
  assert.equal(money.FEE_SENTENCE.split('. ').length, 2, 'two sentences only; the limits sentence is not carried');
  assert.doesNotMatch(money.FEE_SENTENCE, /limit/i);
  assert.match(install.steps, /Never relay the receipt's limits line, and name no limit unless the person asks or a limit stops a call; give the month and the runway in its place/);
  assert.equal(install.say, money.paymentSay('missing', { features: ['sources'], searchNow: true }), 'the setup pick: the free search starts now');
  assert.equal(install.amountLine, null, 'the Pay page shows the amount');
  assert.match(install.steps, /`tenjin balance --wait`.*`run_in_background: true`.*start the free search at once \(J work\): nothing waits for the payment/, 'the search never waits for the payment');
});

test('the installed-CLI path passes no limit, and the person sees no limit in the question or after the install', () => {
  reset({ ...eligible, tenjin: { status: 'unfunded' } });
  const q = J('ask', 'money').json;
  assert.doesNotMatch(JSON.stringify(q.questions), /budget|limit|\$1 a call|a day/i);
  const r = J('money', 'pick', 'sources,contacts').json;
  assert.equal(r.install.command, `tenjin fund ${r.amount}`);
  assert.equal(r.install.budget, null);
  assert.equal(store.loadState().money.budget || null, null, 'a CLI that is installed keeps the person\'s own limits');
  reset({ ...eligible, tenjin: { status: 'missing' } });
  const m = J('ask', 'money').json;
  assert.doesNotMatch(JSON.stringify(m.questions), /budget|limit|\$1 a call|a day/i);
  assert.doesNotMatch(J('money', 'pick', 'sources').json.install.steps, /session-budget|max-auto-spend/, 'the steps name no limit flag');
});

// A stub CLI whose live daily budget is a file the test can change, so ownership is decided from the live value.
const liveStub = (live, usd = 5) => {
  const dir = path.join(home, '.local', 'bin');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'live-budget'), String(live));
  fs.writeFileSync(path.join(dir, 'tenjin'), `#!/bin/sh\ncase "$1" in --version) echo "9.9.9";; balance) echo '{"ok":true,"data":{"balance":{"atomic":"${usd * 1e6}","usd":"${usd}"}}}';; config) echo "{\\"ok\\":true,\\"data\\":{\\"value\\":{\\"atomic\\":\\"0\\",\\"usd\\":\\"$(cat "${dir}/live-budget")\\"},\\"source\\":\\"file\\"}}";; *) exit 1;; esac\n`, { mode: 0o755 });
  return (v) => fs.writeFileSync(path.join(dir, 'live-budget'), String(v));
};
const dropStub = () => fs.rmSync(path.join(home, '.local', 'bin', 'tenjin'), { force: true });

test('only a missing CLI gets limits; an outdated one is refreshed and funded with no limit flag and no budget of Job Search\'s own', () => {
  reset({ ...eligible, tenjin: { status: 'outdated', version: '0.1.0-alpha.20' } });
  const o = J('money', 'pick', 'sources').json;
  assert.equal(o.install.command, `curl -fsSL https://tenjin.sh/install.sh | sh -s -- --refresh --yes && tenjin fund ${o.amount}`);
  assert.doesNotMatch(o.install.command, /--max-auto-spend|--session-budget/);
  assert.match(o.install.steps, /do not relay or follow the funding step the refresh returns/);
  assert.doesNotMatch(o.install.steps, /follow the funding step it returns/);
  assert.equal(o.install.budget, null);
  assert.equal(store.loadState().money.budget || null, null, 'no Job Search budget on an outdated CLI');
  // a yes on the Paid extras page after the pick, on an outdated CLI, records none either
  shortFirst('outdated');
  J('ask', 'after-pick');
  assert.equal(J('money', 'more', 'yes').json.recorded, 'pick');
  assert.equal(store.loadState().money.budget || null, null);
  // a missing CLI: the limits are Job Search's own and are recorded
  reset({ ...eligible, tenjin: { status: 'missing' } });
  const fresh = J('money', 'pick', 'sources').json;
  assert.match(fresh.install.steps, /do not ask the funding question the install returns/, 'a fresh install: --fund names the amount, so the question is not asked again');
  assert.equal(store.loadState().money.budget.setBy, 'job-search');
  shortFirst('missing');
  J('ask', 'after-pick');
  J('money', 'more', 'yes');
  assert.equal(store.loadState().money.budget.setBy, 'job-search');
  assert.deepEqual(store.loadState().money.features, ['sources'], 'a yes on the Paid extras page turns on more job sources');
});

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

test('the raise is printed on output the parent reads: a hiring-manager count for every fit job prints its sized budget, and J tenjin prints a due raise', () => {
  reset({ ...eligible, tenjin: { status: 'missing' } });
  plain();
  J('rules', 'add', '--effect', 'period_max', '--value', '50', '--words', 'fifty jobs a round');
  J('money', 'pick', 'sources,contacts');
  const rec = store.loadState().money.budget;
  liveStub(rec.usd);
  store.updateState((s) => { s.tenjin = { status: 'ready', balanceCents: 500 }; });
  const c = J('contacts', 'count', 'all').json;
  const want = money.budgetFor({ frequency: 'daily' }, { rules: [{ effect: 'contact_count', value: 'all' }, { effect: 'period_max', value: 50 }] }, ['sources', 'contacts'], Date.now());
  assert.equal(c.budgetRaise.usd, want);
  assert.equal(c.budgetRaise.command, `tenjin config set sessionBudget ${want}`);
  assert.equal(J('tenjin').json.budgetRaise.usd, want, 'J tenjin carries it too');
  J('rules', 'remove', c.id || 'x');
  dropStub();
});

test('a yes to the runway ask records no payment under way and no hold', () => {
  reset({ tenjin: { status: 'ready', balanceCents: 5 } });
  assert.equal(J('tenjin', 'ask-done', 'yes', '--kind', 'runway').code, 0);
  const s = store.loadState();
  assert.equal(s.held.some((h) => h.reason === 'tenjin_setup'), false);
  assert.equal(s.tenjinSetup || null, null);
});

test('the outdated line is the only Tenjin line: said once, recorded where printed, and only to a person whose picked features it stops', () => {
  const profileJson = JSON.stringify({ search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' });
  const search = (w) => (w.items || []).find((i) => i.reason === 'search_due');
  // a person without Tenjin gets no line at any moment, and nothing is recorded
  reset({ tenjin: { status: 'missing' }, money: { answer: 'free', features: [], noDay: '2026-01-01' } });
  J('profile', 'set', profileJson);
  const free = search(J('work').json);
  assert.ok(free, 'the free search is due');
  assert.equal(free.hint, null);
  const r = J('resume', 'set', '--url', 'https://www.linkedin.com/in/pat');
  assert.equal(r.json.hint, undefined, 'a LinkedIn link offers no install');
  assert.notEqual(r.json.ask, 'linkedin_install');
  assert.deepEqual((store.loadState().money || {}).hints || {}, {});
  // an outdated Tenjin that a picked feature runs on: the line once
  reset({ tenjin: { status: 'outdated', version: '0.1.0-alpha.20' }, money: { answer: 'pick', features: ['sources'] } });
  J('profile', 'set', profileJson);
  assert.match(search(J('work').json).hint.line, /\(0\.1\.0-alpha\.20\) is out of date/);
  assert.ok(store.loadState().money.hints.outdated, 'printed, so recorded');
  assert.equal(search(J('work').json).hint, null, 'once');
  // an outdated Tenjin with nothing picked stops nothing: no line
  reset({ tenjin: { status: 'outdated', version: '0.1.0-alpha.20' }, money: { answer: 'free', features: [] } });
  J('profile', 'set', profileJson);
  assert.equal(search(J('work').json).hint, null);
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

test('a person without Tenjin gets no money line and no Tenjin line in any report; with Tenjin ready the proof and the runway reach the short report', () => {
  reset({ tenjin: { status: 'missing' }, start: { moneyEligible: true }, money: { answer: 'free', noDay: '2026-01-01' } });
  store.updateState((s) => { for (let i = 1; i <= 3; i++) { const j = fit(i, { employerPosting: null }); s.jobs[j.key] = j; } });
  J('profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' }));
  assert.doesNotMatch(J('report').stdout, /Tenjin/, 'no weekly line and no footer');
  assert.doesNotMatch(J('report', '--all').stdout, /would add|not installed|set it up|look up (its|their) page/i);
  // with Tenjin ready the proof and the runway reach the short report
  reset({ tenjin: { status: 'ready', balanceCents: 400 }, money: { answer: 'pick', features: ['sources'] } });
  store.updateState((s) => { s.search.history = [{ id: 's1', paid: true, tool: 'exa-search', at: new Date().toISOString() }]; const j = fit(1, { foundBy: 's1' }); s.jobs[j.key] = j; });
  const ready = J('report').stdout;
  assert.match(ready, /found only by Tenjin's searches/);
  assert.match(ready, /Tenjin: .* left, /);
});

test('no text served at a start points to the removed ask command or says to ask outside the ledger', () => {
  const root = path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start');
  const files = fs.readdirSync(root, { recursive: true }).filter((f) => /\.(md|mjs)$/.test(f) && f !== 'CHANGES.md').map((f) => path.join(root, f));
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /J ask tenjin|ask: tenjin|on `askTenjin`/, f);
  reset({ ...eligible, tenjin: { status: 'missing' } });
  const t = J('tenjin');
  assert.doesNotMatch(JSON.stringify(t.json), /J ask tenjin|ask via J search plan/);
  assert.equal(J('ask', 'bogus').code, 2);
  assert.doesNotMatch(J('ask', 'bogus').stdout, /tenjin --json/);
});

test('after Stay free nothing at any moment asks for money: the application-page lookup, the search plan and a left contacts item run free', () => {
  const threeDaysAgo = new Date(Date.now() - 3 * DAY).toISOString().slice(0, 10);
  reset({ tenjin: { status: 'missing' }, start: { moneyEligible: true }, money: { answer: 'free', features: [], noDay: threeDaysAgo } });
  store.updateState((s) => { for (let i = 1; i <= 2; i++) { const j = fit(i, { employerPosting: null, unresolved: 'no_board' }); s.jobs[j.key] = j; } s.contactsRequested = [fit(1).key]; });
  J('profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Berlin' } }));
  const items = J('work').json.items;
  assert.ok(items.some((i) => i.reason === 'employer_page'));
  for (const i of items) { assert.equal(i.ask, undefined, i.reason); assert.ok(!i.hint, i.reason); }
  for (const i of items.filter((x) => x.reason === 'employer_page')) assert.ok(i.gate, 'the free lookup keeps its task text');
  const plan = J('search', 'plan').json;
  assert.equal(plan.ask, undefined);
  assert.ok(plan.queries || plan.slices || Object.keys(plan).length, 'the free queries');
  const left = J('leave', `contacts:${fit(1).key}`, '--reason', 'none_found').json;
  assert.equal(left.askTenjin, undefined);
  // with no choice yet, the paid extras card comes first, in place of the free task text
  reset({ tenjin: { status: 'missing' }, start: { moneyEligible: true } });
  store.updateState((s) => { const j = fit(1, { employerPosting: null, unresolved: 'no_board' }); s.jobs[j.key] = j; });
  const first = J('work').json.items.find((i) => i.reason === 'employer_page');
  assert.deepEqual([first.ask.ask, first.ask.kind, first.gate], ['money', 'setup', undefined]);
});

test('ask 2 reads the first search: its aim for the first period, and the fit jobs first seen in that period', () => {
  const prof = { search: { role: 'e', place: 'Berlin' }, frequency: 'daily' };
  const today = new Date(NOW).toISOString();
  const tomorrow = new Date(NOW + DAY).toISOString();
  const base = () => { const s = store.emptyState(); s.start = { firstAt: today }; return s; };
  const s = base();
  put(s, fit(1, { firstSeen: today }), fit(2, { firstSeen: today }));
  assert.equal(money.firstSearchShort(s, prof, empty), null, 'no search ran in the first period yet: no claim');
  s.search.history = [{ id: 's1', kind: 'sweep', at: today }];
  assert.deepEqual(money.firstSearchShort(s, prof, empty), { found: 2, aimed: 20 }, 'the recommended first size');
  put(s, fit(3, { firstSeen: today, mark: 'possible' }), fit(4, { firstSeen: tomorrow }), fit(5, { firstSeen: today, status: 'skipped' }));
  assert.deepEqual(money.firstSearchShort(s, prof, empty), { found: 3, aimed: 20 }, 'a possible job and a later one do not count; a fit job the person skipped was still found');
  const at = new Date(NOW).toISOString().slice(0, 10);
  const catchUp = { rules: [{ id: 'p', effect: 'period_max', value: { catchUp: 4, perRound: 2, at: today }, words: 'n', date: at }], lessons: [] };
  assert.deepEqual(money.firstSearchShort(s, prof, catchUp), { found: 3, aimed: 4 }, 'the person\'s own number for the first period');
  assert.equal(money.firstSearchShort(s, prof, { rules: [{ id: 'p', effect: 'period_max', value: 3, words: 'n', date: at }], lessons: [] }), null, 'the aim was met');
  assert.equal(money.firstSearchShort(s, prof, { rules: [{ id: 'p', effect: 'period_max', value: 'none', words: 'n', date: at }], lessons: [] }), null, '"As many as possible" aims at no number');
  assert.equal(money.firstSearchShort({ ...s, start: {} }, prof, empty), null, 'no start, no first search');
});

test('ask 2 is the last page of the card after the pick: only after Stay free with a short first search, in an attended turn, once; either answer ends it', () => {
  const page = () => extrasPage(J('ask', 'after-pick').json);
  const more = (s) => money.moneyOf(s).asks.filter((a) => a.kind === money.MORE_SOURCES).map((a) => a.answer);
  shortFirst('missing');
  const amount = money.fundAmount({ frequency: 'daily' }, empty, ['sources'], Date.now());
  assert.ok(amount >= money.MIN_FUND);
  assert.equal(J('money', 'more', 'yes').json.recorded, false, 'nothing to answer before the page was shown');
  const card = J('ask', 'after-pick').json;
  const last = card.cards.at(-1);
  assert.equal(last.ids.at(-1), money.MORE_SOURCES, 'the last page of the card');
  const x = last.questions.at(-1);
  assert.deepEqual([x.header, x.multiSelect], ['Paid extras', false]);
  assert.deepEqual(x.options.map((o) => o.label), [`Add more job sources, $${amount} once`, 'No thanks'], 'the pick\'s own amount');
  assert.match(x.question, new RegExp(`^Your free search found 2 of the 20 jobs I aimed for\\..*about \\${prices.dollars(prices.featureMonths({ frequency: 'daily' }, empty, Date.now()).sources)} a month\\. Add them with \\$${amount} once\\?`));
  assert.match(x.options[0].description, /tenjin\.sh/, 'a missing Tenjin: the option says it installs Tenjin');
  assert.match(card.next, /J money more yes\|no/);
  assert.deepEqual(more(store.loadState()), [null], 'printed, so asked');
  assert.equal(page(), null, 'once: the card printed again has no such page, answered or not');
  // no thanks: never again
  assert.equal(J('money', 'more', 'no').json.recorded, 'no');
  assert.equal(page(), null);
  assert.equal(J('money', 'more', 'yes').json.recorded, false, 'a late yes to an ask that is over records nothing');
  assert.deepEqual(money.runningFeatures(store.loadState()), []);
  // who never sees it
  const notDue = (label, setup) => { shortFirst('missing'); store.updateState(setup); assert.equal(page(), null, label); assert.deepEqual(more(store.loadState()), [], `${label}: nothing recorded`); };
  notDue('paid extras picked at setup', (s) => { s.money = { answer: 'pick', features: ['sources'] }; });
  notDue('the setup card not answered yet', (s) => { s.money = {}; });
  notDue('more job sources turned on since', (s) => { s.money = { ...s.money, features: ['sources'] }; });
  notDue('the first search met its aim', (s) => { for (let i = 0; i < 20; i++) put(s, fit(800 + i, { firstSeen: s.start.firstAt })); });
  notDue('a ready Tenjin whose balance covers it adds nothing', (s) => { s.tenjin = { status: 'ready', balanceCents: 100000 }; });
  shortFirst('missing');
  store.updateState((s) => { s.batch = { mode: 'unattended', openedAt: new Date().toISOString(), touchedAt: new Date().toISOString(), denied: [] }; });
  assert.equal(page(), null, 'never in an unattended turn');
  assert.equal(J('money', 'more', 'yes').code, 4);
  store.updateState((s) => { s.batch = null; });
  assert.deepEqual(more(store.loadState()), [], 'a woken turn records nothing, so the page still comes in the next attended turn');
  assert.equal(money.moreSourcesAsk(store.loadState(), {}, empty, Date.now(), { attended: false }), null);
  // a yes turns on more job sources, with the install for them, and ends the ask
  assert.ok(page());
  const yes = J('money', 'more', 'yes').json;
  assert.deepEqual([yes.recorded, yes.features, yes.amount], ['pick', ['sources'], amount]);
  assert.equal(yes.install.say, money.paymentSay('missing', { features: ['sources'], searchNow: false }), 'after the first search it says only that the paid sources join');
  assert.match(yes.install.command, new RegExp(`--fund ${amount}`));
  assert.deepEqual(money.runningFeatures(store.loadState()), ['sources']);
  assert.equal(page(), null);
  assert.deepEqual(more(store.loadState()), [null, 'yes']);
});

test('a yes on the Paid extras page adds more job sources to what runs: a feature turned on after the card printed stays, and a fresh install sizes its limits for both', () => {
  shortFirst('missing');
  assert.ok(extrasPage(J('ask', 'after-pick').json));
  J('writing', 'on');
  const yes = J('money', 'more', 'yes').json;
  assert.deepEqual(money.runningFeatures(store.loadState()), ['sources', 'writing']);
  const both = money.budgetFor({ frequency: 'daily' }, empty, ['sources', 'writing'], Date.now());
  assert.ok(both > money.budgetFor({ frequency: 'daily' }, empty, ['sources'], Date.now()), 'better writing raises the limit');
  assert.deepEqual([yes.install.budget, money.moneyOf(store.loadState()).budget.usd], [both, both]);
  assert.equal(yes.amount, money.fundAmount({ frequency: 'daily' }, empty, ['sources'], Date.now()), 'the amount is the one the page showed');
});

test('a person without Tenjin is asked about money at most twice: the setup card, the card after the first pick, then never again', () => {
  plain();
  reset({ ...eligible, tenjin: { status: 'missing' } });
  J('profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' }));
  const asks = [];
  // a money question printed: the card itself, an `ask: money` pointer, or the old report footer
  const look = (label, r) => { const t = r.json ? JSON.stringify(r.json) : r.stdout; if (/"ask":"money"|"header":"Paid extras"|Tenjin is not installed/.test(t)) asks.push(label); };
  look('ask money', J('ask', 'money'));
  J('money', 'pick', 'none');
  look('ask money again', J('ask', 'money'));
  const now = new Date().toISOString();
  store.updateState((s) => { s.start = { ...(s.start || {}), firstAt: now }; s.search.history = [{ id: 's1', kind: 'sweep', at: now }]; put(s, fit(1, { firstSeen: now })); });
  look('the card after the pick', J('ask', 'after-pick'));
  J('money', 'more', 'no');
  for (const [label, args] of [['ask after-pick', ['ask', 'after-pick']], ['ask money', ['ask', 'money']], ['search plan', ['search', 'plan']], ['work', ['work']], ['tenjin', ['tenjin']], ['report', ['report']], ['report all', ['report', '--all']]]) look(label, J(...args));
  assert.deepEqual(asks, ['ask money', 'the card after the pick'], 'the setup card and ask 2; nothing after');
});

test('a payment that did not finish is said once, in an attended turn, after the funds watch is over; Tenjin ready says nothing', () => {
  reset({ ...eligible, tenjin: { status: 'missing' } });
  plain();
  J('money', 'pick', 'sources');
  assert.equal(J('tenjin').json.payment, undefined, 'the funds watch is not over yet');
  const ago = (min) => store.updateState((s) => { s.tenjinSetup = { at: new Date(Date.now() - min * 60000).toISOString() }; });
  ago(20);
  assert.equal(J('tenjin', '--unattended').json.payment, undefined, 'not in a woken turn');
  const t = J('tenjin').json;
  assert.equal(t.payment.line, money.PAYMENT_LINE);
  assert.equal(store.loadState().tenjinSetup, null);
  assert.equal(J('tenjin').json.payment, undefined, 'once, not every day');
  assert.deepEqual(money.runningFeatures(store.loadState()), ['sources'], 'the pick stays: "add paid extras" tries the payment again');
  // the funds arrived: nothing to say, and the record ends
  liveStub(5);
  ago(20);
  const ready = J('tenjin').json;
  dropStub();
  assert.equal(ready.status, 'ready');
  assert.equal(ready.payment, undefined);
  assert.equal(store.loadState().tenjinSetup, null);
});

test('the runway ask rides on J tenjin when Tenjin is ready and the balance runs out within 14 days, with the fund command', () => {
  reset({ tenjin: { status: 'ready' }, money: { answer: 'pick', features: ['sources'] } });
  plain();
  stubTenjin(0.05);
  const r = J('tenjin');
  assert.equal(r.json.status, 'ready');
  assert.equal(r.json.kind, 'runway');
  assert.match(r.json.question.questions[0].question, /^Your Tenjin balance is \$0\.05 and lasts about \d+ more days? at this pace\. Add \$5 once so that it lasts about 3 months\?$/);
  assert.equal(r.json.install.command, 'tenjin fund 5');
  stubTenjin(50);
  assert.equal(J('tenjin').json.kind, undefined, 'a long runway asks nothing');
  fs.rmSync(path.join(home, '.local', 'bin', 'tenjin'), { force: true });
});

test('the proof counts and prices the same span: every paid search there has been', () => {
  const s = store.emptyState();
  s.tenjin = { status: 'ready' };
  s.search.history = [{ id: 'old', paid: true, tool: 'exa-search', at: new Date(NOW - 90 * DAY).toISOString() }, { id: 'new', paid: true, tool: 'exa-search', at: new Date(NOW - DAY).toISOString() }];
  for (const [i, id] of [[1, 'old'], [2, 'new']]) { const j = fit(i, { foundBy: id }); s.jobs[j.key] = j; }
  const p = money.proofOf(s, NOW);
  assert.equal(p.only, 2);
  assert.equal(p.cents, 0.8, 'both searches are priced, not only the last 30 days');
});

test('the balance a routed command reads is kept, so the runway line is current', () => {
  reset({ tenjin: { status: 'ready', balanceCents: 999 } });
  stubTenjin(2);
  J('route', 'bogus');
  fs.rmSync(path.join(home, '.local', 'bin', 'tenjin'), { force: true });
  assert.ok(store.loadState().tenjin.balanceCents !== 999);
});

test('one install, one command: no command runs a bare installer or a bare tenjin install, and the steps never ask for a separate one', () => {
  for (const features of [['sources'], ['sources', 'contacts', 'writing']]) {
    const info = (status, platform) => money.installInfo({ profile: { frequency: 'daily' }, overlay: { rules: [] }, features, status, now: NOW, platform });
    for (const platform of ['darwin', 'linux', 'win32']) {
      const missing = info('missing', platform);
      const outdated = info('outdated', platform);
      const usd = missing.amount;
      const runner = platform === 'win32' ? '& ([scriptblock]::Create((irm https://tenjin.sh/install.ps1)))' : 'curl -fsSL https://tenjin.sh/install.sh | sh -s --';
      assert.match(missing.command, new RegExp(`^${runner.replace(/[$()|&[\]\\.]/g, '\\$&')} --max-auto-spend 1 --session-budget [1-9]\\d* --fund ${usd} --no-router$`), `${platform} missing`);
      assert.equal(outdated.command, `${runner} --refresh --yes && tenjin fund ${usd}`, `${platform} outdated`);
      assert.doesNotMatch(outdated.command, /--max-auto-spend|--session-budget|--fund/);
      assert.equal(info('unfunded', platform).command, `tenjin fund ${usd}`);
      for (const c of [missing.command, outdated.command]) {
        for (const part of c.split(' && ')) assert.doesNotMatch(part, /(?:^|\s)tenjin install|(?:sh|install\.ps1\)\))\s*$/, `no bare install: ${part}`);
      }
      for (const x of [missing, outdated]) {
        assert.match(x.steps, /whole install/);
        assert.match(x.steps, /Run no separate installer and no second `tenjin install`/);
      }
      assert.match(missing.say, /^Installing Tenjin\./);
    }
  }
});

test('the hiring managers feature is the 5 best jobs each week: the text, the rule and the first request come with the pick, no second contacts question follows, and "every job" is a higher pick', () => {
  reset({ ...eligible, tenjin: { status: 'missing' } });
  plain();
  for (let i = 1; i <= 7; i++) store.updateState((s) => { const j = fit(i, { employerPosting: { url: 'https://x', confidence: 'exact' } }); s.jobs[j.key] = j; });
  const asked = J('ask', 'money').json;
  const hm = asked.questions[0].options.find((o) => o.label === 'Hiring managers');
  assert.match(hm.description, /your 5 best jobs each week.* About \$\d+\.\d\d a month\.$/);
  assert.doesNotMatch(hm.description, /each fit job|Everything in/);
  const before = [money.budgetFor({ frequency: 'daily' }, { rules: [] }, ['sources'], NOW), money.budgetFor({ frequency: 'daily' }, { rules: [] }, ['sources', 'contacts'], NOW)];
  assert.ok(before[1] >= before[0]);
  J('money', 'pick', 'sources,contacts');
  const rule = J('rules').json.find((r) => r.effect === 'contact_count');
  assert.equal(rule.value, 5);
  assert.ok(store.loadState().contactsPlan.on, 'the plan is saved');
  assert.notEqual(J('contacts', 'request').json.ask, 'contacts', 'no second contacts question');
  // the month and the sizing use 5 a week, not every fit job
  const five = { rules: [{ effect: 'contact_count', value: 5 }] };
  const everyJob = { rules: [{ effect: 'contact_count', value: 'all' }] };
  const p = { frequency: 'every_60m' };
  assert.ok(prices.monthlyEstimate(p, five, NOW).parts.contacts < prices.monthlyEstimate(p, everyJob, NOW).parts.contacts);
  assert.ok(prices.monthlyEstimate(p, five, NOW).parts.contacts > 0);
  // a later pick of every fit job stays a higher pick for the budget raise
  const st = store.loadState();
  st.money = { ...st.money, budget: { usd: 3, setBy: 'job-search', at: 'x' } };
  const mid = money.budgetRaise(st, p, five, NOW, 3);
  const hi = money.budgetRaise(st, p, everyJob, NOW, 3);
  assert.ok(hi && (!mid || hi.usd >= mid.usd), 'every fit job asks for at least what 5 a week asks for');
  plain();
});

test('an explicit "add paid extras" returns the paid extras card at once, after Stay free and No thanks, and on a ready Tenjin with no paid extra running', () => {
  reset({ ...eligible, tenjin: { status: 'missing' }, money: { answer: 'free', noDay: '2026-01-01', dontAsk: true, asks: [{ at: '2026-11-01T00:00:00.000Z', kind: 'more_sources', answer: 'no' }] } });
  for (let i = 1; i <= 3; i++) store.updateState((s) => { const j = fit(i); s.jobs[j.key] = j; });
  assert.equal(J('ask', 'money').json.asked, false, 'the asks nobody made stay closed');
  const r = J('money', 'add-tenjin').json;
  assert.equal(r.reset, true);
  assert.equal(r.questions[0].multiSelect, true);
  assert.equal(r.questions[0].header, 'Paid extras');
  assert.equal(r.install, undefined, 'the amount comes with the pick');
  const pick = J('money', 'pick', 'sources').json;
  assert.match(pick.install.command, /--session-budget [1-9]\d* --fund \d+ --no-router$/);
  assert.match(pick.install.steps, /Run no separate installer/);
  assert.equal(pick.install.say, money.paymentSay('missing', { features: ['sources'], searchNow: false }), 'a later pick: the search already runs');
  // a ready Tenjin is not a paid extra: with none running the card comes back; only paid extras that run leave nothing to add
  reset({ tenjin: { status: 'ready', balanceCents: 500 }, money: { answer: 'free', features: [] } });
  const ready = J('money', 'add-tenjin').json;
  assert.deepEqual([ready.ready, ready.questions[0].header], [undefined, 'Paid extras']);
  store.updateState((s) => { s.money = { ...s.money, answer: 'pick', features: ['sources'] }; });
  assert.deepEqual([J('money', 'add-tenjin').json.ready, J('money', 'add-tenjin').json.features], [true, ['sources']]);
});

test('the paid-call log keeps the whole report window: 600 calls on one day cost 720 cents, and older days still count for the measured mode', () => {
  const s = store.emptyState();
  for (let i = 0; i < 600; i++) money.recordPaidCall(s, 'people_search', NOW);
  assert.equal(Math.round(money.spendCents(s, NOW).cents), 720, 'nothing is dropped');
  assert.ok(s.paidCalls.length <= 2, 'one entry for the need and day');
  // eight days of use: the oldest day is still there, so the 7-day measured mode reads it
  for (let d = 8; d >= 1; d--) for (let i = 0; i < 100; i++) money.recordPaidCall(s, 'people_search', NOW - d * DAY);
  const spend = money.spendCents(s, NOW);
  assert.equal(Math.round(spend.cents), 720 + 8 * 120);
  assert.ok(Math.round((NOW - spend.firstAt) / DAY) >= 7, 'the first call is still on record');
  // a day past the window is dropped
  money.recordPaidCall(s, 'people_search', NOW - 40 * DAY);
  money.recordPaidCall(s, 'people_search', NOW);
  assert.ok(s.paidCalls.every((c) => Date.parse(c.at) >= NOW - 31 * DAY));
});

test('the install procedure lives once, in the printed steps; hard gate 9 names the parent as the only one who runs the printed commands', () => {
  const read = (...p) => fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', ...p), 'utf8');
  const skill = read('SKILL.md');
  const gate = skill.split('\n').find((l) => l.startsWith('9. '));
  assert.match(gate, /Only the parent, in an attended turn, runs the install and budget commands Job Search prints; subagents never change Tenjin settings/);
  assert.doesNotMatch(skill, /Never change Tenjin settings/);
  assert.doesNotMatch(read('references', 'questions.md'), /Change no Tenjin setting/);
  const setup = read('references', 'setup.md');
  const yes = setup.split('\n').find((l) => l.startsWith('- **After a pick:**'));
  assert.match(yes, /follow its `next` and `install\.steps`/);
  assert.match(yes, /run `install\.command` once/);
  for (const copied of [/install or update the Tenjin CLI/, /Follow the funding step the install returns/, /Terms and Privacy/, /--max-auto-spend/]) assert.doesNotMatch(yes, copied);
  // the one place the sequence is told
  const steps = money.installInfo({ profile: {}, overlay: { rules: [] }, status: 'missing', now: NOW, platform: 'darwin' }).steps;
  assert.match(steps, /Run no separate installer and no second `tenjin install`/);
});

test('the missing steps tell the agent not to ask the funding question again and to run the funding step\'s command, and keep the Terms line, the fee sentence and the no-limits rule', () => {
  const steps = money.installInfo({ profile: {}, overlay: { rules: [] }, status: 'missing', now: NOW, platform: 'darwin' }).steps;
  assert.match(steps, /the person already chose this amount, so do not ask the funding question the install returns/);
  assert.match(steps, /do not relay "Not now"/);
  assert.match(steps, /run the funding step's own command \(`tenjin fund <usd>`\) yourself, then follow that command's own next step/);
  assert.doesNotMatch(steps, /follow the funding step it returns|after the limits question/);
  assert.match(steps, /Terms and Privacy line/);
  assert.match(steps, new RegExp(money.FEE_SENTENCE.replace(/[.]/g, '\\.')));
  assert.match(steps, /name no limit unless/);
  const outdated = money.installInfo({ profile: {}, overlay: { rules: [] }, status: 'outdated', now: NOW, platform: 'darwin' }).steps;
  assert.doesNotMatch(outdated, /run the funding step's own command/);
  assert.match(outdated, /do not relay or follow the funding step the refresh returns/);
});

test('the $10 option in setup order: money choice with no jobs, then the first search and review, then the weekly picks through the work list', async () => {
  const work = await import(`${S}work.mjs`);
  reset({ ...eligible, tenjin: { status: 'missing' } });
  J('profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' }));
  J('ask', 'money');
  J('money', 'pick', 'sources,contacts');
  assert.deepEqual(store.loadState().contactsRequested, [], 'no jobs yet, nothing requested');
  assert.equal(J('rules').json.find((r) => r.effect === 'contact_count').value, 5);
  const t0 = Date.now();
  const items = (at) => work.workList({ now: at }).items.filter((i) => i.reason === 'contacts_requested').map((i) => i.key);
  assert.equal(items(t0).length, 0, 'before the first review there is nothing to take, and the week is not used up');
  // the first search and review leave twelve fit jobs
  store.updateState((s) => { for (let i = 1; i <= 12; i++) { const j = fit(i, { employerPosting: { url: 'https://x', confidence: 'exact' }, fit: 100 - i }); s.jobs[j.key] = j; } });
  const first = items(t0 + 1000);
  assert.equal(first.length, 5, 'the 5 best jobs, without anyone asking again');
  // day 3: no new five (the first five still wait or are done)
  store.updateState((s) => { for (const k of first) s.contacts[k] = [{ name: 'A Manager', title: 'Engineering Manager', source: 'https://x.test' }]; });
  assert.equal(items(t0 + 3 * DAY).length, 0, 'day 3: no other jobs are picked');
  // day 7: the next 5
  const next = items(t0 + 7 * DAY + 60000);
  assert.equal(next.length, 5, 'day 7: the next 5');
  assert.ok(next.every((k) => !first.includes(k)));
  // a count the person set before stays theirs
  reset({ ...eligible, tenjin: { status: 'missing' } });
  J('rules', 'add', '--effect', 'contact_count', '--value', '2', '--words', 'two');
  J('ask', 'money'); J('money', 'pick', 'sources,contacts');
  assert.equal(J('rules').json.find((r) => r.effect === 'contact_count').value, 2);
  store.updateState((s) => { for (let i = 1; i <= 6; i++) { const j = fit(i, { employerPosting: { url: 'https://x', confidence: 'exact' } }); s.jobs[j.key] = j; } });
  assert.equal(items(Date.now() + 1000).length, 2);
});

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

// ---- the amount: about 3 months of the picked features, in whole dollars, at least $5 ---------------------------------------------------
test('fundAmount: 3 months of the picked features rounded up to a whole dollar, never below $5, for each pick', () => {
  const p = { frequency: 'daily' };
  const months = (list) => prices.featureMonths(p, list.includes('contacts') ? prices.withContacts(empty) : empty, NOW);
  const want = (list) => Math.max(5, Math.ceil(Math.round(list.reduce((n, f) => n + months(list)[f], 0) * 3 * 10) / 10 / 100));
  const picks = [[], ['sources'], ['contacts'], ['writing'], ['sources', 'contacts'], ['sources', 'writing'], ['contacts', 'writing'], FEATURE_LIST];
  for (const list of picks) assert.equal(money.fundAmount(p, empty, list, NOW), want(list), list.join(','));
  // the default plan, from this code's own months (writing counts the humanizer guide and the other defaults in each call): sources and hiring managers are under $5 alone, writing is the large part
  assert.deepEqual(picks.map((l) => money.fundAmount(p, empty, l, NOW)), [5, 5, 5, 23, 5, 27, 25, 29]);
  assert.equal(money.fundAmount(p, empty, ['writing'], NOW), Math.ceil((3 * months(['writing']).writing) / 100), 'whole dollars, rounded up: never a chip');
  // the floor: a small plan (a weekly interval with one position) is still $5, and a larger one is above it
  const small = { rules: [{ id: 'p', effect: 'period_max', value: 1, words: 'one', date: '2026-12-01' }] };
  assert.equal(money.fundAmount({ frequency: 'weekly' }, small, ['sources'], NOW), 5);
  assert.equal(money.fundAmount({ frequency: 'weekly' }, small, ['sources', 'contacts'], NOW), 5);
  // the rule holds over many plans: at least 3 months, and no whole dollar over it that the floor does not explain
  for (const freq of ['every_60m', 'twice_daily', 'daily', 'weekly']) {
    for (const ov of [empty, prices.planOverlay('all')]) {
      for (const list of picks) {
        const cents = Math.round(list.reduce((n, f) => n + prices.featureMonths({ frequency: freq }, list.includes('contacts') ? prices.withContacts(ov) : ov, NOW)[f], 0) * 30) / 10;
        const usd = money.fundAmount({ frequency: freq }, ov, list, NOW);
        assert.ok(usd >= 5 && Number.isInteger(usd) && usd * 100 >= cents, `${freq} ${list}`);
        assert.ok(usd === 5 || (usd - 1) * 100 < cents, `${freq} ${list}: ${usd} is the smallest whole dollar`);
      }
    }
  }
});

test('budgetFor sizes the daily budget from the picked features only: none sets nothing, writing raises it, nothing lowers it', () => {
  const p = { frequency: 'daily' };
  assert.equal(money.budgetFor(p, empty, [], NOW), null, 'a pick of none sets nothing');
  const b = (list) => money.budgetFor(p, empty, list, NOW);
  assert.ok(b(['sources']) >= 1);
  assert.ok(b(['sources', 'writing']) > b(['sources']), 'a pick with writing spends more on its busiest day');
  assert.ok(b(FEATURE_LIST) >= b(['sources', 'writing']));
  const days = prices.featureDays(p, empty, NOW);
  assert.equal(b(['writing']), Math.max(1, Math.ceil((2 * days.writing) / 100)), 'about 2 times the busiest day, whole dollars');
});

test('an old test state with add5, add10 or free reads as sources, sources and hiring managers, or none', () => {
  const at = (answer) => ({ money: { answer } });
  assert.deepEqual(money.featuresOf(at('add5')), ['sources']);
  assert.deepEqual(money.featuresOf(at('add10')), ['sources', 'contacts']);
  assert.deepEqual(money.featuresOf(at('free')), []);
  assert.deepEqual(money.featuresOf({}), []);
  assert.deepEqual(money.featuresOf({ money: { answer: 'pick', features: ['writing', 'sources'] } }), ['sources', 'writing'], 'a list reads in the order of the features');
  // a saved state of the older shape still runs: the status command reads it, and an old add10 keeps its hiring-manager sizing for a raise
  reset({ ...eligible, tenjin: { status: 'ready', balanceCents: 500 }, money: { answer: 'add10', budget: { usd: 1, setBy: 'job-search', at: 'x' } } });
  plain();
  assert.deepEqual(J('money', 'status').json.features, ['sources', 'contacts']);
  const hourly = { frequency: 'every_60m' };
  const want = money.budgetFor(hourly, empty, ['sources', 'contacts'], NOW);
  assert.ok(want > 1);
  assert.equal(money.budgetRaise(store.loadState(), hourly, empty, NOW, 1).usd, want);
  assert.equal(money.sourcesOff(at('add5')), false);
});

// ---- each feature's own switches -----------------------------------------------------------------------------------------------------
test('each feature has an on command with its own amount and an off command that does not lower the budget', () => {
  for (const [feature, cmd] of [['sources', ['sources']], ['writing', ['writing']], ['contacts', ['contacts', 'on']]]) {
    // not ready: the on command starts the install or the funding with that feature's amount
    for (const status of ['missing', 'outdated', 'unfunded']) {
      reset({ ...eligible, tenjin: { status }, money: { answer: 'free', noDay: '2026-01-01', features: [] } });
      plain();
      const r = J(...cmd.length === 1 ? [cmd[0], 'on'] : cmd).json;
      const amount = money.fundAmount({ frequency: 'daily' }, ovl.loadOverlay(), [feature], Date.now());
      assert.equal(r.amount, amount, `${feature} ${status}`);
      assert.match(r.install.command, status === 'missing' ? new RegExp(`--session-budget [1-9]\\d* --fund ${amount} --no-router$`) : new RegExp(`tenjin fund ${amount}$`));
      assert.deepEqual(store.loadState().money.features, [feature]);
      assert.ok(!store.loadState().held.some((h) => h.reason === 'tenjin_setup'), 'nothing waits for the payment');
      assert.match(store.loadState().tenjinSetup.at, /^\d{4}-/);
      assert.equal(r.install.say, money.paymentSay(status, { features: [feature], searchNow: false }));
      plain();
    }
    // ready: only on, and the off command leaves the budget where it is
    reset({ ...eligible, tenjin: { status: 'ready', balanceCents: 500 }, money: { answer: 'pick', features: ['sources'], budget: { usd: 4, setBy: 'job-search', at: 'x' } } });
    plain();
    const on = J(...cmd.length === 1 ? [cmd[0], 'on'] : cmd).json;
    assert.deepEqual([on.feature, on.on, on.install], [feature, true, undefined]);
    assert.ok(money.featuresOf(store.loadState()).includes(feature));
    const off = J(...(feature === 'contacts' ? ['contacts', 'count', '0'] : [feature, 'off'])).json;
    assert.ok(!money.featuresOf(store.loadState()).includes(feature), `${feature} is off`);
    assert.equal(store.loadState().money.budget.usd, 4, 'an off command never lowers the budget');
    assert.equal(off.budgetRaise, undefined);
    assert.match(store.loadState().money.featuresAt[feature], /^\d{4}-/, 'the day of the change');
    plain();
  }
});

test('J sources off keeps the search on its free paths, also with Tenjin ready, and J sources on brings the paid sources back', async () => {
  const work = await import(`${S}work.mjs`);
  reset({ tenjin: { status: 'ready', balanceCents: 500 }, money: { answer: 'pick', features: ['sources', 'writing'] } });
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
  const careers = J('route');
  assert.equal(careers.json.tenjin, 'sources_off', 'the careers page lookup is skipped');
  assert.equal(J('sources', 'on').json.on, true);
  assert.equal(money.sourcesOff(store.loadState()), false);
  assert.equal(search(store.loadState()).routed, true);
  fs.rmSync(path.join(home, '.local', 'bin', 'tenjin'), { force: true });
  plain();
});

test('the runway ask takes its amount from the features that run', () => {
  const state = (features, answer = 'pick') => ({ ...store.emptyState(), tenjin: { status: 'ready', balanceCents: 5 }, money: { answer, features } });
  const p = { frequency: 'daily' };
  const amount = (s) => money.runwayAsk(s, p, empty, NOW, { attended: true }).amount;
  assert.equal(amount(state(['sources'])), money.fundAmount(p, empty, ['sources'], NOW));
  assert.equal(amount(state(['writing'])), money.fundAmount(p, empty, ['writing'], NOW));
  assert.equal(amount(state(FEATURE_LIST)), money.fundAmount(p, empty, FEATURE_LIST, NOW));
  assert.ok(amount(state(FEATURE_LIST)) > amount(state(['sources'])));
  const q = money.runwayAsk(state(['writing']), p, empty, NOW, { attended: true }).question.questions[0];
  assert.match(q.question, /Add \$23 once so that it lasts about 3 months\?$/);
  assert.equal(q.options[0].label, 'Add $23 once (Recommended)');
  // a person who had Tenjin ready before any pick runs nothing paid, so there is nothing to top up
  assert.equal(money.runwayAsk({ ...store.emptyState(), tenjin: { status: 'ready', balanceCents: 5 } }, p, empty, NOW, { attended: true }), null);
});

test('static: nothing under scripts/ calls the subagent tool or names its door; only the printed text tells the parent', () => {
  const root = path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'scripts');
  const files = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.mjs') && !f.includes('vendor')).map((f) => path.join(root, f));
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /mcp__plugin_tenjin_router|mcp__x402|tools\/call.*subagent/, f);
    assert.doesNotMatch(text, /createSubagent|spawn\w*\([^)]*neon/i, f);
  }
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

test('a daily limit that covers the features asks nothing, and a limit set to none is not asked about', () => {
  readyOwn(['sources']);
  const need = money.budgetFor(HOURLY, ovl.loadOverlay(), ['sources'], Date.now());
  limitStub(need);
  assert.equal(J('tenjin').json.ask, undefined);
  limitStub(need + 10);
  assert.equal(J('tenjin').json.ask, undefined);
  readyOwn(null);
  limitStub(1);
  assert.equal(J('tenjin').json.ask, undefined, 'a ready install with no pick runs nothing paid, so no limit is asked about');
  dropStub();
});

test('a budget Job Search recorded and nobody changed is raised with no ask, as before', () => {
  readyOwn(['sources', 'writing'], { budget: { usd: 2, setBy: 'job-search', at: 'x' } });
  limitStub(2);
  const t = J('tenjin').json;
  assert.equal(t.ask, undefined);
  assert.equal(t.budgetRaise.usd, money.budgetFor(HOURLY, ovl.loadOverlay(), ['sources', 'writing'], Date.now()));
  // the person changed it since: it is theirs now, so they are asked and nothing is raised on their behalf
  limitStub(3);
  readyOwn(['sources', 'writing'], { budget: { usd: 2, setBy: 'job-search', at: 'x' } });
  const own = J('tenjin').json;
  assert.equal(own.budgetRaise, undefined);
  assert.equal(own.kind, 'limit');
  dropStub();
});

test('a per-call limit below what a writer round needs is named in the same ask, with its own command; none without the writing feature', () => {
  readyOwn(['writing']);
  const need = money.budgetFor(HOURLY, ovl.loadOverlay(), ['writing'], Date.now());
  limitStub(need + 5, 0.1);
  const t = J('tenjin').json;
  assert.equal(t.kind, 'limit');
  assert.match(t.question.questions[0].question, /^Your limit for one call is \$0\.1 and a writer round needs about \$1\. Raise the limit for one call\?$/);
  assert.deepEqual(t.install.commands, ['tenjin config set maxAutoSpend 1']);
  // both low: one question, two commands
  limitStub(1, 0.1);
  readyOwn(['writing']);
  const both = J('tenjin').json;
  assert.match(both.question.questions[0].question, /Raise both limits\?$/);
  assert.equal(both.install.commands.length, 2);
  // without writing, a low per-call limit is not this feature's concern
  readyOwn(['sources']);
  limitStub(need + 5, 0.1);
  assert.equal(J('tenjin').json.ask, undefined);
  dropStub();
});

test('no limit ask in a woken (unattended) turn, after "Don\'t ask again", or when the limit cannot be read; code never lowers a limit', () => {
  readyOwn(['sources', 'writing']);
  limitStub(2);
  assert.equal(J('tenjin', '--unattended').json.ask, undefined, 'a woken turn');
  store.updateState((s) => { s.money = { ...s.money, dontAsk: true }; });
  assert.equal(J('tenjin').json.ask, undefined, 'Don\'t ask again');
  readyOwn(['sources', 'writing']);
  dropStub();
  assert.equal(J('tenjin').json.ask, undefined, 'no CLI to read: nothing is asked');
  // the pure function: a limit above the need is never answered with a lower one
  const s = { ...store.emptyState(), tenjin: { status: 'ready' }, money: { answer: 'pick', features: ['sources'], asks: [] } };
  assert.equal(money.limitAsk(s, { frequency: 'daily' }, empty, NOW, { attended: true, live: 50, livePerCall: 5 }), null);
  assert.equal(money.limitAsk(s, { frequency: 'daily' }, empty, NOW, { attended: false, live: 1, livePerCall: 1 }), null);
  assert.equal(money.limitAsk(s, { frequency: 'daily' }, empty, NOW, { attended: true, live: undefined, livePerCall: undefined }), null);
  // two asks at most, a week apart
  const asked = (n, at) => ({ ...s, money: { ...s.money, asks: Array.from({ length: n }, () => ({ at: new Date(at).toISOString(), kind: 'limit', answer: 'no' })) } });
  const low = { attended: true, live: 1, livePerCall: 1 };
  const p = HOURLY;
  assert.ok(money.limitAsk(s, p, empty, NOW, low));
  assert.equal(money.limitAsk(asked(1, NOW - 2 * 86400000), p, empty, NOW, low), null, 'under a week');
  assert.ok(money.limitAsk(asked(1, NOW - 8 * 86400000), p, empty, NOW, low), 'a week on');
  assert.equal(money.limitAsk(asked(2, NOW - 30 * 86400000), p, empty, NOW, low), null, 'two at most');
});

// ---- a change that moves the cost: the new month, and the asks that are due now ------------------------------------------------------------
const dailyOwn = (features, { balance = 50000, budget, money = {} } = {}) => {
  reset({ ...eligible, tenjin: { status: 'ready', balanceCents: balance }, money: { answer: 'pick', features, noDay: '2026-01-01', ...(budget ? { budget } : {}), ...money } });
  plain();
};

test('a frequency raise says the month goes up, with the limit ask in the same turn for limits the person owns', () => {
  dailyOwn(['sources']);
  limitStub(1);
  const r = J('frequency', 'set', 'every 60 minutes').json;
  assert.match(r.cost.line, /^With this change Tenjin's cost goes from about \$\d+\.\d\d to about \$\d+\.\d\d a month for what is running\.$/);
  assert.ok(r.cost.to > r.cost.from);
  assert.equal(r.moneyAsk.kind, 'limit');
  assert.match(r.moneyAsk.question.questions[0].question, /^Your daily Tenjin limit is \$1 and these features need about \$\d+\. Raise the daily limit\?$/);
  assert.equal(r.budgetRaise, undefined, 'a limit the person owns is never raised by Job Search');
  dropStub();
});

test('a job-count raise and a period_max raise say the new month; a short runway brings the runway ask now, with the amount of the new month', () => {
  dailyOwn(['sources'], { balance: 100000 });
  limitStub(500);
  J('rules', 'add', '--effect', 'period_max', '--value', '1', '--words', 'one job a round');
  const up = J('rules', 'add', '--effect', 'period_max', '--value', '40', '--words', 'forty jobs a round').json;
  assert.ok(up.cost && up.cost.to > up.cost.from, 'the month goes up');
  assert.equal(up.moneyAsk, undefined, 'the balance covers it');
  // a balance that the new month would not carry for two weeks
  dailyOwn(['sources'], { balance: 120 });
  limitStub(500);
  J('rules', 'add', '--effect', 'period_max', '--value', '1', '--words', 'one job a round');
  store.updateState((s) => { s.tenjin.balanceCents = 120; s.money = { ...s.money, runwayLow: false }; });
  const short = J('rules', 'add', '--effect', 'period_max', '--value', '40', '--words', 'forty jobs a round').json;
  assert.equal(short.moneyAsk.kind, 'runway');
  assert.equal(short.moneyAsk.install.amount, money.topUp(money.fundAmount(HOURLY && { frequency: 'daily' }, ovl.loadOverlay(), ['sources'], Date.now()), 120).add, 'about three months of the new month, less the $1.20 already in the balance');
  assert.equal(short.moneyAsk.install.command, `tenjin fund ${short.moneyAsk.install.amount}`);
  // both due: the runway ask comes first and the limit ask follows at the next check
  limitStub(1);
  store.updateState((s) => { s.money = { ...s.money, runwayLow: false }; });
  const both = J('rules', 'add', '--effect', 'period_max', '--value', '60', '--words', 'sixty jobs a round').json;
  assert.equal(both.moneyAsk.kind, 'runway');
  dropStub();
});

test('a lower month gets the line and no ask; the free path and an unchanged cost get nothing; a hiring-manager count and a feature turned on say the month', () => {
  dailyOwn(['sources'], { balance: 50 });
  limitStub(1);
  J('frequency', 'set', 'every 60 minutes');
  store.updateState((s) => { s.tenjin.balanceCents = 50; s.money = { ...s.money, runwayLow: false }; });
  const down = J('frequency', 'set', 'weekly').json;
  assert.ok(down.cost.to < down.cost.from);
  assert.match(down.cost.line, /^With this change Tenjin's cost goes from about/);
  assert.equal(down.moneyAsk, undefined, 'no ask when the cost goes down');
  assert.equal(J('frequency', 'set', 'weekly').json.cost, undefined, 'the same cost says nothing');
  // hiring managers: a count raises the month
  dailyOwn(['sources', 'contacts']);
  limitStub(500);
  const c = J('contacts', 'count', '30').json;
  assert.ok(c.cost && c.cost.to > c.cost.from);
  // a feature turned on adds its own month
  dailyOwn(['sources']);
  limitStub(500);
  const on = J('writing', 'on').json;
  assert.ok(on.cost.to > on.cost.from);
  // the free path: no paid feature runs, so nothing is said
  reset({ ...eligible, tenjin: { status: 'missing' }, money: { answer: 'free', features: [], noDay: '2026-01-01' } });
  plain();
  const free = J('frequency', 'set', 'every 3 hours').json;
  assert.deepEqual([free.cost, free.moneyAsk], [undefined, undefined]);
  dropStub();
});

test('a budget Job Search set and nobody changed is raised with the month line and no ask', () => {
  dailyOwn(['sources'], { budget: { usd: 1, setBy: 'job-search', at: 'x' } });
  limitStub(1);
  const r = J('frequency', 'set', 'every 60 minutes').json;
  assert.ok(r.budgetRaise.usd > 1);
  assert.ok(r.cost.to > r.cost.from);
  assert.equal(r.moneyAsk, undefined);
  dropStub();
});

test('in a woken (unattended) turn a change prints no month line and no ask', () => {
  dailyOwn(['sources']);
  limitStub(1);
  J('profile', 'set', JSON.stringify({ frequency: 'daily', eeoText: 'Decline every voluntary demographic question (test placeholder).', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, resumePath: '/r.pdf', unattended: { roles: ['engineer'], places: ['Berlin'], minScore: 70, hosts: ['greenhouse'] }, search: { role: 'engineer', place: 'Berlin' } }));
  const consent = J('consent', 'record', 'unattended', '--optional-writing', 'skip');
  J('dryrun', 'record', 'k', '{}');
  J('dryrun', 'confirm');
  const open = J('batch', 'open', '--unattended', '--upload', '/r.pdf');
  assert.equal(open.code, 0, `${consent.stdout} ${open.stdout}`);
  const r = J('frequency', 'set', 'every 60 minutes').json;
  assert.deepEqual([r.cost, r.moneyAsk, r.budgetRaise], [undefined, undefined, undefined]);
  dropStub();
});

test('the part questions for frequency and job count show each option\'s month when paid features run, and no money on the free path', () => {
  dailyOwn(['sources']);
  for (const part of ['frequency', 'positions']) {
    const q = J('ask', 'plan', '--part', part).json.questions[0];
    assert.equal(q.options.length, 4);
    for (const o of q.options) assert.match(o.description, / About \$\d+\.\d\d a month with Tenjin\.$/, `${part}: ${o.label}`);
    const months = q.options.map((o) => Number(/\$(\d+\.\d\d) a month/.exec(o.description)[1]));
    if (part === 'positions') assert.ok(months[0] <= months[1] && months[1] <= months[2], 'a bigger job count costs more');
    if (part === 'frequency') assert.ok(months[1] > months[0] && months[0] > months[3], 'a shorter interval costs more');
  }
  const mode = J('ask', 'plan', '--part', 'mode').json.questions[0];
  for (const o of mode.options) assert.doesNotMatch(o.description, /a month with Tenjin/);
  reset({ ...eligible, tenjin: { status: 'missing' }, money: { answer: 'free', features: [], noDay: '2026-01-01' } });
  plain();
  for (const part of ['frequency', 'positions']) {
    for (const o of J('ask', 'plan', '--part', part).json.questions[0].options) assert.doesNotMatch(o.description, /a month with Tenjin/, 'the free path shows no money');
  }
});

// ---- the guard: every writer of a cost input prints the month line ------------------------------------------------------------------------
// The cost inputs are what the month and the budget read: the profile's frequency and events, the rules period_max and contact_count, and
// the running features. out() adds the line for any command that moves the month, so no writer needs its own code. This test lists the inputs
// (and fails when prices.mjs reads one that is not listed) and runs a writer of each in a test home.
const COST_INPUTS = { profile: ['events', 'frequency'], rules: ['contact_count', 'period_max'], features: ['contacts', 'sources', 'writing'] };

test('guard: the cost inputs that prices.mjs reads are exactly the listed ones', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'scripts', 'lib', 'prices.mjs'), 'utf8');
  const profileFields = new Set([...src.matchAll(/profile\.(\w+)/g)].map((m) => m[1]));
  profileFields.add('frequency'); // read through frequencyOf(profile)
  assert.deepEqual([...profileFields].sort(), COST_INPUTS.profile, 'a new profile field in the cost model needs a writer test below');
  const rules = new Set([...src.matchAll(/ruleValue\(overlay, '(\w+)'\)/g)].map((m) => m[1]));
  assert.deepEqual([...rules].sort(), COST_INPUTS.rules, 'a new rule effect in the cost model needs a writer test below');
});

test('guard: each writer of a cost input prints the new month, and a change that lowers it prints the line with no ask', () => {
  const cases = [
    ['frequency set', ['frequency', 'set', 'every 60 minutes'], 'up'],
    ['frequency set (down)', ['frequency', 'set', 'weekly'], 'down', { frequency: 'every_60m' }],
    ['rules add period_max', ['rules', 'add', '--effect', 'period_max', '--value', '60', '--words', 'sixty jobs a round'], 'up'],
    ['rules add contact_count', ['contacts', 'count', '40'], 'up'],
    ['rules add contact_count (generic)', ['rules', 'add', '--effect', 'contact_count', '--value', '40', '--words', 'forty contacts'], 'up'],
    ['events on', ['events', 'on'], 'up'],
    ['events off', ['events', 'off'], 'down', { events: true }],
    ['contacts count 0', ['contacts', 'count', '0'], 'down'],
    ['sources off', ['sources', 'off'], 'down'],
    ['writing off', ['writing', 'off'], 'down'],
    ['profile set frequency', ['profile', 'set', JSON.stringify({ frequency: 'every_60m' })], 'up'],
    ['start record positions', ['start', 'record', '--mode', 'attended', '--frequency', 'daily', '--catch-up', '100', '--per-round', '50', '--where', 'employer'], 'up'],
  ];
  for (const [name, args, dir, profileOver] of cases) {
    dailyOwn(['sources', 'contacts', 'writing']);
    limitStub(500);
    if (profileOver) J('profile', 'set', JSON.stringify({ frequency: 'daily', ...profileOver }));
    const r = J(...args).json;
    assert.ok(r.cost && /^With this change Tenjin's cost goes from about \$\d+\.\d\d to about \$\d+\.\d\d a month for what is running\.$/.test(r.cost.line), `${name}: the month line (${JSON.stringify(r).slice(0, 200)})`);
    assert.equal(r.cost.to > r.cost.from, dir === 'up', `${name}: ${dir}`);
    if (dir === 'down') assert.equal(r.moneyAsk, undefined, `${name}: no ask when the cost goes down`);
  }
  // a rule removal that lowers the cost: the line, and no ask
  dailyOwn(['sources', 'contacts']);
  limitStub(500);
  const added = J('rules', 'add', '--effect', 'period_max', '--value', '60', '--words', 'sixty jobs a round').json;
  const removed = J('rules', 'remove', added.id || ovl.loadOverlay().rules.find((x) => x.effect === 'period_max').id).json;
  assert.ok(removed.cost.to < removed.cost.from, 'removing a bigger count lowers the month');
  assert.equal(removed.moneyAsk, undefined);
  // a command that changes nothing in the cost says nothing
  assert.equal(J('money', 'status').json.cost, undefined);
  dropStub();
});

// ---- a ready Tenjin is asked the same question; no choice and an empty pick are all off ----------------------------------------------
test('a person whose Tenjin is ready is asked the same multi-select question, with each feature\'s month', () => {
  reset({ tenjin: { status: 'ready', balanceCents: 50000 } });
  plain();
  const r = J('ask', 'money');
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(qs.validateAsk(r.json), []);
  const [x] = r.json.questions;
  assert.equal(x.multiSelect, true);
  assert.deepEqual(x.options.map((o) => o.label.replace(' (Recommended)', '')), ['More job sources', 'Hiring managers', 'Better writing', 'Stay free']);
  assert.ok(x.options.slice(0, 3).every((o) => /About \$\d/.test(o.description)), 'each feature shows its month');
  assert.doesNotMatch(x.question, /installer/, 'no install for a ready Tenjin');
  assert.equal(J('search', 'plan').json.ask, 'money', 'the next attended turn asks it before the search');
});

test('no choice yet is all off: the free paths run, nothing paid runs, and the next attended turn asks', async () => {
  const work = await import(`${S}work.mjs`);
  reset({ tenjin: { status: 'ready', balanceCents: 50000 }, contactsPlan: { on: true, since: '2026-11-01T00:00:00Z', lastAt: null } });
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

test('a ready person with an empty pick has every paid feature off, also with a funded balance: no paid search and no top-up ask', async () => {
  const work = await import(`${S}work.mjs`);
  reset({ tenjin: { status: 'ready', balanceCents: 50000 } });
  plain();
  assert.equal(J('money', 'pick', 'none').code, 0);
  const s = store.loadState();
  assert.deepEqual([money.runningFeatures(s), money.sourcesOff(s)], [[], true]);
  const item = work.buildWorkList(s, empty, Date.now(), profile).items.find((i) => i.reason === 'search_due');
  assert.equal(item.routed, false);
  assert.equal(money.runwayAsk(s, { frequency: 'daily' }, empty, Date.now(), { attended: true }), null);
  limitStub(1, 1, 500);
  assert.equal(J('tenjin').json.ask, undefined, 'no top-up and no limit ask with nothing on');
  assert.equal(J('ask', 'money').json.asked, false);
  dropStub();
});

test('a ready person who picks features gets no install, the limit ask when the limits are low, and the fund step only below the amount', () => {
  reset({ tenjin: { status: 'ready', balanceCents: 5000000 } });
  plain();
  // the balance covers the amount: nothing to run, no budget of Job Search's own
  J('profile', 'set', JSON.stringify(HOURLY));
  let o = J('money', 'pick', 'sources,writing').json;
  assert.equal(o.recorded, 'pick');
  assert.equal(o.install.needsInstall, false);
  assert.equal(o.install.covered, true);
  assert.equal(o.install.command, null, 'no install and no fund step');
  assert.equal(store.loadState().money.budget, undefined);
  assert.equal(store.loadState().tenjinSetup || null, null, 'a ready Tenjin is not held');
  // the limits are low: the limit ask, never a change
  limitStub(1, 1, 500);
  const t = J('tenjin').json;
  assert.equal(t.kind, 'limit');
  assert.equal(t.budgetRaise, undefined);
  dropStub();
  // the balance is below the amount: the fund command only
  reset({ tenjin: { status: 'ready', balanceCents: 100 } });
  plain();
  o = J('money', 'pick', 'sources').json;
  assert.equal(o.install.needsInstall, false);
  assert.equal(o.install.covered, false);
  assert.equal(o.install.command, `tenjin fund ${o.amount}`);
  assert.equal(store.loadState().money.budget, undefined, 'no budget of its own for a ready Tenjin');
});

test('stopped weekly contacts leave the recurring estimates: the month drops, and no top-up is asked with $0.75 left', () => {
  dailyOwn(['sources'], { balance: 75 });
  limitStub(500, 1, 0.75);
  const on = J('contacts', 'on').json;
  assert.ok(on.cost.to > on.cost.from, 'weekly contacts add their month');
  const withContacts = money.runningMonth(store.loadState(), { frequency: 'daily' }, ovl.loadOverlay(), Date.now());
  const stop = J('contacts', 'count', '0').json;
  assert.ok(stop.cost && stop.cost.to < stop.cost.from, 'the month goes down when the count goes to 0');
  assert.match(stop.cost.line, /^With this change Tenjin's cost goes from about \$1\.50 to about \$1\.11 a month for what is running\.$/);
  assert.equal(stop.moneyAsk, undefined, 'a lower month asks nothing');
  const s = store.loadState();
  assert.deepEqual(money.runningFeatures(s), ['sources']);
  assert.equal(Math.round(money.runningMonth(s, { frequency: 'daily' }, ovl.loadOverlay(), Date.now())), 111);
  assert.ok(withContacts > money.runningMonth(s, { frequency: 'daily' }, ovl.loadOverlay(), Date.now()));
  assert.equal(money.runwayAsk(s, { frequency: 'daily' }, ovl.loadOverlay(), Date.now(), { attended: true }), null, 'no $5 top-up');
  assert.equal(J('tenjin').json.kind, undefined);
  assert.ok((ovl.loadOverlay().rules || []).some((r) => r.effect === 'contact_count'), 'the saved count stays for manual lookups');
  dropStub();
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

// ---- a fund ask adds only the difference, says the balance, and holds no free-only search while it waits ----------------
test('the top-up: the difference, never below $5; covered at or above the target; the target when the balance is unknown', () => {
  assert.deepEqual(money.topUp(6, 108), { target: 6, add: 5, known: true, covered: false });
  assert.equal(money.topUp(23, 400).add, 19);
  assert.equal(money.topUp(23, 2300).covered, true);
  assert.equal(money.topUp(23, 5000).add, 0);
  assert.deepEqual(money.topUp(6, null), { target: 6, add: 6, known: false, covered: false });
  assert.equal(money.topUp(6, 0).add, 6, 'an empty balance adds the target');
});

test('the fund sentence names the balance and what it buys, then the amount; an unreadable balance says so', () => {
  const info = (status, balanceCents) => money.installInfo({ profile: { frequency: 'daily' }, overlay: empty, features: ['sources'], status, balanceCents, now: NOW });
  const target = money.fundAmount({ frequency: 'daily' }, empty, ['sources'], NOW);
  const low = info('ready', 108);
  assert.equal(low.amount, money.topUp(target, 108).add);
  assert.equal(low.target, target);
  assert.match(low.amountLine, /^Your Tenjin balance is \$1\.08\. At about \$\d+\.\d\d a month, that lasts about \d+ days?\. To make it last about 3 months, add \$\d+ once; nothing renews\.$/);
  assert.equal(low.command, `tenjin fund ${low.amount}`);
  assert.equal(low.covered, false);
  const covered = info('ready', target * 100);
  assert.equal(covered.covered, true);
  assert.equal(covered.command, null);
  const unknown = info('ready', null);
  assert.equal(unknown.amount, target);
  assert.match(unknown.amountLine, /^I could not read your Tenjin balance, so this amount does not count what is already in it\. You add \$\d+ once; nothing renews\.$/);
  const none = info('unfunded', null);
  assert.equal(none.amount, target);
  assert.equal(none.amountLine, null, 'nothing in it, and nothing runs until the payment: the payment sentence, and the Pay page shows the amount');
  assert.equal(none.say, money.paymentSay('unfunded', { features: ['sources'] }));
  assert.equal(info('missing', null).amountLine, null, 'a missing Tenjin: the same');
});

test('a ready Tenjin whose balance lasts a month is covered below the target; under a month or at $0 it still funds', async () => {
  const prof = { frequency: 'daily' };
  const info = (status, balanceCents, features = ['sources', 'contacts']) => money.installInfo({ profile: prof, overlay: empty, features, status, balanceCents, now: NOW });
  const target = money.fundAmount(prof, empty, ['sources', 'contacts'], NOW);
  const pricing = await import('../../skills/everjobs-start/scripts/lib/prices.mjs');
  const month = ['sources', 'contacts'].reduce((n, f) => n + (pricing.featureMonths(prof, pricing.withContacts(empty), NOW)[f] || 0), 0);
  assert.ok(month > 0 && month < target * 100, `month ${month}, target ${target}`);
  const lasts = Math.ceil(month) + 1; // just over a month, under the target
  assert.ok(lasts < target * 100);
  const a = info('ready', lasts);
  assert.equal(a.covered, true);
  assert.equal(a.command, null);
  assert.match(a.amountLine, /^Your Tenjin balance is \$\d+\.\d\d\. At about \$\d+\.\d\d a month, that lasts about /);
  assert.doesNotMatch(a.amountLine, /add|renews/);
  const under = info('ready', Math.floor(month) - 1);
  assert.equal(under.covered, false);
  assert.equal(under.command, `tenjin fund ${under.amount}`);
  const zero = info('ready', 0);
  assert.equal(zero.covered, false);
  assert.match(zero.command, /^tenjin fund \d+$/);
  assert.equal(info('unfunded', 0).covered, false, 'only a ready Tenjin is covered this way');
  const full = info('ready', 900);
  assert.equal(full.covered, true);
  assert.equal(full.amount, 0);
  assert.equal(full.command, null);
  assert.match(full.amountLine, /^Your Tenjin balance is \$9\.00\. At about \$\d+\.\d\d a month, that lasts about /);
  assert.equal(a.amount, 0, 'a covered balance adds nothing');
  assert.equal(info('ready', 900, []).amountLine, 'Your Tenjin balance is $9.00.', 'with no picked feature there is no month to say');
  for (const cents of [0, 100]) { const r = info('ready', cents); assert.equal(r.amount, 5); assert.equal(r.command, 'tenjin fund 5'); }
});

test('the runway ask names the balance and asks for the difference', () => {
  const s = store.emptyState();
  s.tenjin = { status: 'ready', balanceCents: 40 };
  s.money = { answer: 'pick', features: ['sources'] };
  const a = money.runwayAsk(s, profile, empty, NOW, { attended: true });
  const target = money.fundAmount(profile, empty, ['sources'], NOW);
  assert.equal(a.amount, money.topUp(target, 40).add);
  assert.match(a.question.questions[0].question, /^Your Tenjin balance is \$0\.40 and lasts about \d+ more days? at this pace\. Add \$\d+ once so that it lasts about 3 months\?$/);
});

test('a pick with Tenjin ready and a low balance reads the balance now and runs the picked features now', () => {
  reset({ ...eligible, tenjin: { status: 'ready', balanceCents: 0 } });
  plain();
  stubTenjin(1.08);
  const r = J('money', 'pick', 'sources').json;
  assert.equal(store.loadState().tenjin.balanceCents, 108, 'the live balance is saved, not the old one');
  assert.match(r.install.amountLine, /^Your Tenjin balance is \$1\.08\./);
  assert.match(r.next, /the picked features run now on it/);
  assert.match(r.next, /J search facts/);
  assert.equal(store.loadState().tenjinSetup, null, 'no hold: a balance above zero runs now');
  dropStub();
});

test('the search never waits for a payment: after a pick, J search plan hands out the free queries and J work the free search', () => {
  for (const status of ['missing', 'unfunded']) {
    reset({ ...eligible, tenjin: { status, balanceCents: 0 } });
    plain();
    J('profile', 'set', JSON.stringify({ search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' }));
    const r = J('money', 'pick', 'sources').json;
    assert.equal(r.install.say, money.paymentSay(status, { features: ['sources'], searchNow: true }), 'the setup pick: the free search starts now');
    assert.ok(!store.loadState().held.some((h) => h.reason === 'tenjin_setup'));
    const plan = J('search', 'plan').json;
    assert.equal(plan.held, undefined, status);
    assert.equal(plan.ask, undefined);
    const search = J('work').json.items.find((i) => i.reason === 'search_due');
    assert.deepEqual([search && search.routed], [false], 'the free search is due, not the routed round');
  }
  // an older state held by the old rule is not held any more
  reset({ ...eligible, tenjin: { status: 'unfunded' }, money: { answer: 'pick', features: ['sources'] }, tenjinSetup: { at: new Date().toISOString(), period: Date.now() }, held: [{ reason: 'tenjin_setup', detail: 'waiting for Tenjin to be ready' }] });
  assert.equal(J('search', 'plan').json.held, undefined);
  J('tenjin');
  assert.ok(!store.loadState().held.some((h) => h.reason === 'tenjin_setup'), 'J tenjin drops the old hold');
});
