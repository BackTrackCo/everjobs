import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, noReferrals } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const overlay = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');
const reset = (jobs = []) => { store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; }); noReferrals(); };

test('the work-list has items, held, inventory, rules, lessons; an empty one says so and still exits 0', () => {
  reset();
  const empty = work.workList({ now: NOW });
  assert.deepEqual(Object.keys(empty).sort(), ['bring', 'empty', 'held', 'heldForPeriod', 'inventory', 'items', 'lessons', 'notify', 'notifyQuiet', 'rules']);
  assert.equal(empty.empty, true);
  const r = runJobs(home, ['work']);
  assert.equal(r.code, 0, 'an empty list is not an error: a new user sees no failure');
  assert.equal(r.json.empty, true);
  reset([mkJob()]);
  assert.equal(work.workList({ now: NOW }).empty, false, 'a job that waits for a judgment is counted: the list is not empty');
  assert.equal(work.workList({ now: NOW }).items.length, 0);
  assert.equal(runJobs(home, ['work']).code, 0);
});

test('every item carries its closed reason and gate text', () => {
  reset([mkJob({ status: 'shortlisted', needsWriting: true }), mkJob({ status: 'apply_ready' })]);
  const wl = work.workList({ now: NOW });
  const reasons = wl.items.map((i) => i.reason).sort();
  assert.deepEqual(reasons, ['apply_ready', 'prepare_due']);
  for (const i of wl.items) assert.ok(i.gate);
});

test('J work prints each gate text once: items name their gate, and the text of every named gate is in gates', () => {
  reset([mkJob(), mkJob(), mkJob(), mkJob({ status: 'apply_ready' })]);
  const lib = work.workList({ now: NOW });
  const printed = runJobs(home, ['work']).json;
  assert.equal(printed.items.filter((i) => i.reason === 'new_job').length, 0);
  assert.equal(printed.judgeWaits, 3);
  assert.deepEqual(Object.keys(printed.gates).sort(), ['apply_ready']);
  const raw = runJobs(home, ['work']).stdout;
  assert.ok(raw.indexOf('"gates"') < raw.indexOf('"items"'), 'the gate texts come before the items, so a cut output still has them');
  for (const i of printed.items) {
    const own = lib.items.find((x) => x.key === i.key && x.reason === i.reason);
    assert.equal(printed.gates[i.gate], own.gate, `${i.reason}: the printed text is the item's own gate`);
  }
});

test('a parked item is never work for the model again until its key or reasons change', () => {
  const j = mkJob();
  reset([j]);
  store.updateState((s) => work.park(s.jobs[j.key], ['captcha']));
  assert.equal(work.workList({ now: NOW }).items.length, 0);
  assert.equal(work.workList({ now: NOW }).empty, true);
  assert.equal(work.workList({ now: NOW }).inventory.length, 1);
  // same key, same reasons: no change
  assert.equal(store.updateState((s) => work.park(s.jobs[j.key], ['captcha'])), false);
  // changed reasons: a change
  assert.equal(store.updateState((s) => work.park(s.jobs[j.key], ['captcha', 'login'])), true);
  // changed content (key includes the hash): a change
  store.updateState((s) => { s.jobs[j.key].hash = 'other'; });
  assert.equal(store.updateState((s) => work.park(s.jobs[j.key], ['captcha', 'login'])), true);
});

test('the notify line: a new item notifies once, an unchanged parked set does not, a changed reason does', () => {
  const j = mkJob({ company: 'Globex' });
  reset([j]);
  store.updateState((s) => work.park(s.jobs[j.key], ['captcha']));
  const first = work.workList({ now: NOW, commit: true });
  assert.match(first.notify, /Globex/);
  assert.ok(first.notify.length < 200);
  assert.doesNotMatch(first.notify, /[*_`#\[\]]/);
  assert.equal(work.workList({ now: NOW, commit: true }).notify, null);
  store.updateState((s) => work.park(s.jobs[j.key], ['login']));
  assert.ok(work.workList({ now: NOW, commit: true }).notify);
  assert.equal(work.workList({ now: NOW, commit: true }).notify, null);
});

test('applications waiting for a yes notify; notify_off and quiet hours silence it', () => {
  reset([mkJob({ status: 'apply_ready' }), mkJob({ status: 'apply_ready' })]);
  assert.match(work.workList({ now: NOW }).notify, /2 applications wait for your yes/);
  overlay.addRule({ effect: 'notify_off', value: true, words: 'stop notifying me' });
  assert.equal(work.workList({ now: NOW }).notify, null);
  overlay.removeRule(overlay.loadOverlay().rules[0].id);
  const h = new Date(NOW).getHours();
  overlay.addRule({ effect: 'notify_quiet_hours', value: `${h}-${(h + 2) % 24}`, words: 'no pushes at night' });
  assert.equal(work.workList({ now: NOW, commit: true }).notify, null);
  // not committed while quiet, so it still pushes after quiet hours
  overlay.removeRule(overlay.loadOverlay().rules[0].id);
  assert.ok(work.workList({ now: NOW, commit: true }).notify);
});

test('a job past new whose verdict went stale stays in the plain list, and --groups hands it to a slice', () => {
  reset();
  const j = mkJob({ status: 'apply_ready', fit: 88, mark: 'fit', reviewedHash: 'old', hash: 'new' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const plain = work.workList({ now: NOW });
  assert.ok(plain.items.some((i) => i.key === j.key && i.reason === 'review_due'));
  assert.match(plain.items.find((i) => i.reason === 'review_due').gate, /J work --commit --groups/);
  assert.equal(plain.judgeWaits, undefined, 'only what the round judges first is counted');
  const grouped = work.workList({ now: NOW, groups: true });
  assert.ok(grouped.items.some((i) => i.key === j.key && i.reason === 'review_due'), 'the same item is in the list of --groups, where jobs.mjs moves it into a slice file');
});

test('J work --groups, the round\'s own step, prints no update notes and no attended ask, as an unattended call does', () => {
  reset([mkJob()]);
  store.updateState((s) => { s.notesSeen = 0; });
  assert.ok(work.workList({ now: NOW }).notes, 'the plain attended list carries the notes');
  for (const opts of [{ groups: true }, { unattended: true }]) {
    const wl = work.workList({ now: NOW, ...opts });
    assert.equal(wl.notes, undefined, JSON.stringify(opts));
    assert.equal(JSON.stringify(wl.items).includes('"ask"'), false, JSON.stringify(opts));
  }
  const cli = runJobs(home, ['work', '--groups']).json;
  assert.equal(cli.notes, undefined);
});
