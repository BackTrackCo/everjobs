import { graph } from './graph.mjs';
import { toolCents } from './prices.mjs';
import { dayStart, weekStart } from './schedule.mjs';

// The person's own amounts for paid work, from their words: `spend_max` rules {usd, per, on}. Code only compares: what was spent in the
// period plus the price of the next call, against the amount. Every rule that covers a call must hold. The router CLI's own limits stay as
// they are and apply too.
export const SPEND_PERIODS = ['day', 'week', 'month'];
// The kinds of paid work the spend records tell apart, and `sources` (the three that the paid job sources feature runs) and `all`.
export const SPEND_SCOPES = ['all', 'sources', 'search', 'pages', 'contacts', 'events', 'writing'];
const SOURCES = ['search', 'pages', 'events'];
const KINDS = {
  board_search: 'search', job_postings: 'search', job_posts_x: 'search', job_posts_linkedin: 'search', freelance_jobs: 'search',
  page_search: 'pages', posting_read: 'pages', web_search: 'pages',
  people_search: 'contacts', company_lookup: 'contacts',
  event_web: 'events', event_posts_x: 'events', event_posts_linkedin: 'events', event_posts_people: 'events',
  writing: 'writing',
}; // a kind in none of these (the read of a LinkedIn profile as the resume) counts in `all` only
const covers = (on, kind) => on === 'all' || on === kind || (on === 'sources' && SOURCES.includes(kind));

// What one router need is and costs. A paid job search has a search id; its exa call is a search, the same tool for one job's page is not.
export function needSpend(need) {
  const kind = need.searchId ? 'search' : need.scope || KINDS[need.kind] || 'other';
  const known = !need.searchId && graph().prices.needs[need.kind === 'web_search' ? 'page_search' : need.kind];
  return { kind, cents: known ? known.estimateCents : toolCents(need.tool) };
}

const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// The calendar day, week (from Monday) or month that `now` is in.
export function periodStart(per, now = Date.now()) {
  if (per === 'week') return dayKey(weekStart(now));
  const d = new Date(dayStart(now));
  if (per === 'month') d.setDate(1);
  return dayKey(d.getTime());
}
// What was spent, by day and kind. A state from before this log starts it from the paid searches and paid calls it holds.
function logOf(state) {
  if (state.spendLog) return state.spendLog;
  return [
    ...((state.search || {}).history || []).filter((h) => h.paid).map((h) => ({ day: dayKey(Date.parse(h.at)), kind: 'search', cents: toolCents(h.tool) })),
    ...(state.paidCalls || []).map((c) => ({ day: dayKey(Date.parse(c.at)), kind: KINDS[c.need] || 'other', cents: c.cents || 0 })),
  ];
}
export function noteSpend(state, kind, cents, now = Date.now()) {
  if (!Number.isFinite(cents) || cents <= 0) return;
  const oldest = dayKey(now - 40 * 86400000);
  const log = logOf(state).filter((e) => e.day >= oldest);
  const day = dayKey(now);
  const same = log.find((e) => e.day === day && e.kind === kind);
  if (same) same.cents += cents;
  else log.push({ day, kind, cents });
  state.spendLog = log;
}

export const spendRules = (overlay) => ((overlay && overlay.rules) || []).filter((r) => r.effect === 'spend_max');
const thousandth = (n) => Math.round(n * 1000) / 1000;
// Each rule with what was spent and what is left in its period.
export function amounts(state, overlay, now = Date.now()) {
  return spendRules(overlay).map((r) => {
    const { usd, per, on } = r.value;
    const since = periodStart(per, now);
    const spent = logOf(state).filter((e) => e.day >= since && covers(on, e.kind)).reduce((n, e) => n + e.cents, 0) / 100;
    return { id: r.id, on, per, usd, words: r.words, spentUsd: thousandth(spent), leftUsd: thousandth(Math.max(0, usd - spent)) };
  });
}
// The strictest rule that a call of this price would go over, or null.
export function overAmount(state, overlay, kind, cents, now = Date.now()) {
  return amounts(state, overlay, now).filter((a) => covers(a.on, kind) && a.spentUsd * 100 + cents > a.usd * 100 + 1e-6).sort((a, b) => a.leftUsd - b.leftUsd)[0] || null;
}

// ---- the words for the person ----------------------------------------------------------------------------------------------------
const ON_WORDS = { all: 'all paid work', sources: 'paid job sources', search: 'paid job searches', pages: 'paid reads of job pages', contacts: 'paid lookups of hiring managers', events: 'paid event searches', writing: 'paid writing' };
const usdWords = (usd) => `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`;
export const amountWords = ({ usd, per, on }) => `at most ${usdWords(usd)} a ${per} on ${ON_WORDS[on]}`;

// One line for each rule in each period that held work back, shown once.
export function markHeld(state, held, now = Date.now()) {
  const since = periodStart(held.per, now);
  const list = state.amountHolds || [];
  if (!list.some((h) => h.id === held.id && h.since === since)) list.push({ id: held.id, since, on: held.on, per: held.per, usd: held.usd, told: false });
  state.amountHolds = list.slice(-20);
}
const AGAIN = { day: 'tomorrow', week: 'next week', month: 'next month' };
const holdLine = (h) => `I held some paid work back, to keep to your amount: ${amountWords(h)}. It can run again ${AGAIN[h.per]}.`;
export const holdLines = (state, now = Date.now()) => (state.amountHolds || []).filter((h) => !h.told && h.since === periodStart(h.per, now)).map(holdLine);
export function markHoldLines(state, text) {
  for (const h of state.amountHolds || []) if (text.includes(holdLine(h))) h.told = true;
}

// ---- the estimate ------------------------------------------------------------------------------------------------------------------
// What a month can come to at most under the rules for exactly this scope (cents): Infinity with none.
const PER_MONTH = { day: 30, week: 30 / 7, month: 1 };
export const monthCap = (overlay, on) => Math.min(Infinity, ...spendRules(overlay).filter((r) => r.value.on === on).map((r) => Math.round(r.value.usd * PER_MONTH[r.value.per] * 1000) / 10));
