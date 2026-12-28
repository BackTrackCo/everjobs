import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX, ROOT } from './helpers/env.mjs';
import { tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib';
const store = await import(`${S}/store.mjs`);
const net = await import(`${S}/net.mjs`);
const yc = await import(`${S}/yc.mjs`);
const rd = (f) => fs.readFileSync(path.join(FIX, 'yc', f), 'utf8');
const ROLE = rd('role-software-engineer.html');
const COMPANY_FX = rd('company-placeholder.html');

// The recorded shape with a placeholder company, filled with the company the test asks about.
const companyPage = (name, site) => COMPANY_FX.replaceAll('Example Co', name).replaceAll('https://www.example-co.test', site);
const SITES = { '/companies/karat-financial': ['Karat Financial', 'https://www.karat-financial.test'], '/companies/medplum': ['Medplum', 'https://www.medplum.test'], '/companies/wasmer': ['Wasmer', 'https://www.wasmer.test'], '/companies/bountiful': ['Bountiful', 'https://www.bountiful.test'] };
const O = 'https://www.ycombinator.com';
const NOW = Date.parse('2026-11-25T12:00:00Z');
const profile = { search: { role: 'software engineer', place: 'San Francisco, CA', ycRole: 'software-engineer' }, remote: true };
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });
const page = (text, status = 200) => ({ ok: status < 400, status, text: async () => text, json: async () => ({}) });
const GHMED = { jobs: [{ id: 5, title: 'Software Engineer', company_name: 'Medplum', location: { name: 'San Francisco, California' }, first_published: '2026-11-20T00:00:00Z', content: '' }] };

// A fetch that answers the YC pages and the board APIs, and records every call with its options.
function ycFetch(over = {}) {
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.startsWith(O)) {
      const p = new URL(url).pathname;
      if (over[p] !== undefined) return typeof over[p] === 'number' ? page('', over[p]) : page(over[p]);
      if (p.startsWith('/jobs/role/')) return page(ROLE);
      if (SITES[p]) return page(companyPage(...SITES[p]));
      return page('', 404);
    }
    if (url.startsWith('https://boards-api.greenhouse.io/v1/boards/medplum/')) return { ok: true, status: 200, json: async () => GHMED, text: async () => '' };
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
  f.calls = calls;
  f.yc = () => calls.filter((c) => c.url.startsWith(O));
  return f;
}
const paced = () => { const s = []; const fn = async (ms) => { s.push(ms); }; fn.log = s; return fn; };

test('only the four public paths are fetched, logged out; every other YC path and host is refused', async () => {
  for (const ok of [`${O}/jobs/role/software-engineer`, `${O}/jobs/role/software-engineer/san-francisco`, `${O}/companies/medplum`, `${O}/companies/medplum/jobs/nAbajSt-software-engineer`]) assert.doesNotThrow(() => net.assertAllowed(ok, { yc: true }), ok);
  for (const bad of [`${O}/robots.txt`, `${O}/companies?batch=W20`, `${O}/jobs`, `${O}/library?x=1`, `${O}/verify/abc`, `${O}/companies/medplum/people`, `${O}/jobs/role/a/b/c`, `${O}/jobs/role/software-engineer?x=1`, 'https://www.workatastartup.com/jobs/1', 'https://account.ycombinator.com/authenticate', 'https://news.ycombinator.com/item?id=1', 'http://www.ycombinator.com/jobs/role/designer', 'https://ycombinator.com/jobs/role/designer']) assert.throws(() => net.assertAllowed(bad, { yc: true }), /not a readable Y Combinator page/, bad);
  // without the narrow option every YC host stays refused
  for (const u of [`${O}/jobs/role/software-engineer`, 'https://www.workatastartup.com/jobs/1', 'https://account.ycombinator.com/x']) await assert.rejects(net.guardedFetch(u, {}, async () => page('')), /never-automated host refused/);
  const f = ycFetch();
  await net.guardedFetch(`${O}/jobs/role/software-engineer`, { headers: { cookie: 'a=b' } }, f, { yc: true });
  const o = f.calls[0].opts;
  assert.equal(o.redirect, 'manual');
  assert.equal(o.credentials, 'omit');
  assert.equal(Object.keys(o.headers).some((k) => /cookie|authorization/i.test(k)), false, 'no cookies');
});

