// The one alarm: the earliest time at which something becomes due (`J work`), `J wake`, and two sessions on one state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { SKILL, mkJob, noReferrals, runJobs, tmpHome, wantsNow } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const wake = await import(`${S}wake.mjs`);
const schedule = await import(`${S}schedule.mjs`);
const report = await import(`${S}report.mjs`);
const { graph } = await import(`${S}graph.mjs`);

const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const J = (...a) => runJobs(home, a);
const MIN = 60000;
const DAY = 24 * 60 * MIN;
const NOW = new Date(2026, 10, 23, 12, 10).getTime(); // a Monday, local time
const empty = { rules: [], lessons: [] };
const rules = (effect, value) => ({ rules: [{ id: effect, effect, value, words: 'w', date: '2026-11-23' }], lessons: [] });
const reset = (jobs = [], profile = {}) => {
  fs.rmSync(path.join(dir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify({ updates: false, ...profile }));
  noReferrals();
};
const profile = () => JSON.parse(fs.readFileSync(path.join(dir(), 'profile.json'), 'utf8'));
const due = (now = NOW, overlay = empty, p = profile()) => wake.earliestDue(store.loadState(), p, overlay, now);
const page = (i, over = {}) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: `Co${i}`, employerWebsite: `co${i}.test`, v: 1, ...over });
const sheet = (over = {}) => mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/50', status: 'apply_ready', fit: 90, sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1, ...over });
const reviewed = (i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: `Co${i}`, employerWebsite: `co${i}.test`, fit: 70, mark: 'fit', wantsFor: wantsNow(), reviewedHash: 'h1', v: 1 });

test('nothing that the clock changes gives no time', () => {
  reset([sheet({ status: 'submitted', sheet: undefined })]);
  store.updateState((s) => { s.routed.lastSearchAt = new Date(NOW).toISOString(); });
  assert.equal(wake.earliestDue(store.loadState(), { updates: false }, empty, NOW), null);
});

test('the next search: the time the model saved; with none saved code names no time and the search is due the next day', () => {
  reset([], { search: { role: 'engineer' }, places: ['Berlin'] });
  store.updateState((s) => { s.tenjin = { status: 'missing' }; s.routed.lastSearchAt = new Date(NOW).toISOString(); });
  const unsaved = due();
  assert.ok(!unsaved || !/search/i.test(unsaved.why));
  assert.ok(work.buildWorkList(store.loadState(), empty, NOW + DAY, profile()).items.some((i) => i.reason === 'search_due'));
  store.updateState((s) => { s.wake = { search: schedule.localTime(NOW + 2 * DAY) }; });
  const d = due();
  assert.equal(d.at, NOW + 2 * DAY);
  assert.match(d.why, /search/);
  assert.ok(!work.buildWorkList(store.loadState(), empty, NOW + DAY, profile()).items.some((i) => i.reason === 'search_due'));
});

test('work handed out and not finished: one time when its claim runs out, and none after the second claim', () => {
  reset([reviewed(4)]);
  work.workList({ now: NOW, commit: true });
  assert.equal(due().at, NOW + work.CLAIM_MS);
  // the alarm: the claim ended, so the item is due once more and is handed out again
  const later = NOW + work.CLAIM_MS + MIN;
  const items = work.workList({ now: later }).items;
  store.updateState((s) => work.settleClaims(s, items, later));
  work.workList({ now: later, commit: true });
  const next = due(later);
  assert.ok(!next || !/employer page/.test(next.why), 'nothing new about the item: no second alarm');
  store.updateState((s) => { store.bump(s.jobs[Object.keys(s.jobs)[0]]); });
  assert.match(due(later).why, /employer page/, 'news about the item: due again when the claim ends');
});

test('the end of the pause after a bot check', () => {
  reset([sheet()], { applyMode: 'auto_no_new', places: ['Berlin'], unattended: { minScore: 0 } });
  assert.equal(J('consent', 'record', 'unattended').code, 0);
  store.updateState((s) => { s.stops = [{ kind: 'captcha', url: 'https://boards.greenhouse.io/acme/jobs/9', at: new Date(NOW - 10 * MIN).toISOString() }]; s.jobs['https://boards.greenhouse.io/acme/jobs/50'].wantsFor = wantsNow(); });
  const d = due();
  assert.equal(d.at, NOW - 10 * MIN + graph().captchaPauseMinutes * MIN);
  assert.match(d.why, /bot check/);
});

