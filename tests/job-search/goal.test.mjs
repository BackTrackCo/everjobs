// The goal in words: what an older setup saved becomes one sentence in the note, once, and `J usage` reads what Claude Code says.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const { noteOf, setNote } = await import('../../skills/everjobs-start/scripts/lib/prefs.mjs');
const { goalSentence } = await import('../../skills/everjobs-start/scripts/lib/upkeep.mjs');
const { claudeUsage } = await import('../../skills/everjobs-start/scripts/lib/usage.mjs');

const J = (...a) => runJobs(home, a);
const dir = path.join(home, '.tenjin-skills', 'job-search');
const rule = (value) => ({ rules: [{ id: 'r', effect: 'period_max', value, words: 'w', date: '2026-12-01' }], lessons: [] });
const empty = { rules: [], lessons: [] };
const reset = () => { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); store.updateState((s) => { Object.assign(s, store.emptyState()); }); };
// a person whose setup an older version recorded
const older = (profile, value, { searched = true } = {}) => {
  reset();
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(profile));
  if (value !== undefined) ov.addRule({ effect: 'period_max', value, words: 'w' });
  store.updateState((s) => { s.start = { positionsAt: '2026-11-19T10:00:00.000Z' }; if (searched) s.routed.lastSearchAt = '2026-12-01T10:00:00.000Z'; });
};

test('each saved interval and count is one sentence about when and how many, and nothing when the default is all there is', () => {
  const said = (frequency, value, opts) => goalSentence({ frequency }, value === undefined ? empty : rule(value), opts);
  assert.equal(said('daily'), null);
  assert.equal(goalSentence({}, empty), null);
  assert.equal(said('twice_daily'), 'Look for new jobs twice a day.');
  assert.equal(said('weekly'), 'Look for new jobs once a week.');
  assert.equal(said('every_60m'), 'Look for new jobs every hour.');
  assert.equal(said('every_180m'), 'Look for new jobs every 3 hours.');
  assert.equal(said('every_2880m'), 'Look for new jobs every 2 days.');
  assert.equal(said('every_20160m'), 'Look for new jobs every 2 weeks.');
  assert.equal(said('every_90m'), 'Look for new jobs every 90 minutes.');
  assert.equal(said('daily', 5), 'Look for new jobs every day and bring me up to 5 each day.');
  assert.equal(said('twice_daily', 5), 'Look for new jobs twice a day and bring me up to 5 each time, at most 10 a day.');
  assert.equal(said('weekly', 5), 'Look for new jobs once a week and bring me up to 5 each time.');
  assert.equal(said('every_180m', 5), 'Look for new jobs every 3 hours and bring me up to 5 each time, at most 40 a day.');
  assert.equal(said('every_4320m', 5), 'Look for new jobs every 3 days and bring me up to 5 each time, at most 11 a week.');
  assert.equal(said('every_43200m', 5), 'Look for new jobs every 30 days and bring me up to 5 each time.');
  assert.equal(said('daily', 'none'), 'Look for new jobs every day, with no limit on how many you bring me.');
  assert.equal(said('daily', { perRound: 10, per: 'week' }), 'Look for new jobs every day and bring me up to 10 a week.');
  assert.equal(said('daily', { catchUp: 20, perRound: 5 }, { searched: false }), 'Look for new jobs every day and bring me up to 5 each day. In the first search, up to 20.');
  assert.equal(said('daily', { catchUp: 20, perRound: 5 }), 'Look for new jobs every day and bring me up to 5 each day.');
});

test('upkeep writes the sentence into the note once, says so, and raises no limit', () => {
  for (const [frequency, value] of [['daily', 5], ['twice_daily', 10], ['weekly', 5], ['every_180m', 5], ['every_4320m', 7], ['daily', 'none'], ['daily', { catchUp: 20, perRound: 5 }], ['every_60m', undefined]]) {
    older({ frequency }, value);
    const limit = () => ap.personLimit(ov.loadOverlay(), { profile: J('profile', 'get').json });
    const before = [limit(), ov.loadOverlay().rules.map((r) => r.value), J('profile', 'get').json.frequency];
    const want = goalSentence({ frequency }, ov.loadOverlay());
    const first = J('start', 'status').json;
    assert.ok(first.upkeep.notes.includes(want), `${frequency} ${JSON.stringify(value)}: ${first.upkeep.notes}`);
    assert.equal(noteOf().split(want).length, 2, 'in the note once');
    assert.deepEqual([limit(), ov.loadOverlay().rules.map((r) => r.value), J('profile', 'get').json.frequency], before, 'the saved values stay, so the version before still reads them');
    J('notes', 'seen');
    setNote('Remote only.');
    J('start', 'status');
    assert.equal(noteOf(), 'Remote only.', 'the person took it out: it does not come back');
  }
});

test('a person with no saved values gets no sentence, and a new setup never gets one', () => {
  older({ frequency: 'daily' });
  J('start', 'status');
  assert.equal(noteOf(), '');
  reset();
  J('start', 'status');
  assert.equal(noteOf(), '');
  J('profile', 'set', JSON.stringify({ search: { role: 'engineer' }, places: ['Berlin'] }));
  assert.equal(J('start', 'record', '--mode', 'attended').code, 0);
  J('start', 'status');
  assert.equal(noteOf(), '');
});

test('the sentence joins the words the person already has in their note', () => {
  older({ frequency: 'weekly' });
  setNote('Small teams.');
  J('start', 'status');
  assert.match(noteOf(), /^Small teams\.[\s\S]*Look for new jobs once a week\./);
});

test('J usage gives what Claude Code prints, or says why it cannot, and saves nothing', async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-claude-'));
  const fake = (body) => fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const was = process.env.PATH;
  try {
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    fake('[ "$1 $2" = "-p /usage" ] && echo "Current week: 41% used"');
    assert.deepEqual(await claudeUsage(), { text: 'Current week: 41% used', why: null });
    fake('exit 3');
    assert.deepEqual(await claudeUsage(), { text: null, why: 'exit 3' });
    fake('exit 0');
    assert.deepEqual(await claudeUsage(), { text: null, why: 'it printed nothing' });
    fake('exec sleep 5');
    assert.deepEqual(await claudeUsage({ timeoutMs: 100 }), { text: null, why: 'no answer in time' });
  } finally { process.env.PATH = was; fs.rmSync(bin, { recursive: true, force: true }); }
  reset();
  J('start', 'status');
  const saved = () => ['state.json', 'profile.json', 'rules.json'].map((f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : null));
  const before = saved();
  const t = Date.now();
  const r = J('usage'); // the test PATH holds no claude
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.usage, null);
  assert.match(r.json.next, /by the number of searches and forms/);
  assert.ok(Date.now() - t < 30000, 'a missing claude answers at once');
  assert.deepEqual(saved(), before);
});

test('a number saved before the record is what the say-back names, not the default goal', () => {
  reset();
  J('profile', 'set', JSON.stringify({ search: { role: 'engineer' }, places: ['Berlin'] }));
  assert.equal(J('rules', 'add', '--effect', 'period_max', '--value', '3', '--per', 'day', '--words', 'never more than 3 a day').code, 0);
  const r = J('start', 'record', '--mode', 'attended');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.json.say, /at most 3 a day/);
  assert.doesNotMatch(r.json.say, /best 5/);
});
