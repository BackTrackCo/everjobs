import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const { emailConsentCurrent } = await import('../../skills/everjobs-start/scripts/lib/email.mjs');
const { keepConsentThrough } = await import('../../skills/everjobs-start/scripts/lib/consentmove.mjs');

const dir = path.join(home, '.tenjin-skills', 'job-search');
const profileFile = path.join(dir, 'profile.json');
const base = { eeoText: 'Decline every voluntary demographic question (test placeholder).', places: ['Berlin'], unattended: { minScore: 70, hosts: ['greenhouse'], excludeCompanies: ['Acme'] } };
const writeProfile = (p) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(profileFile, JSON.stringify(p)); };
const readProfile = () => JSON.parse(fs.readFileSync(profileFile, 'utf8'));
const setup = (profile = base) => {
  fs.rmSync(dir, { recursive: true, force: true });
  writeProfile(profile);
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
};
const status = () => ap.consentStatus(store.loadState(), readProfile(), ov.loadOverlay());
const consent = () => store.updateState((s) => { ap.recordConsent(s, readProfile(), ov.loadOverlay(), Date.now(), 'skip'); });
// The move of one value: a company from the settings to a rule. The hash changes, the person's limits do not.
const moveExcluded = () => {
  const p = readProfile();
  const { excludeCompanies, ...u } = p.unattended;
  writeProfile({ ...p, unattended: u });
  for (const c of excludeCompanies) ov.addRule({ effect: 'exclude_company', value: c, words: `never ${c}` });
};

test('a move that changes the hash alone leaves the unattended consent invalid', () => {
  setup();
  consent();
  assert.equal(status().ok, true);
  moveExcluded();
  assert.deepEqual(status(), { ok: false, reason: 'rules_changed' });
});

test('keepConsentThrough keeps a current consent, the dry run and the email consent valid when only a value moves', () => {
  setup();
  consent();
  store.updateState((s) => {
    s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date().toISOString(), rulesHash: ov.rulesHash(readProfile(), ov.loadOverlay()) };
    s.consent.email = { rulesHash: ov.rulesHash(readProfile(), ov.loadOverlay()), at: new Date().toISOString() };
  });
  const out = keepConsentThrough(() => { moveExcluded(); return 'moved'; });
  assert.equal(out, 'moved');
  assert.deepEqual(status(), { ok: true });
  assert.equal(ap.dryRunDone(store.loadState(), readProfile(), ov.loadOverlay()), true);
  assert.equal(emailConsentCurrent(store.loadState(), readProfile(), ov.loadOverlay()), true);
});

test('a consent that was not current before the move stays as it was', () => {
  setup();
  consent();
  const p = readProfile();
  writeProfile({ ...p, unattended: { ...p.unattended, minScore: 50 } });
  assert.equal(status().reason, 'rules_changed');
  keepConsentThrough(() => moveExcluded());
  assert.equal(status().reason, 'rules_changed', 'a changed limit is still a change, upkeep does not hide it');
});

test('no consent stays no consent', () => {
  setup();
  keepConsentThrough(() => moveExcluded());
  assert.equal(status().reason, 'no_consent');
});

test('a move that loosens a limit the consent was given under is not bound again', () => {
  setup();
  ov.addRule({ effect: 'period_max', value: 5, words: 'five a round' });
  consent();
  keepConsentThrough(() => { for (const r of ov.loadOverlay().rules) ov.removeRule(r.id); });
  assert.equal(status().reason, 'rules_changed');
});

test('upkeep keeps the consent valid when it moves an excluded company: the limits are the same', async () => {
  setup(base);
  consent();
  assert.equal(status().ok, true);
  const { upkeep } = await import('../../skills/everjobs-start/scripts/lib/upkeep.mjs');
  const r = upkeep({ save: false });
  assert.match((store.loadState().upkeepSaid || []).join(' '), /moved the company you said to skip \(Acme\)/);
  assert.equal(readProfile().unattended.excludeCompanies, undefined);
  assert.equal(status().ok, true);
});

test('a widening inside the wrapper is not bound again: an excluded company dropped, the score floor lowered', () => {
  setup();
  consent();
  keepConsentThrough(() => {
    moveExcluded();
    for (const r of ov.loadOverlay().rules) ov.removeRule(r.id);
    const p = readProfile();
    writeProfile({ ...p, unattended: { ...p.unattended, minScore: 10 } });
  });
  assert.equal(status().reason, 'rules_changed');
  setup();
  consent();
  keepConsentThrough(() => { const p = readProfile(); writeProfile({ ...p, unattended: { ...p.unattended, hosts: ['greenhouse', 'lever'] } }); });
  assert.equal(status().reason, 'rules_changed', 'a host added');
  setup();
  consent();
  keepConsentThrough(() => { moveExcluded(); const p = readProfile(); writeProfile({ ...p, unattended: { ...p.unattended, minScore: 10 } }); });
  assert.equal(status().reason, 'rules_changed', 'a move that also lowers the floor');
});

