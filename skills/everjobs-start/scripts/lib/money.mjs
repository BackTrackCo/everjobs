import { graph } from './graph.mjs';
import { installerHasNoRouter } from './tenjin.mjs';
import { dollars, fmt, searchCostCents, featureMonths, featureDays, withContacts, writerJobCents } from './prices.mjs';
import { needOf } from './searchstate.mjs';
import { frequencyOf, periodStart } from './schedule.mjs';

// Money: the paid extras card at setup (ask 1), the one ask in the card after the first pick (ask 2), the report lines and the runway.
// One tested place decides every money ask and every money line, from the ask ledger in `state.money`. A person without Tenjin is asked
// for money at most these two times; the runway and limit asks are only for a feature that runs. Nothing here installs or funds anything:
// the install is a command the parent runs in an attended turn after the person's yes, and no function in scripts/ starts it.
// Counts come from the person's own data (fit jobs only, never the raw pile). An estimate says "about"; no number is ever made up.
export const DAY = 86400000;
// The money pick is a list of features. Each runs on its own, has its own month and its own stop.
export const FEATURES = ['sources', 'contacts', 'writing'];
const FEATURE_NAMES = { sources: 'more job sources', contacts: 'hiring managers', writing: 'better writing' };
export const AMOUNT_MONTHS = 3;
export const MIN_FUND = 5;
// A test machine from before the features keeps its meaning: add5 is sources, add10 is sources and hiring managers, free is none.
const LEGACY = { add5: ['sources'], add10: ['sources', 'contacts'], free: [] };
export const NOT_READY = ['missing', 'outdated', 'unfunded'];
const RUNWAY_DAYS = 14;
const MEASURED_AFTER_DAYS = 7;

