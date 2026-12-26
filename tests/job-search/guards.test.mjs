import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as wantsLib from '../../skills/everjobs-start/scripts/lib/wants.mjs';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const qs = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
const { nearHold } = await import('../../skills/everjobs-start/scripts/lib/guards.mjs');
const fo = await import('../../skills/everjobs-start/scripts/lib/fillonly.mjs');
const em = await import('../../skills/everjobs-start/scripts/lib/email.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const J = (...a) => runJobs(home, a);
const dir = path.join(home, '.tenjin-skills', 'job-search');
const NOW = Date.parse('2026-12-14T10:00:00Z');
const rule = (effect, value) => ({ rules: [{ id: effect, effect, value, words: 'w', date: '2026-12-14' }], lessons: [] });
const profile = (extra = {}) => ({ eeoText: 'Decline every voluntary demographic question (test placeholder).', places: ['Berlin'], referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, ...extra });
const setProfile = (p) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(p)); store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.wantsFor !== undefined) j.wantsFor = wantsLib.wantsVersion(p); }); };
const readProfile = () => JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'));
const ready = (over = {}) => mkJob({ status: 'apply_ready', fit: 95, mark: 'fit', action: 'send', wantsFor: wantsLib.wantsVersion(profile({ applyMode: 'auto_no_new' })), sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields: [] }, ...over });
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
  const why = (st, applyMode = 'attended') => { near.wantsFor = wantsLib.wantsVersion(profile({ applyMode })); const r = ap.applyNext({ state: st, profile: profile({ applyMode }), overlay: o, now: NOW, batchOpen: true }); return r.handout ? 'goes' : r.queue[0].reason; };
  ap.recordConsent(s, profile(), NOW);
  assert.equal(why(s), 'no_recorded_yes');
  assert.equal(why(s, 'fill_only'), 'no_recorded_yes');
  assert.equal(why(s, 'auto_no_new'), 'guard_near_match');
  s.approvals[near.key] = { sheetHash: 'sh1' };
  for (const mode of ['attended', 'fill_only', 'auto_no_new']) assert.equal(why(s, mode), 'goes', `${mode}: a yes on the exact form lifts it`);
  assert.equal(ap.guardNearMatch(near, o), true, 'the hold reads no clock: it never expires');
});

test('"Meta Platforms, Inc." is never applied to without a yes when the person excluded "Meta"; email follows the same guard', () => {
  const o = rule('exclude_company', 'Meta');
  const s = store.emptyState();
  const near = ready({ company: 'Meta Platforms, Inc.' });
  s.jobs[near.key] = near;
  assert.equal(ap.needsYes(near, profile({ applyMode: 'auto_no_new' }), o, NOW), 'guard_near_match');
  const exact = ready({ company: 'Meta' });
  assert.equal(ap.jobFailure({ job: exact, state: s, profile: profile(), overlay: o, now: NOW }), 'company_excluded', 'no yes lifts an exact exclusion');
  const mail = (employer, unattended) => em.recipientProblem(s, { to: 'a@b.test', employer }, o, profile(), { unattended, now: NOW });
  assert.equal(mail('Meta', false), 'excluded_company');
  assert.equal(mail('Meta Platforms', true), 'near_excluded_company');
  assert.equal(mail('Meta Platforms', false), null, 'a draft the person approved is their yes');
  assert.equal(mail('Metabase', true), null);
});

test('a new "never" or "only fill" beats an earlier yes to a company with a similar name; a yes after it counts, and so does "another company"', () => {
  for (const effect of ['exclude_company', 'fill_only']) {
    const near = ready({ key: 'https://boards.greenhouse.io/meta/jobs/1', company: 'Meta Platforms, Inc.' });
    const other = ready({ key: 'https://boards.greenhouse.io/acme/jobs/2', company: 'Acme' });
    const yes = () => store.updateState((s) => { for (const j of [near, other]) { s.jobs[j.key] ||= j; s.approvals[j.key] = { sheetHash: 'sh1', at: new Date().toISOString() }; } });
    const approved = () => Object.keys(store.loadState().approvals);
    const never = () => assert.equal(J('rules', 'add', '--effect', effect, '--value', 'Meta', '--words', 'not Meta').code, 0);
    reset();
    setProfile(profile({ applyMode: 'attended' }));
    yes();
    never();
    assert.deepEqual(approved(), [other.key], effect);
    J('batch', 'open');
    assert.deepEqual(J('apply', 'next', '--all').json.handouts.map((h) => h.key), [other.key], effect);
    J('batch', 'close');
    yes();
    assert.equal(ap.hasYes(store.loadState(), near), true);
    never();
    assert.equal(ap.hasYes(store.loadState(), near), true, 'upkeep saves the same rule again with its site: they said nothing new');
    J('rules', 'cover', '--company', near.company, '--answer', 'other');
    never();
    assert.deepEqual(approved().sort(), [other.key, near.key].sort(), effect);
  }
});