test('events a week after the last run', () => {
  reset([sheet({ status: 'shortlisted' })], { events: true });
  store.updateState((s) => { s.events = { ...(s.events || {}), lastAt: new Date(NOW).toISOString() }; });
  const d = due();
  assert.ok(d.at > NOW && d.at <= NOW + graph().events.recheckDays * DAY);
  assert.match(d.why, /event/i);
});

test('a referral that waits: its follow-up time', () => {
  reset([sheet({ status: 'shortlisted', company: 'Co5' })]);
  const p = { ...profile(), referrals: { co5: { company: 'Co5', status: 'pending', pendingAt: new Date(NOW).toISOString() } } };
  fs.writeFileSync(path.join(dir(), 'profile.json'), JSON.stringify(p));
  assert.equal(J('rules', 'add', '--effect', 'referral_delay_days', '--value', '3', '--words', 'ask after three days').code, 0);
  const d = due(NOW, rules('referral_delay_days', 3), p);
  assert.equal(d.at, NOW + 3 * DAY);
  assert.match(d.why, /message/);
});

test('the weekly contact lookups', () => {
  reset([reviewed(6)]);
  store.updateState((s) => { s.tenjin = { status: 'ready' }; s.money = { answer: 'pick', features: ['contacts'] }; s.contactsPlan = { on: true, lastAt: new Date(NOW).toISOString() }; });
  store.updateState((s) => { s.jobs[Object.keys(s.jobs)[0]].status = 'shortlisted'; s.jobs[Object.keys(s.jobs)[0]].needsWriting = false; });
  work.workList({ now: NOW, commit: true });
  const times = [];
  for (let t = NOW, n = 0; n < 6; n++) { const d = due(t); if (!d) break; times.push(d); t = d.at; store.updateState((s) => { s.claims = {}; }); if (/contact/i.test(d.why)) break; }
  assert.ok(times.some((d) => /contact/i.test(d.why) && d.at === NOW + 7 * DAY), JSON.stringify(times));
});

test('a message that quiet hours hold: at their end', () => {
  reset([sheet()]);
  const night = new Date(2026, 10, 23, 23, 30).getTime();
  const quiet = rules('notify_quiet_hours', '22-7');
  assert.equal(work.buildWorkList(store.loadState(), quiet, night, profile()).items.length, 1);
  assert.equal(work.newWaiting(store.loadState(), quiet, night).tell, null);
  const d = due(night, quiet);
  assert.equal(new Date(d.at).getHours(), 7);
  assert.match(d.why, /message/);
});

test('the printed time is a local time to the minute, never minute 0 or 30, with the same time for CronCreate', () => {
  reset([reviewed(4)]);
  for (const start of [new Date(2026, 10, 23, 11, 40).getTime(), new Date(2026, 10, 23, 12, 3, 30).getTime()]) {
    store.updateState((s) => { s.claims = {}; });
    work.workList({ now: start, commit: true });
    const w = wake.nextWake(start);
    const t = schedule.timeOfLocal(w.next);
    assert.ok(t >= start + work.CLAIM_MS, w.next);
    assert.ok(![0, 30].includes(new Date(t).getMinutes()), w.next);
    const d = new Date(t);
    assert.equal(w.cron, `${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *`);
  }
  assert.equal(schedule.timeOfLocal('2026-02-30T10:00'), null);
  assert.equal(schedule.timeOfLocal('tomorrow'), null);
});

test('J work --commit prints the time only when it hands out nothing new', () => {
  reset([reviewed(4)]);
  const first = J('work', '--commit').json;
  assert.equal(first.wake, undefined);
  assert.match(first.then, /run J work --commit again/);
  const second = J('work', '--commit').json;
  assert.match(second.wake.next, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/);
  assert.match(second.wake.why, /employer page/);
  assert.match(second.then, /J wake/);
  assert.equal(J('work').json.wake, undefined, 'a read prints none');
});

