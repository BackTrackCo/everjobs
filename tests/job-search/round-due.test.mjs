import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { mkJob, noReferrals, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const J = (...a) => runJobs(home, a);
const lead = { url: 'hn:1', key: 'hn:1', source: 'hn', channel: 'email', author: 'poster1', handle: null, email: 'hire@acme.test', emailFromPost: true, employer: 'Acme', role: 'Engineer', place: '', excerpt: 'x', status: 'new', intro: { channel: 'email', subject: 'Hello', text: 'A short note.', writtenAt: 'x' }, joinedJob: null };

test('a round with no watcher hands out what may be sent, the intro email and the company events', () => {
  J('profile', 'set', JSON.stringify({ updates: false, events: true, search: { role: 'software engineer', place: 'Berlin' } }));
  const ready = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/55', company: 'Globex', status: 'apply_ready', fit: 90, city: 'Berlin', sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1 });
  store.updateState((s) => { s.jobs[ready.key] = ready; s.leads = [lead]; });
  noReferrals();
  const reasons = (r) => r.items.map((i) => i.reason);
  assert.equal(J('work').json.then, undefined);
  const out = J('work', '--commit').json;
  assert.match(out.then, /start your wait again/);
  const first = reasons(out);
  for (const r of ['apply_ready', 'email_due', 'events_due']) assert.ok(first.includes(r), `${r} in ${first}`);
  assert.deepEqual(reasons(J('work', '--commit').json), first, 'an item that was not finished is handed out again');
});

const asSession = (id, ...flags) => {
  const r = spawnSync(process.execPath, [path.resolve('skills/everjobs-start/scripts/jobs.mjs'), 'work', ...flags], { encoding: 'utf8', env: { ...process.env, HOME: home, TENJIN_SKILLS_DIR: path.join(home, '.tenjin-skills'), CLAUDE_CODE_SESSION_ID: id, TENJIN_NO_UPDATE_CHECK: '1' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout).items.filter((i) => !i.waitsForPerson).map((i) => i.reason);
};

test('a second session woken by itself is handed no item of the first; the person in it still sees all', () => {
  store.updateState((s) => { s.claims = { 'gone|prepare_due': { at: '2026-01-01T00:00:00Z', by: 'x' } }; });
  const first = asSession('a', '--commit', '--unattended');
  assert.ok(first.includes('events_due'), `${first}`);
  assert.deepEqual(asSession('b', '--commit', '--unattended'), []);
  assert.deepEqual(asSession('a', '--commit', '--unattended'), first);
  assert.ok(asSession('b').includes('events_due'), 'the person\'s own list shows it');
  assert.ok(!store.loadState().claims['gone|prepare_due'], 'a claim past its time is dropped');
});

test('the report counts the lists handed out unattended', () => {
  assert.ok(store.loadState().wakes.length >= 2);
  assert.match(J('report', '--all').stdout, /Work lists handed out unattended in the last day: \d+\./);
});
