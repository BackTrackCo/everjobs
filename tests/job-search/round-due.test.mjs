import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, noReferrals, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const J = (...a) => runJobs(home, a);
const lead = { url: 'hn:1', key: 'hn:1', source: 'hn', channel: 'email', author: 'poster1', handle: null, email: 'hire@acme.test', emailFromPost: true, employer: 'Acme', role: 'Engineer', place: '', excerpt: 'x', status: 'new', intro: { channel: 'email', subject: 'Hello', text: 'A short note.', writtenAt: 'x' }, joinedJob: null };

test('a round with no watcher hands out what may be sent, the intro email and the company events, and does not claim them', () => {
  J('profile', 'set', JSON.stringify({ updates: false, events: true, search: { role: 'software engineer', place: 'Berlin' } }));
  const ready = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/55', company: 'Globex', status: 'apply_ready', fit: 90, city: 'Berlin', sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] }, v: 1 });
  store.updateState((s) => { s.jobs[ready.key] = ready; s.leads = [lead]; });
  noReferrals();
  const reasons = (r) => r.items.map((i) => i.reason);
  const first = reasons(J('work', '--commit').json);
  for (const r of ['apply_ready', 'email_due', 'events_due']) assert.ok(first.includes(r), `${r} in ${first}`);
  assert.deepEqual(reasons(J('work', '--commit').json), first, 'an item that was not finished is handed out again');
  assert.deepEqual(Object.keys(store.loadState().claims).filter((k) => !k.endsWith('search_due')), []);
});