test('J wake saves the time, the reason and the task id, and needs the task id', () => {
  reset([reviewed(4)]);
  const refused = J('wake', '--next', '2030-01-02T09:04', '--why', 'tomorrow', '--task', 't1');
  assert.equal(refused.code, 4, 'work is due and nobody has it');
  assert.deepEqual(refused.json.due, { employer_page: 1 });
  J('work', '--commit');
  assert.equal(J('wake', '--next', '2030-01-02T09:04', '--why', 'tomorrow').code, 2, 'no task id');
  assert.equal(J('wake', '--next', '2030-01-02T09:04', '--task', 't1').code, 2, 'no reason');
  assert.equal(J('wake', '--next', 'soon', '--why', 'x', '--task', 't1').code, 2);
  assert.equal(store.loadState().wake, null, 'nothing saved by a refusal');
  const r = J('wake', '--next', '2030-01-02T09:04', '--why', 'tomorrow', '--task', 't1');
  assert.equal(r.code, 0);
  assert.deepEqual([r.json.wake.search, r.json.wake.why, r.json.wake.taskId], ['2030-01-02T09:04', 'tomorrow', 't1']);
  assert.ok(r.json.wake.next < r.json.wake.search, 'the work handed out comes back first: that time is the alarm');
  assert.equal(r.json.alarm, undefined);
  assert.match(report.renderReport(store.loadState(), empty, { now: Date.now() }), /Loop: next check .*, while this session is open\./);
  store.updateState((s) => { s.claims = {}; s.jobs = {}; });
  assert.equal(J('wake', '--next', 'none', '--why', 'the person asked for a pause').code, 0, 'no time at all needs no task id');
  assert.equal(J('profile', 'get').json.alarm, undefined);
});

test('J wake hands over what was not told yet, once, as facts grouped by what waits', () => {
  reset([]);
  J('work', '--commit');
  store.updateState((s) => { for (const c of ['Acme', 'Globex', 'Acme']) { const j = mkJob({ status: 'apply_ready', company: c }); s.jobs[j.key] = j; j.fillReady = { at: new Date(NOW).toISOString() }; } });
  const call = () => J('wake', '--next', 'none', '--why', 'x').json;
  assert.deepEqual(call().tell, [{ what: 'filled, waiting for the person to press submit', count: 3, companies: ['Acme', 'Globex'] }]);
  assert.equal(call().tell, undefined);
});

test('alarm: none only after a round, with no time ahead saved', () => {
  reset([reviewed(4)]);
  assert.equal(J('profile', 'get').json.alarm, undefined, 'before the first round there is no noise');
  J('work', '--commit');
  assert.equal(J('profile', 'get').json.alarm, undefined, 'a round is open: the alarm comes last');
  store.updateState((s) => { s.claims = {}; });
  assert.equal(J('profile', 'get').json.alarm, 'none');
  store.updateState((s) => { s.wake = { next: '2030-01-02T09:04', why: 'w', taskId: 't' }; });
  assert.equal(J('profile', 'get').json.alarm, undefined);
});

test('a time that passed is said once, is due at once, and counts as one wake', () => {
  reset([reviewed(4)]);
  const past = schedule.localTime(Date.now() - 3 * 3600000);
  store.updateState((s) => { s.wake = { next: past, why: 'w', taskId: 't' }; s.roundRan = true; });
  assert.equal(J('profile', 'get').json.alarm, 'none');
  const first = J('work', '--commit', '--unattended').json;
  assert.equal(first.missed, past);
  assert.equal(first.items.length, 1, 'what is due is handed out at once');
  assert.equal(J('work', '--commit', '--unattended').json.missed, undefined);
  assert.equal(store.loadState().wakes.length, 1);
});

test('an alarm on time says nothing is missed', () => {
  reset([reviewed(4)]);
  store.updateState((s) => { s.wake = { next: schedule.localTime(Date.now() - MIN), why: 'w', taskId: 't' }; });
  assert.equal(J('work', '--commit', '--unattended').json.missed, undefined);
  assert.equal(store.loadState().wakes.length, 1);
});

