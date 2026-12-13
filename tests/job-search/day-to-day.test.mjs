import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, noReferrals, runJobs, tmpHome } from './helpers/env.mjs';

// Every day, and when it stops: the message after a later check, the follow-up that comes back, and the lines said once when the
// search paused.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const report = await import(`${S}report.mjs`);
const watcher = await import(`${S}watcher.mjs`);
const lease = await import(`${S}lease.mjs`);

const DAY = 86400000;
const empty = { rules: [], lessons: [] };
const J = (...a) => runJobs(home, a);
const profileFile = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
const reset = (jobs = [], extra = {}, profile = {}) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  fs.mkdirSync(path.dirname(profileFile()), { recursive: true });
  fs.writeFileSync(profileFile(), JSON.stringify({ updates: false, ...profile }));
  noReferrals();
  store.updateState((s) => { for (const k of Object.keys(s)) delete s[k]; Object.assign(s, store.emptyState(), extra); for (const j of jobs) s.jobs[j.key] = j; });
};
const at = (t) => new Date(t).toISOString();

// ---- the day-14 check-in ------------------------------------------------------------------------------------------
test('the follow-up comes again 14 days after "No reply yet", and never after "Rejected"', () => {
  const now = Date.now();
  const j = mkJob({ status: 'submitted', statusAt: at(now - 20 * DAY), company: 'Initech' });
  reset([j]);
  const due = (t) => work.workList({ now: t }).items.some((i) => i.key === j.key && i.reason === 'follow_up_due');
  assert.equal(due(now), true, '14 days after the submit');
  assert.equal(J('outcome', j.key, '--status', 'no_reply').code, 0);
  assert.equal(due(Date.now()), false, 'answered: not due now');
  assert.equal(due(Date.now() + 10 * DAY), false);
  assert.equal(due(Date.now() + 15 * DAY), true, 'asked again 14 days after the answer');
  assert.equal(J('outcome', j.key, '--status', 'rejected').code, 0);
  assert.equal(due(Date.now() + 60 * DAY), false, 'a rejection ends the follow-ups');
});

