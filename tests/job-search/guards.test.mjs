import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const fo = await import('../../skills/everjobs-start/scripts/lib/fillonly.mjs');
const em = await import('../../skills/everjobs-start/scripts/lib/email.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const J = (...a) => runJobs(home, a);
const dir = path.join(home, '.tenjin-skills', 'job-search');
const NOW = Date.parse('2026-12-14T10:00:00Z');
const rule = (effect, value) => ({ rules: [{ id: effect, effect, value, words: 'w', date: '2026-12-14' }], lessons: [] });
const profile = (extra = {}) => ({ eeoText: 'Decline every voluntary demographic question (test placeholder).', unattended: { minScore: 0, hosts: ['*'] }, referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, ...extra });
const setProfile = (p) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(p)); };
const readProfile = () => JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'));
const ready = (over = {}) => mkJob({ status: 'apply_ready', fit: 95, mark: 'fit', placeFit: 'yes', sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields: [] }, ...over });
const reset = () => { fs.rmSync(dir, { recursive: true, force: true }); store.updateState((s) => { Object.assign(s, store.emptyState()); }); };

test('a fill-only rule for "Meta" fills Meta, never Metabase; "Meta Platforms, Inc." waits for the person', () => {
  const o = rule('fill_only', 'Meta');
  assert.equal(fo.isFillOnly(mkJob({ company: 'Meta' }), o, {}), true);
  assert.equal(fo.isFillOnly(mkJob({ company: 'Metabase' }), o, {}), false, 'a name inside a longer name is another company');
  assert.equal(fo.isFillOnly(mkJob({ company: 'Meta Platforms, Inc.' }), o, {}), false, 'not exact: the person decides');
  assert.equal(ap.guardNearMatch(mkJob({ company: 'Meta Platforms, Inc.' }), o), true);
  assert.equal(ap.guardNearMatch(mkJob({ company: 'Metabase' }), o), false);
  // resolved: the alias and the domain are exact
  const r = rule('fill_only', { name: 'Meta Platforms', aliases: ['Meta'], domains: ['meta.com'] });
  assert.equal(fo.isFillOnly(mkJob({ company: 'Meta Platforms, Inc.' }), r, {}), true);
  assert.equal(fo.isFillOnly(mkJob({ company: 'Instagram', employerWebsite: 'https://meta.com/x' }), r, {}), true);
  assert.equal(fo.isFillOnly(mkJob({ company: 'Metabase', employerWebsite: 'metabase.com' }), r, {}), false);
  assert.equal(fo.isFillOnly(mkJob({ company: 'Anything' }), rule('fill_only', true), {}), true, 'every job');
});

test('a near match to a fill-only company is not filled with no yes, in an attended mode too, and the hold never expires', () => {
  const near = ready({ company: 'Meta Platforms, Inc.' });
  const s = store.emptyState();
  s.jobs[near.key] = near;
  const o = rule('fill_only', 'Meta');
  const why = (st, mode = 'attended') => ap.jobFailure({ job: near, state: st, profile: profile({ applyMode: mode === 'attended' ? 'attended' : 'auto_no_new' }), overlay: o, mode, now: NOW });
  assert.equal(why(s), 'no_recorded_yes');
  assert.equal(why(s, 'unattended'), 'guard_near_match');
  s.approvals[near.key] = { sheetHash: 'sh1' };
  assert.notEqual(why(s), 'no_recorded_yes', 'a yes on the exact form lifts it');
  assert.equal(why(s, 'unattended'), 'guard_near_match', 'an unattended run never takes it');
  assert.equal(ap.guardNearMatch(near, o), true, 'the hold reads no clock: it never expires');
});

test('"Meta Platforms, Inc." is never applied to without a yes when the person excluded "Meta"; email follows the same guard', () => {
  const o = rule('exclude_company', 'Meta');
  const s = store.emptyState();
  const near = ready({ company: 'Meta Platforms, Inc.' });
  s.jobs[near.key] = near;
  assert.equal(ap.jobFailure({ job: near, state: s, profile: profile({ applyMode: 'auto_no_new' }), overlay: o, mode: 'unattended', now: NOW }), 'guard_near_match');
  assert.equal(ap.jobFailure({ job: near, state: s, profile: profile(), overlay: o, mode: 'attended', now: NOW }), 'no_recorded_yes');
  const exact = ready({ company: 'Meta' });
  assert.equal(ap.jobFailure({ job: exact, state: s, profile: profile(), overlay: o, mode: 'attended', now: NOW }), 'company_excluded', 'no yes lifts an exact exclusion');
  const mail = (employer, unattended) => em.recipientProblem(s, { to: 'a@b.test', employer }, o, profile(), { unattended, now: NOW });
  assert.equal(mail('Meta', false), 'excluded_company');
  assert.equal(mail('Meta Platforms', true), 'near_excluded_company');
  assert.equal(mail('Meta Platforms', false), null, 'a draft the person approved is their yes');
  assert.equal(mail('Metabase', true), null);
});

test('upkeep turns each company in the settings into a rule, keeps every name, and the consent stays valid', () => {
  reset();
  setProfile(profile({ unattended: { minScore: 0, hosts: ['*'], excludeCompanies: ['Acme', 'Meta'] } }));
  store.updateState((s) => { ap.recordConsent(s, readProfile(), ov.loadOverlay(), NOW, 'skip'); });
  assert.equal(ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay()).ok, true);
  const r = J('start', 'status');
  assert.match(JSON.stringify(r.json.upkeep.did), /moved the companies you said to skip \(Acme, Meta\)/);
  assert.equal(readProfile().unattended.excludeCompanies, undefined);
  const names = ov.loadOverlay().rules.filter((x) => x.effect === 'exclude_company').map((x) => x.value).sort();
  assert.deepEqual(names, ['Acme', 'Meta']);
  assert.deepEqual(ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay()), { ok: true }, 'automatic sending still runs');
  // a text rule is not resolved: the next upkeep lists it for the model, and a job at a company that may be it waits
  assert.match(JSON.stringify(r.json.upkeep.todo), /guards_unresolved/);
  assert.equal(ap.guardNearMatch(mkJob({ company: 'Acme Robotics Group' }), ov.loadOverlay()), true);
  // resolving a rule changes nothing the consent covered
  const add = J('rules', 'add', '--effect', 'exclude_company', '--value', 'Meta Platforms', '--aliases', 'Meta,Facebook', '--domain', 'meta.com', '--words', 'Skip Meta');
  assert.equal(add.code, 0, add.stdout);
  assert.equal(ov.loadOverlay().rules.filter((x) => x.effect === 'exclude_company').length, 3, 'a different name is a new rule');
});

test('resolving a text rule into aliases and a site leaves the consent valid and the list of open items shorter', () => {
  reset();
  setProfile(profile());
  ov.addRule({ effect: 'exclude_company', value: 'Meta', words: 'never Meta' });
  store.updateState((s) => { ap.recordConsent(s, readProfile(), ov.loadOverlay(), NOW, 'skip'); });
  assert.match(JSON.stringify(J('start', 'status').json.upkeep.todo), /guards_unresolved/);
  assert.equal(J('rules', 'add', '--effect', 'exclude_company', '--value', 'Meta', '--aliases', 'Meta Platforms,Facebook', '--domain', 'meta.com', '--words', 'never Meta').code, 0);
  assert.deepEqual(ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay()), { ok: true });
  assert.equal(J('start', 'status').json.upkeep, undefined);
});