test('upkeep turns each company in the settings into a rule, keeps every name, and the consent stays valid', () => {
  reset();
  setProfile(profile({ unattended: { hosts: ['*'], excludeCompanies: ['Acme', 'Meta'] } }));
  store.updateState((s) => { ap.recordConsent(s, readProfile(), NOW, 'skip'); });
  assert.equal(ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay()).ok, true);
  const r = J('start', 'status');
  assert.match(JSON.stringify(store.loadState().upkeepSaid || []), /moved the companies you said to skip \(Acme, Meta\)/);
  assert.equal(readProfile().unattended, undefined);
  const names = ov.loadOverlay().rules.filter((x) => x.effect === 'exclude_company').map((x) => x.value).sort();
  assert.deepEqual(names, ['Acme', 'Meta']);
  assert.deepEqual(ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay()), { ok: true }, 'automatic sending still runs');
  // a text rule is not resolved: the next upkeep lists it for the model, and a job at a company that may be it waits
  assert.match(JSON.stringify(r.json.upkeep.todo), /guards_unresolved/);
  assert.equal(ap.guardNearMatch(mkJob({ company: 'Acme Robotics Group' }), ov.loadOverlay()), true);
  // resolving a rule changes nothing the consent covered
  const add = J('rules', 'add', '--effect', 'exclude_company', '--value', 'Meta Platforms', '--aliases', 'Meta,Facebook', '--domain', 'meta.com', '--words', 'Skip Meta');
  assert.equal(add.code, 0, add.stdout);
  assert.equal(ov.loadOverlay().rules.filter((x) => x.effect === 'exclude_company').length, 2, '"Meta" resolved as "Meta Platforms" is the same rule, resolved');
  const meta = ov.loadOverlay().rules.find((x) => x.value && x.value.name === 'Meta');
  assert.deepEqual(meta.value.aliases.sort(), ['Facebook', 'Meta Platforms']);
});

test('a saved company exclusion still blocks an approved job when an update finds a batch open', () => {
  reset();
  setProfile(profile({ unattended: { excludeCompanies: ['Acme'] } }));
  const job = ready({ company: 'Acme' });
  store.updateState((s) => {
    s.batch = { mode: 'attended', touchedAt: new Date().toISOString() };
    s.jobs[job.key] = job;
    s.approvals[job.key] = { sheetHash: job.sheet.hash };
  });
  assert.equal(J('start', 'status').code, 0);
  const next = J('apply', 'next').json;
  assert.equal(next.handout, null);
  assert.deepEqual(next.queue, [{ key: job.key, reason: 'company_excluded' }]);
});

test('resolving a text rule into aliases and a site leaves the consent valid and the list of open items shorter', () => {
  reset();
  setProfile(profile());
  ov.addRule({ effect: 'exclude_company', value: 'Meta', words: 'never Meta' });
  store.updateState((s) => { ap.recordConsent(s, readProfile(), NOW, 'skip'); });
  assert.match(JSON.stringify(J('start', 'status').json.upkeep.todo), /guards_unresolved/);
  assert.equal(J('rules', 'add', '--effect', 'exclude_company', '--value', 'Meta', '--aliases', 'Meta Platforms,Facebook', '--domain', 'meta.com', '--words', 'never Meta').code, 0);
  assert.deepEqual(ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay()), { ok: true });
  assert.equal(J('start', 'status').json.upkeep, undefined);
});

