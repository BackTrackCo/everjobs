// The person's choices for the two pauses (`J rules add`): how long a bot check's pause lasts and what waits, and whether a send that went
// out unchecked stops all sending or holds its company. The defaults are what parallel.test.mjs and last-check.test.mjs hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, runJobs, tmpHome, lastCheck, stepOf, said } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const J = (...a) => runJobs(home, a);
const board = (n, token, company) => {
  const url = `https://job-boards.greenhouse.io/${token}/jobs/${n}`;
  return mkJob({ key: url, status: 'apply_ready', company, title: `Engineer ${n}`, fit: 100 - n, verifiedAt: new Date().toISOString(), employerPosting: { url, system: 'greenhouse', token, jobId: String(n), source: 'apply_link', confidence: 'exact' }, sheet: { hash: `h${n}`, passed: true, eeoMissing: false, fields: [] }, v: 1 });
};
const a = board(1, 'acme', 'Acme'); const b = board(2, 'acme', 'Acme'); const c = board(3, 'globex', 'Globex');
const reset = () => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of [a, b, c]) { s.jobs[j.key] = structuredClone(j); s.approvals[j.key] = { sheetHash: j.sheet.hash }; } });
  J('profile', 'set', JSON.stringify({ eeoText: 'Decline every voluntary demographic question (test placeholder).' }));
  for (const r of J('rules').json) J('rules', 'remove', r.id);
  J('batch', 'open');
};
// rules change only between batches, as for every rule
const between = (...args) => { J('batch', 'close'); const r = J(...args); J('batch', 'open'); return r; };
const set = (effect, value) => between('rules', 'add', '--effect', effect, '--value', value, '--words', 'w');
const next = () => J('apply', 'next', '--all').json;
const out = (r) => r.handouts.map((h) => h.key);
// the first job's form goes out with no last check on file
const unchecked = () => J('ops', JSON.stringify([{ op: 'transition', key: a.key, to: 'submitted', step: stepOf(a.key) }])).json;
const age = (minutes) => store.updateState((s) => { for (const x of s.stops) x.at = new Date(Date.now() - minutes * 60000).toISOString(); });

test('after a bot check the person sets how long applications wait, and whether only that company waits', () => {
  reset();
  assert.equal(J('apply', 'next').json.handout.key, a.key);
  J('stop', a.key, '--step', stepOf(a.key), '--kind', 'captcha');
  const whole = next();
  assert.deepEqual(whole.queue.filter((q) => q.reason === 'site_paused').map((q) => q.key), [b.key, c.key]);
  assert.equal(whole.checkSay, 'New applications to Acme, Globex wait up to 30 minutes after a bot check. You can ask me to change how long or what waits.');
  assert.equal(set('captcha_scope', 'company').code, 0);
  const narrow = next();
  assert.deepEqual(out(narrow), [c.key], 'another company on the same hiring system goes on');
  assert.deepEqual(narrow.queue.filter((q) => q.reason === 'site_paused'), [{ key: b.key, reason: 'site_paused' }]);
  set('captcha_minutes', '90');
  age(45);
  assert.match(next().checkSay, /^New applications to Acme wait up to 90 minutes/);
  set('captcha_minutes', '0');
  const none = next();
  assert.deepEqual([out(none), none.checkSay], [[b.key], undefined]);
  for (const [effect, value] of [['captcha_minutes', '-1'], ['captcha_minutes', 'soon'], ['captcha_scope', 'board'], ['unchecked_pause', 'none']]) assert.notEqual(set(effect, value).code, 0, `${effect} ${value}`);
});

test('a send that went out unchecked stops all sending unless the person holds only that company, which stays held until "go on"', () => {
  reset();
  assert.equal(J('apply', 'next').json.handout.key, a.key);
  const r = unchecked();
  assert.match(r.say, /^Sending is paused\. .*Or tell me to hold only that company and go on with the others\.$/);
  assert.equal(next().refused, 'sending_paused');
  // the choice alone lets the others go on, in the pause that runs
  set('unchecked_pause', 'company');
  const narrow = next();
  assert.deepEqual(out(narrow), [c.key]);
  assert.deepEqual(narrow.queue, [{ key: b.key, reason: 'company_held' }]);
  const held = lastCheck(home, b.key, b.sheet.hash);
  assert.equal(held.code, 4);
  assert.equal(store.loadState().jobs[a.key].status, 'submitted', 'the job itself never goes out again');
  assert.match(J('report').stdout, /Applications to Acme are on hold, and other forms go on\..*You can also have me stop all sending instead\./);
  assert.equal(store.loadState().jobs[b.key].parked, null);
  J('batch', 'close');
  store.updateState((s) => { s.leads = ['Acme', 'Initech'].map((employer) => ({ url: `hn:${employer}`, key: `hn:${employer}`, source: 'hn', channel: 'email', email: `jobs@${employer}.test`, emailFromPost: true, employer, role: 'Engineer', status: 'new', intro: { channel: 'email', subject: employer, text: 'A short note.' }, joinedJob: null })); });
  J('email', 'connector', 'send');
  J('consent', 'record', 'email');
  J('email', 'batch');
  const mail = J('email', 'next', '--unattended').json;
  assert.deepEqual([mail.handout.subject, mail.queue.map((q) => q.reason)], ['Initech', ['company_held']]);
  J('batch', 'open');
  // the person's own pause still stops everything, and stays when another send turns out unchecked
  J('sending', 'pause');
  assert.equal(next().refused, 'sending_paused');
  J('sending', 'resume');
  assert.deepEqual(out(next()), [b.key], '"go on" frees the company');
});

test('with the choice made before, the other forms go on at once, and a pause the person asked for is kept', () => {
  reset();
  set('unchecked_pause', 'company');
  assert.equal(J('apply', 'next').json.handout.key, a.key);
  J('sending', 'pause');
  assert.match(unchecked().say, /^Sending is paused\./);
  assert.equal(next().refused, 'sending_paused');
  J('sending', 'resume');
  reset();
  set('unchecked_pause', 'company');
  J('apply', 'next');
  assert.match(unchecked().say, /^Applications to Acme are on hold/);
  assert.match(said(J('work', '--commit').json.tell), /applications to this company are on hold: .*? Acme/);
  assert.deepEqual(out(next()), [c.key]);
  between('rules', 'remove', J('rules').json[0].id);
  assert.equal(next().refused, 'sending_paused', 'without the choice all sending stops');
});
