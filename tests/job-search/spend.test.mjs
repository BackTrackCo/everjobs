// The person's own amounts for paid work: code adds what was spent in the period to the price of the next call and holds the call that
// would go over. The model reads the amount from their words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ov = await import(`${S}overlay.mjs`);
const spend = await import(`${S}spend.mjs`);
const router = await import(`${S}router.mjs`);
const paid = await import(`${S}paid.mjs`);
const money = await import(`${S}money.mjs`);
const prices = await import(`${S}prices.mjs`);
const ss = await import(`${S}searchstate.mjs`);
const report = await import(`${S}report.mjs`);
const q = await import(`${S}questions.mjs`);
const J = (...a) => runJobs(home, a);

const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');
const JS = fixture('router/job-postings.json');
const PROFILE = { places: ['Toronto'], includeOld: true, hn: false, yc: false, search: { role: 'backend engineer', place: 'Toronto' } };
const spec = (id) => ({ ...JS.step1.json, id, __text: JS.step1.text });
const run = () => ({ ...JS.step2.envelope, result: JSON.stringify(JS.step2.envelope.result) });
// Each paid job search of this tool is 0.3 cents.
function fake(n) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
  const sf = path.join(dir, 'script.json');
  const lf = path.join(dir, 'log.jsonl');
  fs.writeFileSync(sf, JSON.stringify({ continueAcross: true, answers: Array.from({ length: n }, (_, i) => [spec(`o${i}`), run()]).flat() }));
  const bin = path.join(dir, 'tenjin');
  fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${sf}" FAKE_LOG="${lf}" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  const calls = () => (fs.existsSync(lf) ? fs.readFileSync(lf, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.call) : []);
  return { calls, client: () => new router.RouterClient({ bin, timeouts: { ...router.TIMEOUTS, shutdown: 300 } }) };
}
const reset = (extra = {}) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search'), { recursive: true, force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] } }, extra); });
};
const rule = (usd, per = 'month', on = 'all', words = 'only that') => ov.addRule({ effect: 'spend_max', value: { usd, per, on }, words });
const searches = async (f, n) => paid.runPaid({ entries: Array.from({ length: n }, (_, i) => ({ tool: 'openwebninja-jsearch', query: `backend ${i}`, hosts: [], remote: false, country: null, days: 3 })), profile: PROFILE, fetch: async () => ({ ok: false, status: 404, text: async () => '', json: async () => ({}) }), client: f.client() });
const reportText = () => J('report').stdout;

for (const per of ['day', 'week', 'month']) {
  test(`an amount for a ${per}: searches run until it is used, the next one is recorded as not run, the person is told once, and the next ${per} starts fresh`, async () => {
    reset();
    rule(0.01, per, 'all', `only one cent a ${per}`);
    const f = fake(5);
    const res = await searches(f, 5);
    assert.deepEqual(res.map((r) => r.status === 'not_run'), [false, false, false, true, true]);
    assert.match(res[3].reason, /^over_amount: .*at most \$0\.01 a /);
    assert.equal(f.calls().length, 6, 'nothing is sent for a held search, not even the offer');
    const history = store.loadState().search.history;
    assert.deepEqual(history.slice(-2).map((h) => [h.status, h.paid]), [['not_run', false], ['not_run', false]], 'a later search takes it');
    const [a] = spend.amounts(store.loadState(), ov.loadOverlay());
    assert.deepEqual([a.spentUsd, a.leftUsd, a.per, a.words], [0.009, 0.001, per, `only one cent a ${per}`]);
    const line = `I held some paid work back, to keep to your amount: at most $0.01 a ${per} on all paid work.`;
    assert.ok(reportText().includes(line));
    assert.ok(!reportText().includes(line), 'once');
    await searches(fake(1), 1);
    assert.ok(!reportText().includes(line), 'and not again for a later hold in the same period');
    // the period passes: what was spent is before it
    store.updateState((s) => { for (const e of s.spendLog) e.day = '2000-01-01'; });
    const next = fake(1);
    assert.equal((await searches(next, 1))[0].status === 'not_run', false);
    assert.equal(next.calls().length, 2);
  });
}

test('the periods are the calendar day, the week from Monday and the month', () => {
  const at = new Date(2026, 9, 1, 12).getTime(); // a Thursday
  assert.deepEqual(['day', 'week', 'month'].map((p) => spend.periodStart(p, at)), ['2026-10-01', '2026-09-28', '2026-10-01']);
  const s = { spendLog: [{ day: '2026-09-28', kind: 'search', cents: 10 }] };
  const o = (per) => ({ rules: [{ id: 'r', effect: 'spend_max', value: { usd: 0.1, per, on: 'all' }, words: 'w' }] });
  assert.ok(spend.overAmount(s, o('week'), 'search', 1, at));
  assert.equal(spend.overAmount(s, o('month'), 'search', 1, at), null);
  assert.equal(spend.overAmount(s, o('day'), 'search', 1, at), null);
});