test('removing a resolved fill-only rule keeps the consent: the person set the limit and the person changed it', () => {
  reset();
  setProfile(profile());
  ov.addRule({ effect: 'fill_only', value: { name: 'Meta', aliases: [], domains: [] }, words: 'fill Meta' });
  ov.addRule({ effect: 'fill_only', value: { name: 'Google', aliases: [], domains: [] }, words: 'fill Google' });
  store.updateState((s) => { ap.recordConsent(s, readProfile(), NOW, 'skip'); });
  assert.equal(ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay()).ok, true);
  ov.removeRule(ov.loadOverlay().rules.find((x) => x.value.name === 'Meta').id);
  assert.equal(ap.consentStatus(store.loadState()).ok, true, 'sending goes on under the new settings');
});

test('a near match returns its facts for the card and the report, and the answer covers the company, not one job', () => {
  reset();
  setProfile(profile({ applyMode: 'attended' }));
  const added = J('rules', 'add', '--effect', 'exclude_company', '--value', 'Meta', '--words', 'never Meta');
  assert.equal(added.code, 0, added.stdout);
  const near = ready({ company: 'Meta Platforms, Inc.', sheet: { hash: 'sh1', passed: true, eeoMissing: false, fields: [], unanswered: [] } });
  const facts = nearHold(near, ov.loadOverlay());
  assert.deepEqual(facts, { company: 'Meta Platforms, Inc.', guard: 'Meta', effect: 'exclude_company' });
  assert.ok(qs.approvalQuestions(near, 'employer', { near: facts }).application.some((l) => l.startsWith('warning: Meta Platforms, Inc. is close to the guarded Meta (exclude_company)')));
  // the page where the yes is recorded names the guard, and the job is never on the list page or in "Send all"
  assert.match(JSON.stringify(qs.approvalQuestions(near, 'employer', { near: facts }).questions), /close to the guarded Meta \(exclude_company\)/);
  store.updateState((st) => { st.jobs[near.key] = near; });
  const card = J('ask', 'approve').json;
  assert.equal(card.asked, false, 'no card for the near-match job');
  assert.deepEqual((card.others || []).map((o) => o.key), [near.key], 'it has its own J ask approval --key');
  // the answer for the company: "other" saves that exact name as not covered, and every posting there is free
  const other = J('rules', 'cover', '--company', 'Meta Platforms, Inc.', '--answer', 'other');
  assert.equal(other.code, 0, other.stdout);
  assert.deepEqual([other.json.company, other.json.answer], ['Meta Platforms, Inc.', 'other']);
  assert.equal(ap.guardNearMatch(near, ov.loadOverlay()), false);
  assert.equal(ap.guardNearMatch(ready({ company: 'Meta Platforms Labs' }), ov.loadOverlay()), true, 'a third name still waits');
  // "same" adds the name as an alias, and the guard then drops it
  const same = J('rules', 'cover', '--company', 'Meta Platforms Labs', '--answer', 'same');
  assert.equal(same.code, 0, same.stdout);
  assert.deepEqual([same.json.company, same.json.answer], ['Meta Platforms Labs', 'same']);
  assert.equal(ap.companyExcluded(ready({ company: 'Meta Platforms Labs' }), {}, ov.loadOverlay()), true);
  assert.equal(J('rules', 'cover', '--company', 'Unrelated Co', '--answer', 'same').code, 2);
});

test('a text rule resolved under its longer name stays one rule, the consent stays valid and the upkeep item closes', () => {
  reset();
  setProfile(profile());
  ov.addRule({ effect: 'exclude_company', value: 'Meta', words: 'never Meta' });
  store.updateState((s) => { ap.recordConsent(s, readProfile(), NOW, 'skip'); });
  assert.equal(J('rules', 'add', '--effect', 'exclude_company', '--value', 'Meta Platforms', '--aliases', 'Meta,Facebook', '--domain', 'meta.com', '--words', 'never Meta').code, 0);
  const rules = ov.loadOverlay().rules.filter((x) => x.effect === 'exclude_company');
  assert.equal(rules.length, 1);
  assert.equal(rules[0].value.name, 'Meta', 'the saved name is kept');
  assert.deepEqual(ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay()), { ok: true });
  assert.equal(J('start', 'status').json.upkeep, undefined, 'the item is closed');
  assert.equal(ap.companyExcluded(ready({ company: 'Meta Platforms, Inc.' }), {}, ov.loadOverlay()), true);
});