test('two sessions: the second alarm hands out no item that the first has, and each session saves its own alarm', () => {
  reset([reviewed(4), reviewed(5)]);
  const a = J('work', '--commit', '--unattended').json;
  assert.equal(a.items.length, 2);
  const b = J('work', '--commit', '--unattended').json;
  assert.deepEqual([b.items.length, b.stillOut], [0, 2]);
  assert.ok(b.wake.next !== 'none');
  assert.equal(J('wake', '--next', b.wake.next, '--why', 'a', '--task', 'first').code, 0);
  assert.equal(J('wake', '--next', b.wake.next, '--why', 'b', '--task', 'second').code, 0);
  assert.equal(store.loadState().wake.taskId, 'second');
  assert.equal(J('work', '--commit').json.items.length, 2, 'a turn of the person lists them');
});

test('two sessions: a job that waits for its judgment goes into one slice only', () => {
  reset([mkJob()]);
  const a = J('work', '--commit', '--groups', '--unattended').json;
  assert.equal(a.groups.length, 1);
  const b = J('work', '--commit', '--groups', '--unattended').json;
  assert.ok(!b.groups || !b.groups.length, JSON.stringify(b.groups));
});

// An installed plugin in the test home: the skill's files under the cache, as Claude Code keeps them.
const config = path.join(home, '.claude');
const install = (version) => {
  const root = path.join(config, 'plugins', 'cache', 'eververb', 'everjobs', version);
  fs.cpSync(SKILL, path.join(root, 'skills', 'everjobs-start'), { recursive: true });
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'everjobs@eververb': [{ scope: 'user', installPath: root, version }] } }));
  return root;
};
const jobsOf = (root) => path.join(root, 'skills', 'everjobs-start', 'scripts', 'jobs.mjs');
const call = (root, args, extra = {}) => JSON.parse(spawnSync(process.execPath, [jobsOf(root), ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, TENJIN_SKILLS_DIR: process.env.TENJIN_SKILLS_DIR, CLAUDE_CONFIG_DIR: config, PATH: `${path.join(home, 'bin')}:/usr/bin:/bin`, ...extra } }).stdout);

test('a new version is checked for at the end of a round, and an update between two rounds is said by the next J work', () => {
  reset([reviewed(4)]);
  const log = path.join(home, 'claude.log');
  fs.mkdirSync(path.join(home, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(home, 'bin', 'claude'), `#!/bin/sh\necho "$@" >> "${log}"\n`, { mode: 0o755 });
  const old = install('1.0.0');
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ extraKnownMarketplaces: { eververb: { source: { source: 'github', repo: 'BackTrackCo/eververb' }, autoUpdate: true } } }));
  call(old, ['work', '--commit']);
  assert.equal(call(old, ['work', '--commit']).updated, undefined);
  call(old, ['wake', '--next', '2030-01-02T09:04', '--why', 'w', '--task', 't'], { DISABLE_AUTOUPDATER: '' });
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['plugin marketplace update eververb', 'plugin update everjobs@eververb']);
  install('1.1.0');
  fs.writeFileSync(path.join(old, '.orphaned_at'), '1');
  assert.match(call(old, ['work', '--commit']).updated, /^updated: .*J start status/);
  assert.ok(call(old, ['start', 'status']).instructions, 'the new instructions come from J start status');
  fs.rmSync(path.join(config, 'plugins', 'installed_plugins.json'));
  const gone = call(old, ['work', '--commit']);
  assert.match(gone.removed, /^restart: /);
  assert.equal(gone.wake, undefined, 'no alarm from a removed plugin');
});

// Upkeep items for the model: a resume with no saved first name is one.
const unnamed = { resumeText: 'Ana Rivera\nProduct manager' };
const WAKE = ['wake', '--next', '2030-01-02T09:04', '--why', 'w', '--task', 't'];
const ids = (json) => ((json.upkeep || {}).todo || []).map((t) => t.id);