test('a rule holds the kinds it covers: search only leaves writing, a total holds both, and two rules hold at the stricter one', () => {
  reset();
  const over = (kind, cents) => spend.overAmount(store.loadState(), ov.loadOverlay(), kind, cents);
  const search = rule(0.02, 'month', 'search');
  assert.equal(over('writing', 500), null);
  assert.equal(over('pages', 500), null);
  assert.equal(over('search', 3).id, search.id);
  const all = rule(0.05, 'month', 'all');
  assert.equal(over('writing', 6).id, all.id);
  assert.equal(over('search', 2), null);
  assert.equal(over('search', 3).id, search.id);
  store.updateState((s) => spend.noteSpend(s, 'writing', 4));
  assert.equal(over('search', 1.5).id, all.id, 'writing counts in the total, so the total is now the stricter one');
  assert.equal(ov.loadOverlay().rules.length, 2);
  const again = rule(0.03, 'month', 'search');
  assert.deepEqual(ov.loadOverlay().rules.map((r) => r.id).sort(), [all.id, again.id].sort(), 'the same scope and period is replaced');
  rule(1, 'day', 'search');
  assert.equal(ov.loadOverlay().rules.length, 3, 'another period is one more rule');
  rule(0, 'month', 'sources');
  assert.ok(over('pages', 0.1) && over('events', 0.1) && !over('contacts', 0.1));
});

test('spend from before this log counts: the paid searches and paid calls a state already holds', () => {
  reset({ paidCalls: [{ need: 'people_search', cents: 2.4, n: 2, at: new Date().toISOString() }], search: { history: [{ id: 's1', paid: true, tool: 'exa-search', at: new Date().toISOString() }], rounds: [], boards: [] } });
  rule(1, 'day', 'all');
  assert.equal(spend.amounts(store.loadState(), ov.loadOverlay())[0].spentUsd, 0.028);
  store.updateState((s) => money.recordSpend(s, 'writing', 10));
  assert.equal(spend.amounts(store.loadState(), ov.loadOverlay())[0].spentUsd, 0.128, 'each counted once');
});

test('the rules command keeps the words, refuses a bad shape and changes no Tenjin limit', () => {
  reset({ money: { answer: 'pick', features: ['sources'], budget: { usd: 1, setBy: 'job-search' } }, tenjin: { status: 'ready' } });
  const r = J('rules', 'add', '--effect', 'spend_max', '--value', '2', '--per', 'month', '--on', 'search', '--words', 'only spend $2/month on search');
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual([r.json.value, r.json.words, r.json.budgetRaise], [{ usd: 2, per: 'month', on: 'search' }, 'only spend $2/month on search', undefined]);
  assert.deepEqual(J('rules', 'add', '--effect', 'spend_max', '--value', '0.5', '--per', 'week', '--words', 'w').json.value, { usd: 0.5, per: 'week', on: 'all' });
  for (const bad of [['--value', '2'], ['--per', 'month'], ['--value', '2', '--per', 'year'], ['--value', '2', '--per', 'month', '--on', 'jobs'], ['--value', 'lots', '--per', 'month']]) assert.notEqual(J('rules', 'add', '--effect', 'spend_max', ...bad, '--words', 'w').code, 0, bad.join(' '));
  assert.equal(ov.loadOverlay().rules.length, 2);
  assert.equal(report.ruleText(r.json), 'spend_max: at most $2 a month on paid job searches');
});

test('the facts the model reads show each amount with what is spent and left, and nothing for a person with none', () => {
  reset();
  J('profile', 'set', JSON.stringify(PROFILE));
  assert.equal(J('search', 'facts').json.paid.amounts, undefined);
  assert.equal('amounts' in ss.scheduleFacts(store.loadState(), PROFILE, ov.loadOverlay(), Date.now()), false);
  rule(2, 'month', 'search', 'only $2 a month on search');
  store.updateState((s) => spend.noteSpend(s, 'search', 40));
  const want = [{ on: 'search', per: 'month', usd: 2, words: 'only $2 a month on search', spentUsd: 0.4, leftUsd: 1.6 }];
  assert.deepEqual(J('search', 'facts').json.paid.amounts, want);
  assert.deepEqual(ss.scheduleFacts(store.loadState(), PROFILE, ov.loadOverlay(), Date.now()).amounts, want);
});

test('a routed need is held before the step that pays the routing fee', async () => {
  reset();
  rule(0, 'month', 'contacts');
  const f = fake(1);
  const [r] = await router.runRound([{ kind: 'people_search', text: 'who', fields: {}, query: null }], { client: f.client() });
  assert.deepEqual([r.ok, r.status, r.unpaid, r.prePay], [false, router.OVER_AMOUNT, true, true]);
  assert.equal(f.calls().length, 0);
});

