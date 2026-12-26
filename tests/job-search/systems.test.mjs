import test from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEMS, inTurn, resetSystems } from '../../skills/everjobs-start/scripts/lib/systems/index.mjs';
import { guardedFetch } from '../../skills/everjobs-start/scripts/lib/net.mjs';

test('every system has the parts the board read uses, and allows its own read address and no other', () => {
  for (const s of SYSTEMS) {
    const url = new URL(s.apiUrl('acme'));
    assert.equal(s.allows(url), true, s.name);
    assert.equal(s.allows(new URL(`http://${url.host}${url.pathname}${url.search}`)), false, `${s.name} http`);
    assert.equal(s.allows(new URL(`https://${url.host}/admin`)), false, `${s.name} other path`);
    assert.equal(s.allows(new URL(`https://${url.host}.example.com${url.pathname}${url.search}`)), false, `${s.name} other domain`);
    assert.equal(s.allows(new URL(`https://user@${url.host}${url.pathname}${url.search}`)), false, `${s.name} user in the address`);
    for (const bad of ['../x', 'a.b.c', 'x/y', '', 'evil.com#']) assert.throws(() => s.apiUrl(bad), /bad board token/, `${s.name} ${bad}`);
  }
});

test('a system read is a logged out GET that follows no redirect, whatever the caller asks', async () => {
  for (const s of SYSTEMS) {
    let seen = null;
    await guardedFetch(s.apiUrl('acme'), { redirect: 'follow', method: 'POST', headers: { cookie: 'a=1' } }, async (u, o) => { seen = o; return { ok: true }; });
    assert.equal(seen.method, 'GET');
    assert.equal(seen.redirect, 'manual');
    assert.equal(seen.headers.cookie, undefined);
  }
  await assert.rejects(guardedFetch('https://careers.example.com/jobs.rss', {}, async () => ({})), /host not allowed/);
});

test('after a 429 or a 403 a system is not asked again in the command', async () => {
  for (const status of [429, 403]) {
    resetSystems();
    const s = { name: 'fake', pauseMs: 0 };
    let calls = 0;
    const get = () => inTurn(s, async () => { calls++; return { status }; });
    await get();
    await assert.rejects(get(), new RegExp(`not read: fake answered ${status}`));
    assert.equal(calls, 1);
  }
  resetSystems();
});