test('an open upkeep item is asked for once before the alarm is taken, at each end of a round', () => {
  reset([], unnamed);
  J('work', '--commit');
  // a refusal that a turn never followed up does not count for a later turn
  store.updateState((s) => { s.upkeepAsked = { ids: ['name'], at: new Date(Date.now() - work.CLAIM_MS - MIN).toISOString() }; });
  for (const round of [1, 2]) {
    store.updateState((s) => { s.wake = null; });
    const refused = J(...WAKE);
    assert.equal(refused.code, 4, `round ${round}`);
    assert.deepEqual(ids(refused.json), ['name']);
    assert.match(refused.json.upkeep.todo[0].do, /J fact set first_name/);
    assert.equal(store.loadState().wake, null, 'no alarm yet');
    // the item failed: the alarm is taken now, so the turn can end
    assert.equal(J(...WAKE).code, 0);
    assert.equal(store.loadState().wake.taskId, 't');
  }
  J('fact', 'set', 'first_name', 'Ana');
  assert.equal(J(...WAKE).code, 0, 'a done item is not asked for');
});

test('an alarm turn after an update lists the upkeep items', () => {
  reset([], unnamed);
  store.updateState((s) => { s.upkeepStamp = 'the-version-before'; });
  const woken = J('work', '--commit', '--unattended').json;
  assert.deepEqual(ids(woken), ['name']);
  assert.match(woken.upkeep.next, /do each item of `todo` first/);
});

test('an open batch: the upkeep items wait, and the alarm is taken', async () => {
  const batch = await import(`${S}batch.mjs`);
  reset([], unnamed);
  batch.openBatch({ mode: 'attended' });
  const r = J(...WAKE);
  batch.closeBatch();
  assert.equal(r.code, 0, r.stdout);
  assert.equal(J(...WAKE).code, 4, 'asked for after the batch');
});

test('the code items of upkeep run before the first list after an update is read, also in an alarm turn', () => {
  // a verdict saved before verdicts named the wants: upkeep stamps it, so the job is not reviewed a second time
  reset([{ ...reviewed(4), wantsFor: undefined, status: 'shortlisted' }], { places: ['Berlin'] });
  const before = J('work', '--unattended').json.items.map((i) => i.reason);
  store.updateState((s) => { for (const j of Object.values(s.jobs)) delete j.wantsFor; s.found = ['an old field']; s.upkeepStamp = 'the-version-before'; });
  const woken = J('work', '--commit', '--unattended').json;
  assert.equal(store.loadState().found, undefined);
  assert.deepEqual(woken.items.map((i) => i.reason), before, 'the list is the one after upkeep');
  assert.ok(!woken.items.some((i) => i.reason === 'review_due'), JSON.stringify(woken.items));
});

test('an update that the end of a round installs: its upkeep item is asked for in the same turn', () => {
  reset([], unnamed);
  store.updateState((s) => { delete s.release; delete s.upkeepAsked; }); // the check is due
  const cache = path.join(config, 'plugins', 'cache', 'eververb', 'everjobs');
  fs.rmSync(cache, { recursive: true, force: true });
  const old = install('2.0.0');
  const fresh = install('2.1.0');
  const installed = path.join(config, 'plugins', 'installed_plugins.json');
  const nextInstalled = fs.readFileSync(installed, 'utf8');
  fs.writeFileSync(path.join(home, 'installed_next.json'), nextInstalled);
  fs.writeFileSync(installed, nextInstalled.replaceAll(fresh, old));
  fs.mkdirSync(path.join(home, 'bin'), { recursive: true });
  // the fake `claude plugin update` marks the old folder as replaced and names the new one
  fs.writeFileSync(path.join(home, 'bin', 'claude'), `#!/bin/sh\ncp "${path.join(home, 'installed_next.json')}" "${installed}"\necho 1 > "${path.join(old, '.orphaned_at')}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ extraKnownMarketplaces: { eververb: { source: { source: 'github', repo: 'BackTrackCo/eververb' }, autoUpdate: true } } }));
  const r = call(old, WAKE, { DISABLE_AUTOUPDATER: '' });
  assert.match(r.updated, /^updated: .*J start status/);
  assert.deepEqual(ids(r), ['name']);
  assert.equal(r.refused, 'upkeep items are open');
  assert.equal(call(old, WAKE, { DISABLE_AUTOUPDATER: '' }).wake.taskId, 't');
});