test('a held people search is not marked as tried, so a later run takes it', async () => {
  const routed = await import(`${S}routed.mjs`);
  const key = 'https://boards.greenhouse.io/acme/jobs/1';
  reset();
  store.updateState((s) => { s.jobs[key] = { key, company: 'Acme', title: 'Engineer', status: 'shortlisted', mark: 'fit', contactTitles: ['Engineering Manager'], employerWebsite: 'https://acme.test' }; });
  rule(0, 'month', 'contacts');
  const log = await routed.routeContacts({ keys: [key], profile: PROFILE, fetch: null, client: fake(1).client() });
  assert.deepEqual(log.map((l) => l.status), [router.OVER_AMOUNT]);
  const s = store.loadState();
  assert.equal((s.jobs[key].routedTried || {}).people_search, undefined);
  assert.equal(s.jobs[key].contactsStatus.state, 'not_searched');
  assert.deepEqual(s.held, []);
});

test('the paid writer is not called past the amount: Claude writes, and a rule for search leaves it', () => {
  reset({ money: { answer: 'pick', features: ['writing'] }, tenjin: { status: 'ready' } });
  J('profile', 'set', JSON.stringify({ ...PROFILE, facts: { first_name: 'Ada' } }));
  store.updateState((s) => { s.leads = [{ url: 'https://x.test/1', status: 'new', text: 'We are hiring', author: 'a' }]; });
  rule(0, 'month', 'search');
  assert.equal(J('write-prompt', '--leads').json.writer, 'neon');
  rule(0.001, 'month', 'writing');
  const held = J('write-prompt', '--leads').json;
  assert.deepEqual([held.writer, held.fallback], ['opus', 'your_amount']);
  assert.match(held.next, /--fallback your_amount/);
  const round = J('write-prompt', '--round').json;
  assert.deepEqual([round.writer, round.fallback], ['opus', 'your_amount']);
  assert.deepEqual(spend.holdLines(store.loadState()), ['I held some paid work back, to keep to your amount: at most $0.00 a month on paid writing. It can run again next month.']);
});

test('the setup lines name a money amount, with a number of jobs or alone, and a person with none reads what they read before', () => {
  const none = { rules: [], lessons: [] };
  const money2 = { id: 'm', effect: 'spend_max', value: { usd: 2, per: 'month', on: 'all' }, words: 'w' };
  const jobs = { id: 'j', effect: 'period_max', value: { perRound: 3, per: 'day' }, words: 'w' };
  const texts = (o) => [q.planQuestion({ profile: PROFILE, overlay: o }).second, q.planSay({ profile: PROFILE, overlay: o, first: true }), q.savedPlanFacts(PROFILE, o).join('\n')];
  for (const t of texts(none)) assert.doesNotMatch(t, /\$|Spending/);
  for (const t of texts({ rules: [money2] })) assert.match(t, /Spending: at most \$2 a month on all paid work/);
  assert.match(q.planSay({ profile: PROFILE, overlay: { rules: [money2] }, first: true }), /bring you the best 5\. Spending/);
  for (const t of texts({ rules: [money2, jobs] })) assert.match(t, /at most 3 a day[\s\S]*at most \$2 a month/);
  // a usage wish is words of the note and changes none of this: the amount reads the same beside it
  assert.match(q.planSay({ profile: { ...PROFILE, expect: { searches: 8, jobs: 'all' } }, overlay: { rules: [money2] }, first: true }), /at most \$2 a month/);
});

test('the month the person sees is never above their amounts', () => {
  const profile = { ...PROFILE, expect: { searches: 24, jobs: 'all' }, events: true };
  const state = { money: { answer: 'pick', features: ['sources', 'contacts', 'writing'] } };
  const o = (...r) => ({ rules: r.map(([usd, per, on], i) => ({ id: `${i}`, effect: 'spend_max', value: { usd, per, on }, words: 'w' })) });
  const free = prices.featureMonths(profile, o());
  assert.ok(free.sources > 200 && free.writing > 200);
  assert.equal(prices.featureMonths(profile, o([2, 'month', 'all'])).sources, 200);
  assert.equal(money.runningMonth(state, profile, o([2, 'month', 'all'])), 200);
  assert.equal(money.runningMonth(state, profile, o([1, 'day', 'all'])), Math.min(3000, money.runningMonth(state, profile, o())));
  const bySearch = prices.featureMonths(profile, o([0.5, 'month', 'search']));
  assert.ok(bySearch.sources < free.sources && bySearch.sources > 50, 'only the searches are capped');
  assert.equal(bySearch.writing, free.writing);
  assert.equal(money.fundAmount(profile, o([2, 'month', 'all']), ['sources', 'writing']), 6);
});
