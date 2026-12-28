import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeFetch, fixture, reader, tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const router = await import(`${S}router.mjs`);
const routed = await import(`${S}routed.mjs`);
const company = await import(`${S}company.mjs`);
const report = await import(`${S}report.mjs`);
const people = await import(`${S}suppliers/people.mjs`);
const { read } = await reader();
const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');
const FX = { company: fixture('router/company-lookup.json'), people: fixture('router/people-search.json') };
const empty = { rules: [], lessons: [] };
const NOW = Date.parse('2026-11-25T12:00:00Z');
function fake(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
  const sf = path.join(dir, 'script.json');
  const lf = path.join(dir, 'log.jsonl');
  fs.writeFileSync(sf, JSON.stringify(script));
  const bin = path.join(dir, 'tenjin');
  fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${sf}" FAKE_LOG="${lf}" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  return { bin, log: () => (fs.existsSync(lf) ? fs.readFileSync(lf, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
}
const client = (f) => new router.RouterClient({ bin: f.bin, timeouts: { ...router.TIMEOUTS, shutdown: 300 } });
const spec = (x) => ({ ...x.step1.json, __text: x.step1.text });
const run = (env, result) => ({ ...env, result: JSON.stringify(result || env.result) });
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });
const job = (n, over = {}) => ({ key: `https://job-boards.greenhouse.io/acme/jobs/${n}`, url: `https://job-boards.greenhouse.io/acme/jobs/${n}`, title: 'Engineer', company: 'Acme Robotics', city: 'New York', status: 'reviewed', hash: `h${n}`, warnings: [], v: 1, contactTitles: ['Engineering Manager', 'Head of Engineering'], ...over });
const add = (...jobs) => store.updateState((s) => { for (const j of jobs) s.jobs[j.key] = j; s.contactsRequested = jobs.map((j) => j.key); });
const lead = (n, c, over = {}) => ({ firstname: `P${n}`, lastname: 'X', headline: 'Eng lead', profileUrl: `https://www.linkedin.com/in/p${n}`, lastJobTitle: 'Engineering Manager', lastCompanyName: c, address: 'New York, NY', ...over });

test('with Tenjin: a free spec, the company lookup run, the domain trusted on a name match and saved with its source, then the people search by domain', async () => {
  reset();
  add(job(11, { company: 'Vercel' }));
  const f = fake({ answers: [spec(FX.company), run(FX.company.step2.envelope), spec(FX.people), run(FX.people.step2.envelope)] });
  const log = await routed.routeContacts({ keys: null, profile: {}, fetch: fakeFetch({}), client: client(f), now: NOW });
  const j = store.loadState().jobs[job(11).key];
  assert.deepEqual([j.employerWebsite, j.employerWebsiteSource], ['vercel.com', 'company_lookup'], 'the bare domain, not the full URL');
  assert.equal(j.companyLinkedinUrl, 'https://www.linkedin.com/company/vercel', 'the company page is kept for a later match');
  assert.equal(j.city, 'New York', 'the registered address is never read as the job\'s city');
  const calls = f.log().filter((l) => l.call).map((l) => l.call);
  assert.deepEqual(calls[0], { tool: 'companyenrich-properties' }, 'the first call is the free spec, by catalog tool id');
  assert.equal(calls[1].id, FX.company.step1.json.id);
  assert.deepEqual(calls[1].input, { name: 'Vercel' }, 'only the name: the board link and the city are code context');
  assert.deepEqual(calls[3].input.query.currentCompanyWebsite, { include: ['vercel.com'] }, 'the people search then filters by the domain');
  assert.equal(log.find((l) => l.status === 'company_lookup').website, 'vercel.com');
  assert.equal(log.at(-1).searchedBy, 'website');
});

test('a person from another company is never recorded when nothing confirms the company', () => {
  const res = { success: true, total: 2, leads: [lead(1, 'Acme Robotics'), lead(2, 'Other Co')] };
  assert.deepEqual(read('people_search', res, { jobKey: 'k', names: ['Acme Robotics'] }).contacts.map((c) => c.name), ['P1 X']);
  assert.ok(read('people_search', res, { jobKey: 'k' }).contacts.every((c) => c.weak === true), 'nothing to confirm a company by: weak');
  assert.throws(() => people.mapper({ titles: ['EM'] }), /no employer website or company name/);
});

test('J contacts route reports every job it did not search; the report says not searched: <reason>, and returned nothing only after a search ran', async () => {
  reset();
  const a = job(21); const b = job(22, { contactsSearched: '2026-11-24' });
  add(a, b);
  store.updateState((s) => { s.contacts[b.key] = [{ name: 'p', title: '', sourceUrl: 'u', how: 'h', cares: 'c' }]; });
  const f = fake({ answers: [spec(FX.company), run(FX.company.step2.envelope), spec(FX.people), run(FX.people.step2.envelope)] });
  const log = await routed.routeContacts({ keys: [a.key, b.key, 'nope'], profile: {}, fetch: fakeFetch({}), client: client(f), now: NOW });
  assert.deepEqual(log.filter((l) => l.status === 'not_searched').map((l) => [l.job, l.reason]), [[b.key, 'a contact is already recorded'], ['nope', 'unknown job']]);
  const text = report.renderReport(store.loadState(), empty, { now: NOW, profile: {} });
  assert.match(text, /Engineer, Acme Robotics: searched, returned nothing/);
  const st = store.loadState();
  assert.equal(st.jobs[b.key].contactsStatus.state, 'not_searched');
  assert.doesNotMatch(report.renderReport({ ...st, contacts: {} }, empty, { now: NOW, profile: {} }).split('## Contacts search')[1] || '', /Engineer, Acme Robotics: searched, returned nothing[\s\S]*Engineer, Acme Robotics: searched, returned nothing/);
  store.updateState((s) => { s.contactsRequested = [b.key]; s.contacts = {}; });
  assert.match(report.renderReport(store.loadState(), empty, { now: NOW, profile: {} }), /not searched: a contact is already recorded/);
});
