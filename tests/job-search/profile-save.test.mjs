import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { JOBS, runJobs, tmpHome } from './helpers/env.mjs';

// The profile has one way to be saved (`saveProfile`): two saves at the same moment both keep their change.
const home = tmpHome();
const { readProfile, saveProfile } = await import('../../skills/everjobs-start/scripts/lib/profile.mjs');
const { commands } = await import('../../skills/everjobs-start/scripts/jobs.mjs');
const J = (...a) => runJobs(home, a);
const together = (list) => Promise.all(list.map((args) => new Promise((done) => {
  const p = spawn(process.execPath, [JOBS, ...args], { env: { ...process.env, PATH: '/usr/bin:/bin' } });
  p.stdout.resume();
  p.on('close', done);
})));

test('commands that save the profile at the same moment all keep their change', async () => {
  assert.equal(J('profile', 'set', '{"places":["Toronto"]}').code, 0);
  const codes = await together([
    ['fact', 'set', 'school', 'Example University'],
    ['fact', 'set', 'notice_period', '2 weeks'],
    ['fact', 'set', 'account', 'one.example.test'],
    ['fact', 'set', 'account', 'two.example.test'],
    ['frequency', 'set', 'every 3 hours'],
    ['freelance', 'set', 'also'],
    ['eeo', 'set', 'Decline all'],
    ['profile', 'set', '{"search":{"role":"designer"}}'],
  ]);
  assert.deepEqual([...new Set(codes)], [0]);
  const p = readProfile();
  assert.deepEqual([p.places, p.facts.school, p.facts.notice_period, p.frequency, p.freelance, p.eeoText, p.search], [['Toronto'], 'Example University', '2 weeks', 'every_180m', 'also', 'Decline all', { role: 'designer' }]);
  assert.deepEqual(p.facts.account.split(' ').sort(), ['one.example.test', 'two.example.test'], 'each account that was added is there');
});

test('a fact saved while the resume link is still loading is kept', async (t) => {
  t.mock.method(dns.promises, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
  t.mock.method(process.stdout, 'write', () => true);
  t.mock.method(globalThis, 'fetch', async () => {
    assert.equal(J('fact', 'set', 'phone', '555 0100').code, 0);
    return new Response(`<p>${'Pat Example, product designer at Placeholder Corp. '.repeat(4)}</p>`, { headers: { 'content-type': 'text/html' } });
  });
  await commands.resume(['set'], { url: 'https://resume.example.test/pat' });
  const p = readProfile();
  assert.match(p.resumeText, /Pat Example/);
  assert.equal(p.facts.phone, '555 0100');
});

test('a change with a bad shape saves nothing, and a fault that was there before does not stop a good one', () => {
  fs.writeFileSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), JSON.stringify({ places: ['Toronto'], windowDays: 'ten' }));
  assert.throws(() => saveProfile((cur) => ({ ...cur, places: 'Berlin' })), /not saved: places must be a list/);
  assert.deepEqual(readProfile().places, ['Toronto']);
  assert.equal(J('frequency', 'set', 'weekly').code, 0);
  assert.equal(readProfile().frequency, 'weekly');
});

test('a field nothing reads is refused and says where it goes; one saved before does not stop a good change', () => {
  const file = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
  fs.writeFileSync(file, JSON.stringify({ places: ['Toronto'] }));
  const set = (p) => { const r = J('profile', 'set', JSON.stringify(p)); return [r.code !== 0, r.stdout + r.stderr]; };
  const [inSearch, why] = set({ search: { role: 'designer', places: ['Berlin'] } });
  assert.ok(inSearch);
  assert.match(why, /places goes beside search/);
  assert.match(set({ roleWords: ['ux'] })[1], /roleWords goes in search/);
  assert.match(set({ city: 'Berlin' })[1], /nothing reads city/);
  assert.deepEqual(readProfile(), { places: ['Toronto'] });
  fs.writeFileSync(file, JSON.stringify({ city: 'Berlin', search: { role: 'designer', places: ['Berlin'] } }));
  assert.equal(set({ places: ['Berlin'] })[0], false);
  assert.deepEqual(readProfile().places, ['Berlin']);
});