test('the recorded role page parses from data-page; a page that changed shape does not', () => {
  const l = yc.parseListing(ROLE);
  assert.deepEqual(l.postings.map((p) => [p.company, p.companyUrl]), [['Karat Financial', '/companies/karat-financial'], ['Medplum', '/companies/medplum'], ['Wasmer', '/companies/wasmer'], ['Bountiful', '/companies/bountiful']]);
  assert.ok(l.places.some((p) => p.slug === 'san-francisco' && p.name === 'San Francisco'));
  assert.ok(l.places.some((p) => p.slug === 'remote'));
  assert.equal(yc.parseListing('<html>no data</html>'), null);
  assert.equal(yc.parseListing(ROLE.replace('WaasJobListingsPage&quot;, &quot;props', 'Other&quot;, &quot;props')), null);
  assert.equal(yc.parseListing(ROLE.replaceAll('&quot;jobPostings&quot;', '&quot;postings&quot;')), null);
  const med = companyPage('Medplum', 'https://www.medplum.com');
  assert.equal(yc.companyWebsite(med, 'Medplum'), 'https://www.medplum.com');
  assert.equal(yc.companyWebsite(med, 'Someone Else'), null, 'the page must be the company asked for');
  assert.equal(yc.companyWebsite('<div></div>', 'Medplum'), null);
  assert.equal(yc.companyWebsite(med.replace('&quot;website&quot;', '&quot;site&quot;'), 'Medplum'), null, 'no props.company.website: no website');
  assert.equal(yc.companyWebsite(med.replace('https://www.medplum.com', 'https://www.ycombinator.com/x'), 'Medplum'), null);
  // only props.company.website is read: another website key elsewhere and any founders are ignored
  const decoy = JSON.stringify({ component: 'ycdc_new/pages/Companies/ShowPage', props: { website: 'https://decoy.test', company: { name: 'Medplum', founders: [{ name: 'Pat Example', website: 'https://pat.test' }] } } });
  const withFounder = `<div data-page="${decoy.replaceAll('"', '&quot;')}"></div>`;
  assert.equal(yc.companyWebsite(withFounder, 'Medplum'), null);
  const src = fs.readFileSync(path.join(ROOT, 'skills', 'everjobs-start', 'scripts', 'lib', 'yc.mjs'), 'utf8');
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /founders|linkedin_url|twitter_url|github_url/, 'no person\'s data is read or stored');
  assert.doesNotMatch(ROLE, /hiringManager&quot;: &quot;/, 'no hiring manager name is recorded');
});

test('a page that fails or changed shape is skipped with one line and not retried', async () => {
  reset();
  const f = ycFetch({ '/jobs/role/software-engineer': '<html>changed</html>' });
  const r = await yc.runYc({ fetch: f, profile, sleep: paced(), now: NOW });
  assert.equal(r.lines.length, 1);
  assert.match(r.lines[0], /^yc: \/jobs\/role\/software-engineer skipped \(the page changed shape\)/);
  assert.equal(f.yc().filter((c) => c.url.endsWith('/jobs/role/software-engineer')).length, 1, 'not retried');
  assert.ok(store.loadState().held.some((h) => h.detail === r.lines[0]));
  // a failing company page: its jobs are still read, without the website, and the page is not asked again
  reset();
  const g = ycFetch({ '/companies/wasmer': 500 });
  const r2 = await yc.runYc({ fetch: g, profile, sleep: paced(), now: NOW });
  assert.ok(r2.lines.some((l) => /^yc: \/companies\/wasmer skipped \(http 500\)/.test(l)));
  assert.equal(g.yc().filter((c) => c.url.endsWith('/companies/wasmer')).length, 1);
  assert.equal(Object.values(store.loadState().jobs).some((j) => j.company === 'Wasmer'), true);
});
