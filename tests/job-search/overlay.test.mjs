import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, tmpHome } from './helpers/env.mjs';
tmpHome();
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const { runJobs } = await import('./helpers/env.mjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');

test('an effect outside the vocabulary is refused, including any that would grant consent', () => {
  for (const effect of ['unattended', 'unattended_consent', 'grant_consent', 'disable_batch_rules', 'host_add']) assert.throws(() => ov.addRule({ effect, value: true, words: 'sure' }), /vocabulary/);
});

test('a loosening lesson is refused; tightening ones are written from a template with evidence ids', () => {
  for (const effect of ['add_host', 'unattended_on', 'relax_gate', 'raise_score_floor_down']) assert.throws(() => ov.addLesson({ effect, subject: 'x', evidence: ['e1'] }), /not tighten-only/);
  for (const effect of ['host_attended', 'host_last']) assert.throws(() => ov.addLesson({ effect, subject: 'greenhouse', evidence: ['k1'] }), /not tighten-only/, 'the bot-check lessons are gone');
  const l = ov.addLesson({ effect: 'company_attended', subject: 'Globex', evidence: ['k1', 'k2'], now: NOW });
  assert.match(l.text, /Globex/);
  assert.match(l.text, /k1, k2/);
});

test('the only rule that drops a job is a company the person named, on an exact match: a near match waits for the person, one matcher everywhere', async () => {
  const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const overlay = { rules: [{ id: '1', effect: 'exclude_company', value: 'Acme' }] };
  const drops = (company) => ov.applyRulesToJob(mkJob({ company }), overlay).drops;
  assert.deepEqual(drops('Acme'), ['rule:exclude_company:1']);
  assert.deepEqual(drops('ACME Inc.'), ['rule:exclude_company:1'], 'case and a company suffix do not matter');
  assert.deepEqual(drops('Acme Corp'), ['rule:exclude_company:1']);
  assert.deepEqual(drops('The Acme Group'), [], 'a longer name with the rule as whole words is only near: it is held for the person, not dropped');
  assert.equal(ap.guardNearMatch(mkJob({ company: 'The Acme Group' }), overlay), true);
  assert.deepEqual(drops('Acmetron'), [], 'a name that only contains the value is another company');
  assert.deepEqual(drops('Pacme Labs'), []);
  assert.equal(ap.guardNearMatch(mkJob({ company: 'Acmetron' }), overlay), false);
  // The person excluded "Meta": Meta is never applied to, "Meta Platforms, Inc." waits for a yes in every mode, Metabase is another company.
  const meta = { rules: [{ id: '2', effect: 'exclude_company', value: 'Meta' }], lessons: [] };
  const rules = { places: ['Berlin'], unattended: { minScore: 50 } };
  for (const [company, exact, near] of [['Meta', true, false], ['Meta Platforms, Inc.', false, true], ['Metabase', false, false]]) {
    const job = mkJob({ company, fit: 95, placeFit: 'yes' });
    assert.equal(ov.applyRulesToJob(job, meta).drops.length > 0, exact, `screen: ${company}`);
    assert.equal(ap.companyExcluded(job, {}, meta), exact, `apply: ${company}`);
    assert.equal(ap.guardNearMatch(job, meta), near, `near: ${company}`);
    assert.equal(ap.unattendedRuleFailure(job, rules, meta), near ? 'guard_near_match' : null, `unattended: ${company}: the excluded company itself is refused before this check (jobFailure, maySubmit)`);
    assert.equal(ap.unattendedNeedsYes(job, meta), near, `waits for the yes: ${company}`);
  }
  // resolved once: the exact name, an alias and the domain are exact, a longer name is not
  const resolved = { rules: [{ id: '3', effect: 'exclude_company', value: { name: 'Meta Platforms', aliases: ['Meta', 'Facebook'], domains: ['meta.com'] } }] };
  for (const [job, exact] of [[mkJob({ company: 'Meta Platforms, Inc.' }), true], [mkJob({ company: 'Facebook' }), true], [mkJob({ company: 'Reality Labs', employerWebsite: 'https://www.meta.com/careers' }), true], [mkJob({ company: 'Metabase', employerWebsite: 'metabase.com' }), false]]) assert.equal(ap.companyExcluded(job, {}, resolved), exact, job.company);
  // the settings list is not read any more: the rule is the one home
  assert.equal(ap.companyExcluded(mkJob({ company: 'Meta' }), { unattended: { excludeCompanies: ['Meta'] } }, { rules: [] }), false);
});

test('rules list and removal through the CLI; a bad effect exits 2', () => {
  const home = tmpHome();
  const add = runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', '5', '--words', 'at most 5 a day']);
  assert.equal(add.json.value, 5);
  assert.equal(runJobs(home, ['rules']).json.length, 1);
  assert.equal(runJobs(home, ['rules', 'add', '--effect', 'unattended', '--value', 'true', '--words', 'go']).code, 2);
  assert.equal(runJobs(home, ['rules', 'remove', add.json.id]).json.removed, 1);
});