// `dontAsk` is an answer older versions recorded ("Don't ask again"); it still stops every ask.
export const moneyOf = (state) => ({ answer: null, features: null, featuresAt: {}, sourcesOff: false, answeredAt: null, noDay: null, asks: [], dontAsk: false, runwayAskedAt: null, runwayLow: false, ...((state && state.money) || {}) });
// The picked features, in the order of FEATURES.
export function featuresOf(state) {
  const m = moneyOf(state);
  const list = Array.isArray(m.features) ? m.features : LEGACY[m.answer] || [];
  return FEATURES.filter((f) => list.includes(f));
}
// Whether the person has made a choice about the features: a money pick (also none), or any feature switch. Funding Tenjin elsewhere is not one.
export const hasChoice = (state) => Boolean(moneyOf(state).answer) || Array.isArray(moneyOf(state).features);
// Paid sources are off whenever 'sources' is not in runningFeatures (no choice yet, none, writing/contacts only, or J sources off).
export const sourcesOff = (state) => !runningFeatures(state).includes('sources');
// Whether paid job sources can run: Tenjin is funded and ready, and the person has 'sources' running.
export const paidSourcesReady = (state) => statusOf(state) === 'ready' && !sourcesOff(state);
// What the parent passes for the money answer: feature IDs, comma or space separated; nothing, "none", "free" or "Stay free" is the free path.
// Free text is never guessed: "Just job sources, no hiring managers" names two features and declines one. Each word that is not an ID
// comes back in `unrecognized`, and the pick refuses it.
export function parseFeatures(words) {
  const text = (Array.isArray(words) ? words : [words]).filter((w) => w !== undefined && w !== true).join(' ').toLowerCase().trim();
  if (!text || /^\W*(none|free|no|nothing|free for now|stay free)\W*$/.test(text)) return { features: [], unrecognized: [] };
  const tokens = text.split(/[\s,]+/).filter(Boolean);
  return { features: FEATURES.filter((f) => tokens.includes(f)), unrecognized: tokens.filter((t) => !FEATURES.includes(t)) };
}
export const dayOf = (now) => { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const statusOf = (state) => (state.tenjin || {}).status || null;
const fitLive = (j) => j.mark === 'fit' && !['skipped', 'closed'].includes(j.status);

const paidIds = (state) => new Set(((state.search || {}).history || []).filter((h) => h.paid).map((h) => h.id));

// ---- the figures: the month, the balance and the runway --------------------------------------------------------------
export function spendCents(state, now, windowMs = 30 * DAY) {
  const since = now - windowMs;
  const hist = ((state.search || {}).history || []).filter((h) => Date.parse(h.at) >= since);
  const calls = (state.paidCalls || []).filter((c) => Date.parse(c.at) >= since);
  const first = [...hist.filter((h) => h.paid).map((h) => Date.parse(h.at)), ...calls.map((c) => Date.parse(c.at))];
  return { cents: searchCostCents(hist) + calls.reduce((n, c) => n + (c.cents || 0), 0), firstAt: first.length ? Math.min(...first) : null };
}
// After 7 days of use the measured 30-day figure replaces the estimate.
export function monthCents(state, profile, overlay, now = Date.now()) {
  const s = spendCents(state, now);
  if (s.firstAt !== null && (now - s.firstAt) / DAY >= MEASURED_AFTER_DAYS) {
    const days = Math.min(30, (now - s.firstAt) / DAY);
    return { cents: Math.round((s.cents / days) * 30 * 10) / 10, measured: true };
  }
  // projected from the features that run; with none on, nothing is projected
  return { cents: Math.round(runningMonth(state, profile, overlay, now) * 10) / 10, measured: false };
}
export function runwayOf(state, profile, overlay, now = Date.now()) {
  const bal = (state.tenjin || {}).balanceCents;
  if (!Number.isFinite(bal)) return null; // the balance cannot be read: no runway line
  if (!runningFeatures(state).length) return null; // no paid feature on: no spend to run out of
  const m = monthCents(state, profile, overlay, now);
  if (!(m.cents > 0)) return null;
  const days = bal / (m.cents / 30);
  return { balanceCents: bal, monthCents: m.cents, measured: m.measured, days: Math.round(days), months: Math.round((days / 30) * 10) / 10 };
}
const runwayWords = (months) => (months >= 1.5 ? `about ${Math.round(months)} months` : `about ${Math.max(1, Math.round(months * 30))} days`);

// Fit jobs that only Tenjin's searches found: found first by a paid search, and no free source found them too.
export function proofOf(state, now = Date.now()) {
  const ids = paidIds(state);
  const fit = Object.values(state.jobs || {}).filter(fitLive);
  const only = fit.filter((j) => ids.has(j.foundBy) && !(j.alsoFoundBy || []).some((s) => !ids.has(s)));
  // N and X cover the same span: every paid search there has been (the history has no cap).
  return { only: only.length, fit: fit.length, cents: searchCostCents(((state.search || {}).history || []).filter((h) => h.paid)), searches: ids.size };
}

// ---- the setup choice ---------------------------------------------------------------------------------------------------
export function setupDue(state, { attended = true } = {}) {
  return attended && !hasChoice(state);
}
// The amount a pick adds: about 3 months of the picked features, rounded up to a whole dollar, never below $5 (Apple Pay and Google Pay
// take $5 at least). Any whole-dollar amount works on the Pay page and in the CLI, so nothing rounds to a chip.
export function fundAmount(profile, overlay, features, now = Date.now()) {
  const months = featureMonths(profile, features.includes('contacts') ? withContacts(overlay) : overlay, now);
  const sum = features.reduce((n, f) => n + (months[f] || 0), 0);
  return Math.max(MIN_FUND, Math.ceil(Math.round(sum * AMOUNT_MONTHS * 10) / 10 / 100));
}
// What a fund ask adds. `target` is fundAmount (about 3 months of the picked features, never below $5). With a known balance below the target the
// ask is for the difference, in whole dollars and never below $5; a balance at or above the target adds nothing; an unknown balance adds the target.
export function topUp(target, balanceCents) {
  if (!Number.isFinite(balanceCents)) return { target, add: target, known: false, covered: false };
  if (balanceCents >= target * 100) return { target, add: 0, known: true, covered: true };
  return { target, add: Math.max(MIN_FUND, Math.ceil(target - balanceCents / 100)), known: true, covered: false };
}
// The sentence of a fund ask: the balance and what it buys, then the amount to add. An unreadable balance says so and does not pretend.
// `monthCents` is the picked features' month; with none the "lasts" part is left out.
export function fundSentence({ top, balanceCents, monthCents: month, status }) {
  const tail = `add $${top.add} once; nothing renews.`;
  if (status === 'missing' || status === 'outdated') return `You add $${top.add} once; nothing renews.`;
  if (!top.known) return `I could not read your Tenjin balance, so this amount does not count what is already in it. You add $${top.add} once; nothing renews.`;
  if (!(balanceCents > 0)) return `You add $${top.add} once; nothing renews.`; // nothing in it: no balance to count
  const lasts = month > 0 ? ` At about ${dollars(month)} a month, that lasts ${runwayWords((balanceCents / (month / 30)) / 30)}.` : '';
  return `Your Tenjin balance is ${dollars(balanceCents)}.${lasts} To make it last about ${AMOUNT_MONTHS} months, ${tail}`;
}
// The install Job Search runs sets two limits sized from the picked features: $1 a call, and a daily budget of about 2 times the busiest
// day of those features (whole dollars, at least 1), shared by all Tenjin use on the machine. The person sees no limit; they see the month
// and the runway. A pick of none sets nothing.
export const MAX_AUTO_SPEND = 1;
export function budgetFor(profile, overlay, features, now = Date.now()) {
  if (!features.length) return null;
  const days = featureDays(profile, features.includes('contacts') ? withContacts(overlay) : overlay, now);
  return Math.max(1, Math.ceil((2 * features.reduce((n, f) => n + (days[f] || 0), 0)) / 100));
}
// The installer from tenjin.sh ends in `tenjin install "$@"`, so the installer run is itself the install: one command carries the flags.
// sh takes them after `sh -s --`; the PowerShell installer ends in `@args`, so a script block made from it takes them directly.
export const INSTALLER = {
  sh: (args) => `curl -fsSL https://tenjin.sh/install.sh | sh -s -- ${args}`,
  win32: (args) => `& ([scriptblock]::Create((irm https://tenjin.sh/install.ps1))) ${args}`,
};
const installer = (args, platform = process.platform) => (platform === 'win32' ? INSTALLER.win32 : INSTALLER.sh)(args);
// A fresh install by a CLI release that has it also carries `--no-router` (writes `router.enabled false`: the hooks' offers stop, the request tool
// keeps working). A refresh takes no such flag and changes no setting.
export const installCommand = (usd, budgetUsd, platform = process.platform, noRouter = installerHasNoRouter()) => installer(`--max-auto-spend ${MAX_AUTO_SPEND} --session-budget ${budgetUsd} --fund ${usd}${noRouter ? ' --no-router' : ''}`, platform);
// --yes only answers the spend question: a refresh writes no limit
export const refreshCommand = (platform = process.platform) => installer('--refresh --yes', platform);
export const budgetCommand = (budgetUsd) => `tenjin config set sessionBudget ${budgetUsd}`;
// Later, when the person picks a feature that spends more, raise the limit Job Search set. Never lower it, and never touch a limit Job Search did not set.
// Whose limit it is is decided from Tenjin's live config, not from the ledger: `live` is the live daily budget in whole dollars (null when
// none is set, undefined when it cannot be read). Job Search raises only a budget it set that still has the value it recorded; a live
// value that differs means the person owns it now (`release`), and Job Search never touches it again. It never lowers a budget.
export function budgetRaise(state, profile, overlay, now = Date.now(), live = undefined) {
  const b = moneyOf(state).budget;
  if (!b || b.setBy !== 'job-search') return null;
  if (live === undefined) return null; // unreadable: change nothing
  if (live !== b.usd) return { release: true };
  const usd = budgetFor(profile, overlay, neededFeatures(state, overlay), now);
  return usd !== null && usd > live ? { usd, command: budgetCommand(usd), from: live } : null;
}
// The features whose spend the limits must cover: the running ones, and hiring managers when the person set a contact count (a spend of
// that kind whether or not the weekly plan is on).
// The features the recurring estimates (the month, the runway, the top-up and the budget asks) are about: the ones that run. A saved contact
// count that is not running (stopped with J contacts count 0) stays for manual lookups and costs nothing here.
function neededFeatures(state) {
  return runningFeatures(state);
}
// What the running paid features cost in a month at the person's pace (cents, an estimate); 0 when none runs.
export function runningMonth(state, profile, overlay, now = Date.now()) {
  const needed = neededFeatures(state, overlay);
  const m = featureMonths(profile, needed.includes('contacts') ? withContacts(overlay) : overlay, now);
  return needed.reduce((n, f) => n + (m[f] || 0), 0);
}
// One line for a change that moves that cost. `before` is runningMonth taken before the change. None when nothing paid runs or the cost
// did not move; a decrease gets the line too (`up` false), and the asks are only for an increase.
export function costChange(state, before, profile, overlay, now = Date.now()) {
  if (!Number.isFinite(before) || !neededFeatures(state, overlay).length) return null;
  const after = runningMonth(state, profile, overlay, now);
  if (Math.abs(after - before) < 0.5) return null;
  return { from: before, to: after, up: after > before, line: `With this change Tenjin's cost goes from about ${dollars(before)} to about ${dollars(after)} a month for what is running.` };
}
// The month of each option of a part question (frequency or positions) when paid features run, in the order of the options; null on the free path.
export function partMonths(part, state, profile, overlay, now = Date.now()) {
  if (!neededFeatures(state, overlay).length) return null;
  const month = (p, o) => runningMonth(state, p, o, now);
  const withPositions = (v) => ({ ...overlay, rules: [...(overlay.rules || []).filter((r) => r.effect !== 'period_max'), { id: 'part', effect: 'period_max', value: v, words: 'the option', date: new Date(now).toISOString().slice(0, 10) }] });
  if (part === 'frequency') return ['daily', 'every_180m', 'twice_daily', 'weekly'].map((f) => month({ ...profile, frequency: f }, overlay));
  if (part === 'contacts') return [5, 10, 'all'].map((v) => month(profile, { ...overlay, rules: [...(overlay.rules || []).filter((r) => r.effect !== 'contact_count'), { id: 'part', effect: 'contact_count', value: v, words: 'the option', date: new Date(now).toISOString().slice(0, 10) }] }));
  if (part === 'events') return [true, false].map((v) => month({ ...profile, events: v }, overlay));
  if (part === 'positions') return [{ catchUp: 20, perRound: 5 }, { catchUp: 40, perRound: 10 }, { catchUp: 80, perRound: 20 }, 'none'].map((v) => month(profile, withPositions(v)));
  return null;
}
export const perCallCommand = (usd) => `tenjin config set maxAutoSpend ${usd}`;
// The per-call limit the largest single call needs: a writer round, sized to fit 80% of the limit. At least the default, $1.
export function perCallNeed(state, overlay) {
  if (!neededFeatures(state, overlay).includes('writing')) return null;
  const w = graph().prices.writing;
  return Math.max(1, Math.ceil(writerJobCents({ applications: 3, intros: 1 }) / w.perCallLimitShare / 100));
}
// A person whose limits are their own (Tenjin was ready before setup, or they changed a limit Job Search set) is asked and never changed: the
// ask names the limit that is too low and what the running features need. Job Search's own unchanged budget is raised by budgetRaise instead.
// `live` and `livePerCall` are Tenjin's live values (a number, null when none, undefined when unreadable). The limit ask's own rules: attended
// turns only, none on the day of a no, at least 7 days apart, two at most, and none after an old "Don't ask again". Code never lowers a limit.
export function limitAsk(state, profile, overlay, now, { attended = true, live, livePerCall } = {}) {
  if (!attended || statusOf(state) !== 'ready') return null;
  const m = moneyOf(state);
  if (m.dontAsk || m.noDay === dayOf(now)) return null;
  const asks = m.asks.filter((a) => a.kind === 'limit');
  if (asks.length >= 2 || (asks.length && now - Date.parse(asks[asks.length - 1].at) < 7 * DAY)) return null;
  const mine = m.budget && m.budget.setBy === 'job-search' && live === m.budget.usd;
  const needBudget = budgetFor(profile, overlay, neededFeatures(state, overlay), now);
  const needCall = perCallNeed(state, overlay);
  const budgetLow = !mine && needBudget !== null && Number.isFinite(live) && live < needBudget;
  const callLow = needCall !== null && Number.isFinite(livePerCall) && livePerCall < needCall;
  if (!budgetLow && !callLow) return null;
  const parts = [];
  const commands = [];
  if (budgetLow) { parts.push(`your daily Tenjin limit is $${live} and these features need about $${needBudget}`); commands.push(budgetCommand(needBudget)); }
  if (callLow) { parts.push(`your limit for one call is $${livePerCall} and a writer round needs about $${needCall}`); commands.push(perCallCommand(needCall)); }
  const what = budgetLow && callLow ? 'both limits' : budgetLow ? 'the daily limit' : 'the limit for one call';
  const text = parts.join(', and ');
  const limited = { budget: budgetLow ? { from: live, usd: needBudget } : null, perCall: callLow ? { from: livePerCall, usd: needCall } : null };
  return { kind: 'limit', ...limited, commands, limited, question: { questions: [{ header: 'Tenjin limit', question: `${text[0].toUpperCase()}${text.slice(1)}. Raise ${what}?`, multiSelect: false, options: [
    { label: `Raise ${what} (Recommended)`, description: 'I change only the limit named above; nothing is added to your balance.' },
    { label: 'Not now', description: 'The features run inside your limit, and the report says when it held them back.' },
  ] }] } };
}
// Matches the first two sentences of tenjin-agent's ROUTING_FEE_TERMS, without its limits sentence: the person sees no limits.
export const FEE_SENTENCE = 'Tenjin charges 15% of the estimated tool cost for paid recommendations. Tool use is billed separately.';
// An outdated CLI is refreshed, then funded by `tenjin fund <usd>`, which opens the Pay page at the chosen amount: the refresh's own funding step is not relayed or followed.
const FUND_PHRASE = `the person already chose this amount, so do not ask the funding question the install returns ("Add funds to your balance now?") and do not relay "Not now"; run the funding step's own command (\`tenjin fund <usd>\`) yourself, then follow that command's own next step (Pay in the browser)`;
const AFTER_INSTALL = `After the install: ${FUND_PHRASE}; relay the Terms and Privacy line as the install output asks and, in the same message, say this sentence as written: "${FEE_SENTENCE}" Never relay the receipt's limits line, and name no limit unless the person asks or a limit stops a call; give the month and the runway in its place.`;
const AFTER_REFRESH = AFTER_INSTALL.replace(FUND_PHRASE, 'do not relay or follow the funding step the refresh returns, because `tenjin fund <usd>` opens the Pay page at the chosen amount (Pay in the browser)');
// What the parent says after a pick that needs a payment (board 1): the search never waits for the payment. At the setup pick the free
// search starts now; a later pick (the card after the first pick, a feature switch, "add paid extras") says only that the extras join.
export function paymentSay(status, { features = [], searchNow = true } = {}) {
  const first = status === 'missing' ? 'Installing Tenjin. A payment page opens in your browser; the first time takes about a minute.' : status === 'outdated' ? 'Updating Tenjin. A payment page opens in your browser.' : 'A payment page opens in your browser.';
  const what = features.includes('sources') ? 'paid sources join' : 'paid extras join';
  return `${first} ${searchNow ? `I'm starting the free search now, and ${what}` : `${what[0].toUpperCase()}${what.slice(1)}`} when the payment is done.`;
}
// What the parent needs for a pick: the sentence to say, whether the CLI needs installing, the amount, the one command and the steps. Built in
// one place so the money pick, the card after the first pick and the on commands carry the same object. The amount is computed from the
// features, never typed by hand.
// Limits are set only for a CLI that is missing (a fresh install). An outdated CLI is brought up to date without writing a limit
// (the installer with `--refresh --yes`), then funded like an unfunded one: the person's own limits stay.
export function installInfo({ profile = {}, overlay = { rules: [] }, features = [], budgetFeatures = features, status, balanceCents = null, now = Date.now(), platform = process.platform, searchNow = true } = {}) {
  const missing = status === 'missing';
  const outdated = status === 'outdated';
  const needsInstall = missing || outdated;
  const target = fundAmount(profile, overlay, features, now);
  const budget = missing ? budgetFor(profile, overlay, budgetFeatures, now) : null; // only a fresh install sets limits, so only it has a budget of its own
  // A person whose Tenjin is ready keeps it as it is: no install, and a fund step only for what the balance lacks (the difference, never below $5).
  // A missing Tenjin has no balance to count.
  const known = status === 'missing' ? null : status === 'unfunded' && !Number.isFinite(balanceCents) ? 0 : balanceCents; // an unfunded Tenjin holds nothing
  const top = topUp(target, known);
  const amount = top.add;
  const monthSum = features.reduce((n, f) => n + (featureMonths(profile, features.includes('contacts') ? withContacts(overlay) : overlay, now)[f] || 0), 0);
  // A ready Tenjin is covered when its balance reaches the target, or when it is above $0 and lasts at least a month of the picked features.
  const lastsMonth = status === 'ready' && known > 0 && known >= monthSum;
  const covered = status === 'ready' && (top.covered || lastsMonth);
  // Nothing paid runs until this payment is done: the free search goes on meanwhile, and the Pay page in the browser shows the amount.
  const waits = NOT_READY.includes(status);
  const command = covered ? null : missing ? installCommand(amount, budget === null ? 1 : budget, platform) : outdated ? `${refreshCommand(platform)} && tenjin fund ${amount}` : `tenjin fund ${amount}`;
  const goOn = `start \`tenjin balance --wait\` (a read-only watch for the funds) with the Bash tool's \`run_in_background: true\` and ${searchNow ? 'start the free search at once (J work)' : 'go on with the turn'}: nothing waits for the payment. When the wait returns, run J tenjin.`;
  return {
    say: covered ? 'Your Tenjin balance already covers this' : waits ? paymentSay(status, { features, searchNow }) : 'I will add funds to your Tenjin balance',
    amount: covered ? 0 : amount, // a covered balance adds nothing
    target,
    amountLine: covered ? `Your Tenjin balance is ${dollars(known)}.${monthSum > 0 ? ` At about ${dollars(monthSum)} a month, that lasts ${runwayWords((known / (monthSum / 30)) / 30)}.` : ''}` : waits ? null : fundSentence({ top, balanceCents: known, monthCents: monthSum, status }),
    needsInstall,
    covered,
    command,
    steps: covered ? 'Say the sentence above. Run no command: Tenjin and its balance stay as they are.' : needsInstall
      ? 'Say the sentence above as written, then run the command with your own Bash call in this attended turn: the command is the installer from tenjin.sh with its flags, so it is the whole install. Run no separate installer and no second `tenjin install`. ' + (outdated ? AFTER_REFRESH : AFTER_INSTALL) + ` Then ${goOn} Never in a woken turn.`
      : waits
        ? `Say the sentence above as written, run the command (the browser opens the Pay step), then ${goOn} Name no limit unless the person asks or a limit stops a call.`
        : 'Say the sentence above and the amount line, run the command (the browser opens the Pay step), then J tenjin. Name no limit unless the person asks or a limit stops a call.',
    budget,
  };
}

// ---- ask 1: the paid extras card at setup ---------------------------------------------------------------------------------------
// One multi-select question: an option for each feature with its own month at the person's pace, and "Stay free". Nothing else about money
// (no amount, total or tier): the Pay page shows the amount after a pick.
export const MONEY_QUESTION = 'The free search reads company job boards and web search. Want me to look in more places? You add money once, and nothing renews.';
export const INSTALLER_SENTENCE = ' A pick installs Tenjin from tenjin.sh.';
export const STAY_FREE = 'Stay free';
export function moneyQuestion({ profile = {}, overlay = { rules: [] }, status, version = null, now = Date.now() } = {}) {
  const months = featureMonths(profile, overlay, now);
  const month = (f) => `About ${dollars(months[f])} a month.`;
  const needsInstallNow = status === 'missing' || status === 'outdated';
  const update = status === 'outdated' ? `Your Tenjin${version ? ` (${version})` : ''} is out of date, so I update it first. ` : '';
  const options = [
    { label: 'More job sources (Recommended)', description: `Listings from LinkedIn, Indeed and other job boards, plus new "we're hiring" posts on X and LinkedIn. I still apply on the company's own site. ${month('sources')}` },
    { label: 'Hiring managers', description: `Someone to write to at your 5 best jobs each week, with a message drafted for you to send. ${month('contacts')}` },
    { label: 'Better writing', description: `A separate model writes your answers and intros, so less of your Claude usage goes to writing. ${month('writing')}` },
    { label: STAY_FREE, description: 'Keep the free search. You can add these anytime.' },
  ];
  return {
    questions: [{ header: 'Paid extras', question: `${update}${MONEY_QUESTION}${needsInstallNow ? INSTALLER_SENTENCE : ''}`, multiSelect: true, options }],
    record: 'J money pick <features>: the IDs of the picked features comma separated (sources, contacts, writing); "Stay free" alone, no option, or "none" typed in Other is `J money pick none`',
  };
}

// ---- ask 2: more job sources, in the card after the first pick ------------------------------------------------------------------
// The first search's aim and what it found: the number the person set for the first period (or the recommended first size), and the fit jobs
// first seen in that period. Null when no search ran in it yet, when it aimed at no number ("As many as possible"), or when it met the aim.
export function firstSearchShort(state, profile = {}, overlay = { rules: [] }) {
  const start = state.start || {};
  const at = Date.parse(start.firstAt || start.positionsAt);
  if (!Number.isFinite(at)) return null;
  const freq = frequencyOf(profile);
  const first = periodStart(at, freq);
  const inFirst = (iso) => periodStart(Date.parse(iso || 0), freq) === first;
  if (!((state.search || {}).history || []).some((h) => inFirst(h.at))) return null;
  const aimed = needOf(state, profile, overlay, first).number;
  if (!Number.isInteger(aimed) || aimed <= 0) return null;
  const found = Object.values(state.jobs || {}).filter((j) => j.mark === 'fit' && inFirst(j.firstSeen)).length;
  return found < aimed ? { found, aimed } : null;
}
// Ask 2 of 2, the last page of the card after the pick (`J ask after-pick`): only for a person who picked none at setup and has no feature
// running, whose first search found fewer jobs than it aimed for, in an attended turn, once. Printing the card records it as asked
// (`moreSourcesShown`), so it never shows twice; the answer (`J money more yes|no`) goes in the same ledger, and after it nothing asks a person
// without Tenjin for money. The amount is the pick's own (about 3 months of more job sources, never below $5); a covering balance asks nothing.
export const MORE_SOURCES = 'more_sources';
export const moreSourcesShown = (state, now = Date.now()) => ({ ...moneyOf(state), asks: [...moneyOf(state).asks, { at: new Date(now).toISOString(), kind: MORE_SOURCES, answer: null }] });
// Shown and not answered yet: the one state in which `J money more` records an answer.
export const moreSourcesPending = (state) => { const a = moneyOf(state).asks.filter((x) => x.kind === MORE_SOURCES); return a.length > 0 && a.every((x) => !x.answer); };
export function moreSourcesAsk(state, profile = {}, overlay = { rules: [] }, now = Date.now(), { attended = true } = {}) {
  const m = moneyOf(state);
  if (!attended || m.answer !== 'free' || runningFeatures(state).length || m.dontAsk) return null;
  if (m.asks.some((a) => a.kind === MORE_SOURCES)) return null;
  const status = statusOf(state);
  if (!status) return null;
  const short = firstSearchShort(state, profile, overlay);
  if (!short) return null;
  const install = installInfo({ profile, overlay, features: ['sources'], status, balanceCents: (state.tenjin || {}).balanceCents, now, searchNow: false });
  if (!install.amount) return null;
  const month = featureMonths(profile, overlay, now).sources;
  const pay = status === 'missing' ? 'I install Tenjin from tenjin.sh, then a payment page opens in your browser.' : status === 'outdated' ? 'I update Tenjin from tenjin.sh, then a payment page opens in your browser.' : 'A payment page opens in your browser.';
  return {
    kind: MORE_SOURCES, ...short, amount: install.amount, install,
    question: { questions: [{ header: 'Paid extras', question: `Your free search found ${short.found} of the ${short.aimed} job${short.aimed === 1 ? '' : 's'} I aimed for. More job sources would also search LinkedIn, Indeed and hiring posts on X, for about ${dollars(month)} a month. Add them with $${install.amount} once? Nothing renews.`, multiSelect: false, options: [
      { label: `Add more job sources, $${install.amount} once`, description: pay },
      { label: 'No thanks', description: 'Keep the free search. You can add these anytime.' },
    ] }] },
    record: 'J money more yes|no: "Add more job sources" is yes; "No thanks", or no answer, is no',
  };
}

// The one list of the features that run. Dispatch, the month line, the runway, the top-up ask and the budget ask all read it. A saved choice wins
// (a pick, J sources on|off, another feature switch); with no choice at all nothing paid runs, whatever the state of Tenjin or the weekly plan,
// until the person answers the paid extras card.
export function runningFeatures(state) {
  if (hasChoice(state)) {
    const f = featuresOf(state);
    return moneyOf(state).sourcesOff === true ? f.filter((x) => x !== 'sources') : f;
  }
  return [];
}
export function runwayAsk(state, profile, overlay, now, { attended = true } = {}) {
  if (!attended || statusOf(state) !== 'ready' || !runningFeatures(state).length) return null;
  const r = runwayOf(state, profile, overlay, now);
  if (!r) return null;
  const m = moneyOf(state);
  if (r.days >= RUNWAY_DAYS || m.runwayLow) return null;
  const running = runningFeatures(state);
  // The target is 3 months at the pace the runway measured, never below the minimum, so the amount asked lasts about that long at this pace.
  const target = Math.max(MIN_FUND, Math.ceil((AMOUNT_MONTHS * r.monthCents) / 100));
  const amount = topUp(target, r.balanceCents).add;
  return { kind: 'runway', days: r.days, amount, question: { questions: [{ header: 'Tenjin', question: `Your Tenjin balance is ${dollars(r.balanceCents)} and lasts about ${r.days} more day${r.days === 1 ? '' : 's'} at this pace. Add $${amount} once so that it lasts about ${AMOUNT_MONTHS} months?`, multiSelect: false, options: [
    { label: `Add $${amount} once (Recommended)`, description: 'You add the money once; nothing renews.' },
    { label: 'Not now', description: 'I ask this once while your balance is low.' },
  ] }] } };
}
// What the ledger does with an answer (`kind`: runway, limit or more_sources). Returns the new money record.
export function recordAnswer(state, answer, now = Date.now(), kind) {
  const m = moneyOf(state);
  const at = new Date(now).toISOString();
  const next = { ...m, asks: [...m.asks, { at, kind, answer }] };
  if (answer === 'no') next.noDay = dayOf(now);
  if (kind === 'runway') next.runwayLow = true;
  return next;
}

// ---- a payment that did not finish ---------------------------------------------------------------------------------------------------
// A pick that needs a payment records `state.tenjinSetup` ({at}). `J tenjin` clears it once Tenjin is ready. Still not ready once the funds
// watch is over (`tenjin balance --wait` gives up after 15 minutes), it says this line once, in an attended turn, and clears the record.
export const PAYMENT_WAIT_MS = 15 * 60000;
export const PAYMENT_LINE = 'The payment for paid extras didn\'t finish, so I\'m using the free sources. Say "add paid extras" to try again.';
export const paymentUnfinished = (state, now = Date.now()) => {
  const p = state.tenjinSetup;
  return Boolean(p && statusOf(state) !== 'ready' && now - Date.parse(p.at) >= PAYMENT_WAIT_MS);
};

// ---- report lines -------------------------------------------------------------------------------------------------------------
// Only for a person whose Tenjin is ready: the limit that held work back, the proof and the runway. A person without Tenjin gets no money line.
export function moneyLines(state, profile, overlay, now = Date.now()) {
  const m = moneyOf(state);
  if (statusOf(state) !== 'ready') return { lines: [] };
  const lines = [];
  if (m.limited && (m.limited.budget || m.limited.perCall)) {
    const b = m.limited.budget;
    const c = m.limited.perCall;
    lines.push(`Your Tenjin limit held some paid work back: ${[b && `the daily limit is $${b.from} and these features need about $${b.usd}`, c && `the limit for one call is $${c.from} and a writer round needs about $${c.usd}`].filter(Boolean).join(', and ')}. Ask me to raise it any time.`);
  }
  const p = proofOf(state, now);
  if (p.searches > 0 && p.fit > 0) lines.push(`${p.only} of your ${p.fit} fit jobs were found only by Tenjin's searches, for ${fmt(Math.round(p.cents * 10) / 10)}.`);
  const r = runwayOf(state, profile, overlay, now);
  const spent = spendCents(state, now, 30 * DAY).cents;
  if (r) lines.push(`Tenjin: ${fmt(Math.round(spent * 10) / 10)} in the last 30 days, ${dollars(r.balanceCents)} left, ${runwayWords(r.months)} at this pace${r.measured ? '' : ' (an estimate until a week of use)'}.`);
  return { lines };
}

// ---- a paid call, for the measured figure ----------------------------------------------------------------------------------
const SEARCH_KINDS = ['board_search', 'job_postings', 'job_posts_x', 'job_posts_linkedin']; // these are kept in the search history
export function recordPaidCall(state, need, now = Date.now()) {
  const e = graph().prices.needs[need];
  if (!e || SEARCH_KINDS.includes(need)) return;
  // One entry for each need and day: the day's calls add up (`cents`, `n`), so the whole report window stays whatever the volume. Reports,
  // the runway and the 7-day measured mode read these sums; entries older than the window plus a day are dropped.
  const calls = (state.paidCalls ||= []);
  const day = dayOf(now);
  const same = calls.find((c) => c.need === need && dayOf(Date.parse(c.at)) === day);
  if (same) { same.cents = (same.cents || 0) + e.estimateCents; same.n = (same.n || 1) + 1; }
  else calls.push({ need, cents: e.estimateCents, n: 1, at: new Date(now).toISOString() });
  state.paidCalls = calls.filter((c) => Date.parse(c.at) >= now - 31 * DAY);
}

// ---- the writer's fallback line ------------------------------------------------------------------------------------------------
// When the paid writer was meant to write a round and Opus wrote it, the report says so with the cause. A limit is named only when a limit stopped the call.
export const FALLBACK_REASONS = {
  not_ready: 'Tenjin is not set up and funded yet',
  refused: 'Tenjin could not start the writer',
  needs_approval: 'a limit stopped the writer call',
  stopped: 'the writer stopped before it finished',
  payment: 'the Tenjin balance ran out',
  parse: 'the writer\'s answer could not be read',
  other: 'the writer did not finish',
};
export const fallbackLine = (cause) => `Opus wrote this round's answers, because ${FALLBACK_REASONS[cause] || FALLBACK_REASONS.other}.`;
// The lines of the rounds that Opus wrote as a fallback and no report showed yet.
export const writingLines = (state) => [...new Set(((state.writing || {}).rounds || []).filter((r) => r.fallback && !r.reported).map((r) => fallbackLine(r.fallback)))];
export function markWritingLines(state, text) {
  for (const r of ((state.writing || {}).rounds || [])) if (r.fallback && !r.reported && text.includes(fallbackLine(r.fallback))) r.reported = true;
}

// What a paid writer round settled at (cents), kept with the other paid calls so the measured month and the runway read it.
export function recordSpend(state, need, cents, now = Date.now()) {
  if (!Number.isFinite(cents) || cents <= 0) return;
  const calls = (state.paidCalls ||= []);
  const day = dayOf(now);
  const same = calls.find((c) => c.need === need && dayOf(Date.parse(c.at)) === day);
  if (same) { same.cents = (same.cents || 0) + cents; same.n = (same.n || 1) + 1; }
  else calls.push({ need, cents, n: 1, at: new Date(now).toISOString() });
  state.paidCalls = calls.filter((c) => Date.parse(c.at) >= now - 31 * DAY);
}