test('removing an old rule, which does nothing now, keeps the consent: no limit differs', () => {
  setup();
  fs.writeFileSync(ov.rulesFile(), JSON.stringify({ rules: [{ id: 'r1', effect: 'exclude_term', value: 'crypto', words: 'no crypto', date: '2026-11-20' }], lessons: [] }));
  consent();
  assert.equal(status().ok, true);
  keepConsentThrough(() => ov.removeRule('r1'));
  assert.equal(status().ok, true);
  // a live rule that is removed is a limit that differs
  ov.addRule({ effect: 'place', value: 'Berlin', words: 'Berlin only' });
  consent();
  keepConsentThrough(() => ov.removeRule(ov.loadOverlay().rules[0].id));
  assert.equal(status().reason, 'rules_changed');
});

test('J rules remove keeps the consent for an old rule and stops it for a live rule', () => {
  setup();
  fs.writeFileSync(ov.rulesFile(), JSON.stringify({ rules: [{ id: 'r1', effect: 'exclude_term', value: 'crypto', words: 'no crypto', date: '2026-11-20' }], lessons: [] }));
  consent();
  assert.equal(runJobs(home, ['rules', 'remove', 'r1']).code, 0);
  assert.equal(status().ok, true);
  ov.addRule({ effect: 'place', value: 'Berlin', words: 'Berlin only' });
  consent();
  assert.equal(runJobs(home, ['rules', 'remove', ov.loadOverlay().rules[0].id]).code, 0);
  assert.equal(status().reason, 'rules_changed');
});

const idOf = (effect) => ov.loadOverlay().rules.find((r) => r.effect === effect).id;

test('J rules remove keeps the consent when no limit changes: a second rule for the same company', () => {
  setup();
  const rule = (id) => ({ id, effect: 'exclude_company', value: 'Acme', words: 'not Acme', date: '2026-11-20' });
  fs.writeFileSync(ov.rulesFile(), JSON.stringify({ rules: [rule('r1'), rule('r2')], lessons: [] }));
  consent();
  assert.equal(runJobs(home, ['rules', 'remove', 'r1']).code, 0);
  assert.equal(status().ok, true);
  assert.equal(ov.loadOverlay().rules.length, 1, 'the company stays excluded by the other rule');
});

test('J rules remove of a live place, remote or fill_only rule stops the consent', () => {
  for (const [effect, value] of [['place', 'Berlin'], ['remote', true], ['fill_only', true]]) {
    setup(base);
    ov.addRule({ effect, value, words: 'a live rule' });
    consent();
    assert.equal(runJobs(home, ['rules', 'remove', idOf(effect)]).code, 0);
    assert.equal(status().reason, 'rules_changed', effect);
  }
});

test('a consent a looser limit already failed is never bound again: upkeep move or a wrapped removal in the same or a later J call', async () => {
  for (const [effect, value] of [['fill_only', true], ['period_max', 5]]) {
    setup(base);
    ov.addRule({ effect, value, words: 'a live limit' });
    consent();
    assert.equal(runJobs(home, ['rules', 'remove', idOf(effect)]).code, 0);
    assert.equal(status().reason, 'rules_changed', `${effect}: removal plus the upkeep move`);
    // already stale when the update arrives, then the first upkeep run moves the excluded company
    setup(base);
    ov.addRule({ effect, value, words: 'a live limit' });
    consent();
    ov.removeRule(idOf(effect));
    assert.equal(status().reason, 'rules_changed');
    const { upkeep } = await import('../../skills/everjobs-start/scripts/lib/upkeep.mjs');
    upkeep({ save: false });
    assert.equal(status().reason, 'rules_changed', `${effect}: stale before the upkeep move`);
  }
  setup({ ...base, unattended: { minScore: 70, hosts: ['greenhouse'] } });
  fs.writeFileSync(ov.rulesFile(), JSON.stringify({ rules: [{ id: 'f1', effect: 'fill_only', value: true, words: 'fill only', date: '2026-11-20' }, { id: 'o1', effect: 'exclude_term', value: 'crypto', words: 'no crypto', date: '2026-11-20' }], lessons: [] }));
  consent();
  assert.equal(runJobs(home, ['rules', 'remove', 'f1']).code, 0);
  assert.equal(runJobs(home, ['rules', 'remove', 'o1']).code, 0);
  assert.equal(status().reason, 'rules_changed', 'an old rule removed after the fill-only removal');
});