// ---- the message after a later check ------------------------------------------------------------------------------
const seven = (() => { const d = new Date(); d.setHours(7, 30, 0, 0); return d.getTime(); })();
const fit = (i, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/7${i}`, company: `Co${i}`, status: 'reviewed', fit: 90 - i, mark: 'fit', checkedAt: at(seven - 3600000), ...over });

test('a later message says only what is new since the last one: what was sent, the new jobs and the ones started on', () => {
  const since = at(seven - DAY);
  const sent = fit(1, { status: 'submitted', checkedAt: at(seven - 3 * DAY) });
  const old = fit(2, { checkedAt: at(seven - 5 * DAY), status: 'skipped' });
  const a = fit(3, { status: 'prepared' });
  const b = fit(4, { status: 'prepared' });
  const c = fit(5, { employerPosting: null, openConfirmed: false, unresolved: 'no_board' });
  reset([sent, old, a, b, c], { lastReportAt: since, applications: [{ key: sent.key, companyKey: 'co1', at: at(seven - 7200000) }] });
  const r = report.renderDaily(store.loadState(), empty, { since, now: seven, profile: {} });
  const lines = r.text.split('\n');
  assert.equal(lines[0], 'Morning. Since yesterday:');
  assert.equal(lines[1], 'Sent: Co1');
  assert.equal(lines[2], "3 new jobs. I started on the best 2, Co3 and Co4. Say if you don't want one.");
  assert.equal(lines.length, 3, 'nothing else applies');
  assert.doesNotMatch(r.text, /Co2/, 'a job from before the last message is not new');
});

test('the ready line counts the jobs waiting for a yes, so the approval card follows it in an attended turn', () => {
  const since = at(seven - DAY);
  const sheet = { hash: 's', passed: true, fields: [] };
  const a = fit(1, { status: 'apply_ready', sheet, statusAt: at(seven - 600000) });
  const b = fit(2, { status: 'apply_ready', sheet, statusAt: at(seven - 600000) });
  reset([a, b], {}, { applyMode: 'attended' });
  const profile = JSON.parse(fs.readFileSync(profileFile(), 'utf8'));
  const card = report.renderDaily(store.loadState(), empty, { since, now: seven, profile }).text;
  assert.match(card, /Both are ready for your yes:$/);
  const woken = report.renderDaily(store.loadState(), empty, { since, now: seven, profile, card: false }).text;
  assert.match(woken, /Both are ready for your yes\.$/, 'a woken turn shows no card');
});

test('a later message carries no money line, even for a person who pays', () => {
  const LIMIT = /Your Tenjin limit held some paid work back/;
  reset([fit(1, { checkedAt: at(Date.now() - DAY) })], { tenjin: { ...store.emptyState().tenjin, status: 'ready' }, money: { limited: { budget: { from: 2, usd: 3 } } } });
  assert.match(J('report').stdout, LIMIT, 'the first report says it');
  store.updateState((s) => { const j = fit(2, { checkedAt: at(Date.now() + 1000) }); s.jobs[j.key] = j; });
  const later = J('report').stdout;
  assert.match(later, /1 new job\./);
  assert.doesNotMatch(later, LIMIT);
});

test('a day with nothing new prints no message, and the next message still starts from the last one', () => {
  const since = at(Date.now() - DAY);
  reset([fit(1, { checkedAt: at(Date.now() - 3 * DAY) })], { lastReportAt: since });
  const r = J('report');
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^quiet \(for you, not the person\)/);
  assert.doesNotMatch(r.stdout, /Since|report|Tenjin/);
  assert.equal(store.loadState().lastReportAt, since);
});

test('away for days: a woken report holds while the last message is unread, and the next attended report covers all of it', () => {
  const now = Date.now();
  const last = at(now - 3 * DAY);
  const j1 = fit(1, { checkedAt: at(now - 2 * DAY) });
  const j2 = fit(2, { checkedAt: at(now - 3600000) });
  reset([j1, j2], { lastReportAt: last, seenAt: at(now - 4 * DAY), watcher: { notifyResult: 'sent', notifyAt: at(now - 3 * DAY + 3600000) } });
  const woken = J('report', '--unattended');
  assert.equal(woken.json.held, true, 'no message per day while away');
  assert.equal(store.loadState().lastReportAt, last);
  const back = J('report');
  assert.match(back.stdout, /Since [A-Z][a-z]{2} \d{1,2}:\n2 new jobs\./, 'one message since the last one');
  assert.ok(Date.parse(store.loadState().seenAt) > Date.parse(last), 'the attended turn is the person');
  // read: the next woken report prints again
  store.updateState((s) => { const j = fit(3, { checkedAt: at(Date.now()) }); s.jobs[j.key] = j; });
  assert.match(J('report', '--unattended').stdout, /1 new job\./);
});

// ---- when it stops: said once, with the one fix -------------------------------------------------------------------
test('Chrome closing is said once with its fix; a blocked form names its posting', () => {
  const a = mkJob({ status: 'apply_ready', company: 'Acme' });
  const b = mkJob({ status: 'apply_ready', company: 'Globex' });
  const c = mkJob({ status: 'apply_ready', company: 'Initech', employerPosting: { url: 'https://boards.greenhouse.io/initech/jobs/5', confidence: 'exact' } });
  reset([a, b, c]);
  assert.equal(J('stop', a.key, '--kind', 'chrome_disconnected').json.say, work.PAUSED.chrome);
  assert.equal(J('stop', b.key, '--kind', 'chrome_disconnected').json.say, undefined, 'once');
  assert.equal(J('stop', c.key, '--kind', 'captcha').json.say, "I couldn't fill Initech's form: the site blocked me. Here's the posting, so you can apply yourself: https://boards.greenhouse.io/initech/jobs/5");
  assert.match(work.notifyLine(store.loadState(), empty, Date.now()).line, /^everjobs needs you: Chrome is closed/);
});

test('after the session was closed, the next start says so once when the search came due meanwhile', () => {
  const now = Date.now();
  const lastSearch = at(now - 2 * DAY);
  const base = { routed: { lastSearchAt: lastSearch }, start: { positionsAt: lastSearch } };
  const profile = { search: { role: 'backend engineer' }, resumeText: 'x', applyMode: 'attended', frequency: 'daily', apply: { where: 'employer' } };
  // the watcher's process is gone, and its last beat was before the search came due
  reset([], { ...base, lease: { holder: 'old', pid: 2 ** 22 + 7, heartbeat: at(now - 2 * DAY + 3600000), alive: at(now - 2 * DAY + 3600000) } }, profile);
  const first = J('start', 'status').json;
  assert.equal(first.say, work.PAUSED.off);
  assert.match(first.next, /^Say `say` first/);
  assert.equal(J('start', 'status').json.say, undefined, 'once');
  // a watcher that ended normally gave its lease back: nothing to say
  reset([], { ...base, lease: null }, profile);
  assert.equal(J('start', 'status').json.say, undefined);
});

test('a laptop that slept through the search time: the wake says so first; the watcher keeps nothing awake', async () => {
  // the watcher passes the time asleep (the wall clock moved, the monotonic one did not) to the tick
  reset();
  const seen = [];
  let wall = Date.now();
  let mono = 0;
  await watcher.runWatcher({ write: () => {}, maxTicks: 3, sleep: async () => { wall += 60_000; mono += 60_000; if (seen.length === 1) wall += 8 * 3600000; }, clock: () => wall, mono: () => mono, tickImpl: async (ctx) => { seen.push(ctx.slept || null); return { lines: [] }; } });
  assert.equal(seen[0], null);
  assert.ok(seen[1] && seen[1].to - seen[1].from > 8 * 3600000, 'the sleep is seen');
  assert.equal(seen[2], null, 'once');
  // the tick: the search came due during the sleep
  const now = Date.now();
  reset([], { routed: { lastSearchAt: at(now - DAY - 3 * 3600000) } }, { search: { role: 'backend engineer' }, frequency: 'daily', sweepHour: 0 });
  lease.claimLease({ holder: 'w', now });
  const r = await watcher.tick({ holder: 'w', now, seen: { sig: null }, slept: { from: now - 8 * 3600000, to: now } });
  assert.match(r.lines[0], new RegExp(`^Say first, as printed: "${work.PAUSED.asleep}" Job Search round:`));
  const again = await watcher.tick({ holder: 'w', now: now + 60_000, seen: { sig: null } });
  assert.ok(again.lines.every((l) => !/asleep/.test(l)), 'said once');
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'scripts', 'lib', 'watcher.mjs'), 'utf8');
  assert.doesNotMatch(src, /caffeinate|powerSaveBlocker|systemd-inhibit/);
});

test('a new person is never told that their setup was updated; a real update says so', async () => {
  const out = async () => { const lines = []; await watcher.runWatcher({ write: (l) => lines.push(l), maxTicks: 1, sleep: async () => {} }); return lines.join('\n'); };
  // a new state: every note seen and no stamp yet, with one upkeep item to do (the name is not saved)
  reset([], {}, { resumeText: 'Ada Lovelace, engineer' });
  const fresh = await out();
  assert.match(fresh, /^not started: the Job Search setup needs 1 upkeep item/);
  assert.doesNotMatch(fresh, /updated/);
  reset([], { upkeepStamp: 'an older version' }, { resumeText: 'Ada Lovelace, engineer' });
  assert.match(await out(), /^not started: Job Search was updated and its setup needs 1 upkeep item/);
});
