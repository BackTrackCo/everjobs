import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL, mkJob, tmpHome } from './helpers/env.mjs';

tmpHome();
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const { runJobs } = await import('./helpers/env.mjs');
const DAY = 864e5;
const NOW = Date.parse('2026-11-23T12:00:00Z');

test('a rule keeps the words and the date', () => {
  const r = ov.addRule({ effect: 'exclude_company', value: 'Acme', words: 'never apply to Acme', date: '2026-11-23' });
  assert.equal(r.words, 'never apply to Acme');
  assert.equal(r.date, '2026-11-23');
  assert.throws(() => ov.addRule({ effect: 'exclude_company', value: 'x', words: ' ' }), /words/);
});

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

test('lessons expire after 14 days and renew for 30, then 60', () => {
  const t0 = NOW;
  const a = ov.addLesson({ effect: 'fewer_queries', subject: 'sweep', evidence: ['e'], now: t0 });
  assert.equal(a.days, 14);
  assert.equal(ov.addLesson({ effect: 'fewer_queries', subject: 'sweep', evidence: ['e'], now: t0 + DAY }).id, a.id, 'a live lesson is not duplicated');
  const t1 = t0 + 15 * DAY;
  assert.equal(ov.activeLessons(ov.loadOverlay(), t1).some((l) => l.id === a.id), false);
  const b = ov.addLesson({ effect: 'fewer_queries', subject: 'sweep', evidence: ['e'], now: t1 });
  assert.equal(b.days, 30);
  const c = ov.addLesson({ effect: 'fewer_queries', subject: 'sweep', evidence: ['e'], now: t1 + 31 * DAY });
  assert.equal(c.days, 60);
  const d = ov.addLesson({ effect: 'fewer_queries', subject: 'sweep', evidence: ['e'], now: t1 + 31 * DAY + 61 * DAY });
  assert.equal(d.days, 60, 'stays at the last step');
});

test('triggers: a broken form makes a lesson; captcha stops make none (dry queries are shown in report, not auto-dropped)', () => {
  const state = { stops: [
    { key: 'a', kind: 'captcha', host: 'lever', at: new Date(NOW - DAY).toISOString() },
    { key: 'b', kind: 'captcha', host: 'lever', at: new Date(NOW - 2 * DAY).toISOString() },
    { key: 'c', kind: 'captcha', host: 'ashby', at: new Date(NOW - 20 * DAY).toISOString() },
    { key: 'd', kind: 'form_broke', host: 'greenhouse', company: 'Globex', at: new Date(NOW).toISOString() },
  ] };
  const made = ov.deriveLessons(state, NOW).map((l) => `${l.effect}:${l.subject}`).sort();
  assert.deepEqual(made, ['company_attended:Globex']);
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

test('J rules add resolves a company rule, returns its facts, and a rule for a name without a company is refused', () => {
  const home = tmpHome();
  const r = runJobs(home, ['rules', 'add', '--effect', 'exclude_company', '--value', 'Meta Platforms', '--aliases', 'Meta,Facebook', '--domain', 'meta.com', '--words', 'never Meta']);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.value, { name: 'Meta Platforms', aliases: ['Meta', 'Facebook'], domains: ['meta.com'] });
  assert.equal(r.json.say, undefined, 'code writes no sentence: the facts are the rule');
  const fill = runJobs(home, ['rules', 'add', '--effect', 'fill_only', '--value', 'Meta', '--words', 'only fill Meta']);
  assert.deepEqual([fill.json.effect, fill.json.value.name], ['fill_only', 'Meta']);
  assert.equal(runJobs(home, ['rules', 'add', '--effect', 'exclude_company', '--words', 'x']).code, 2);
  const again = runJobs(home, ['profile', 'set', JSON.stringify({ unattended: { minScore: 0, hosts: ['*'], excludeCompanies: ['Acme'] } })]);
  assert.equal(again.code, 2);
  assert.match(again.json.error, /J rules add --effect exclude_company/);
});

test('words in a posting, pay and job type never drop a job: those old rules are gone and point to the note', () => {
  const overlay = { rules: [{ id: '2', effect: 'exclude_term', value: 'clearance' }, { id: '3', effect: 'require_term', value: 'python' }, { id: '4', effect: 'min_pay', value: 150000 }, { id: '5', effect: 'employment_type', value: 'fulltime' }] };
  const job = mkJob({ company: 'Globex', title: 'Fintech designer', desc: 'needs clearance, java', salary: '100000-120000 USD', type: 'Contract' });
  assert.deepEqual(ov.applyRulesToJob(job, overlay).drops, [], 'a rule left in a rules file from an older version drops nothing');
  assert.deepEqual(ov.liveRules(overlay), [], 'and it is never a live rule');
  assert.match(ov.oldRulesNotice(overlay), /J prefs set --file <file>.*J rules remove <id>/);
  for (const effect of ['exclude_term', 'require_term', 'min_pay', 'employment_type', 'note']) assert.throws(() => ov.addRule({ effect, value: 'x', words: 'the person said so' }), /J prefs set/, effect);
  const graph = JSON.parse(fs.readFileSync(path.join(SKILL, 'graph.json'), 'utf8'));
  for (const effect of ['exclude_term', 'require_term', 'min_pay', 'employment_type', 'note']) assert.ok(!graph.ruleEffects.includes(effect), `${effect} left the vocabulary`);
});

test('rules list and removal through the CLI; a bad effect exits 2', () => {
  const home = tmpHome();
  const add = runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', '5', '--words', 'at most 5 a day']);
  assert.deepEqual(add.json.value, { perRound: 5, per: 'day' });
  assert.equal(runJobs(home, ['rules']).json.length, 1);
  assert.equal(runJobs(home, ['rules', 'add', '--effect', 'unattended', '--value', 'true', '--words', 'go']).code, 2);
  assert.equal(runJobs(home, ['rules', 'remove', add.json.id]).json.removed, 1);
});

test('rules consolidate per decision with history instead of appending stale duplicates', () => {
  const home = tmpHome();
  runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', '5', '--words', 'at most 5 a day']);
  runJobs(home, ['rules', 'add', '--effect', 'period_max', '--value', '10', '--words', 'up to 10 a day']);
  const caps = runJobs(home, ['rules']).json.filter((r) => r.effect === 'period_max');
  assert.equal(caps.length, 1);
  assert.deepEqual(caps[0].value, { perRound: 10, per: 'day' });
  assert.equal(caps[0].history[0].words, 'at most 5 a day');
  assert.deepEqual(caps[0].history[0].value, { perRound: 5, per: 'day' });

  runJobs(home, ['rules', 'add', '--effect', 'exclude_company', '--value', 'Acme', '--words', 'skip Acme']);
  runJobs(home, ['rules', 'add', '--effect', 'exclude_company', '--value', 'acme', '--words', 'never apply to Acme']);
  runJobs(home, ['rules', 'add', '--effect', 'exclude_company', '--value', 'Globex', '--words', 'skip Globex']);
  const ex = runJobs(home, ['rules']).json.filter((r) => r.effect === 'exclude_company');
  assert.equal(ex.length, 2);
  const acme = ex.find((r) => r.value.name.toLowerCase() === 'acme');
  assert.equal(acme.words, 'never apply to Acme');
  assert.equal(acme.history[0].words, 'skip Acme');
});

test('an old rule is told in J rules, not in the report or review (upkeep lists it), and J rules remove still works', async () => {
  const home = tmpHome();
  const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
  fs.mkdirSync(path.dirname(ov.rulesFile()), { recursive: true });
  fs.writeFileSync(ov.rulesFile(), JSON.stringify({ rules: [{ id: 'r1', effect: 'exclude_term', value: 'clearance', words: 'no clearance jobs', date: '2026-11-20' }, { id: 'r2', effect: 'exclude_company', value: 'Acme', words: 'never Acme', date: '2026-11-20' }], lessons: [] }));
  const r = runJobs(home, ['rules']);
  assert.deepEqual(r.json.rules.map((x) => x.id), ['r2'], 'only the live rule is listed as a rule');
  assert.equal(r.json.oldRules[0].id, 'r1');
  assert.match(r.json.notice, /no clearance jobs/);
  const job = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/1' });
  store.updateState((st) => { st.jobs[job.key] = job; });
  assert.equal(JSON.parse(fs.readFileSync(runJobs(home, ['review', 'show', job.key]).json.file, 'utf8')).oldRules, undefined);
  assert.ok(runJobs(home, ['start', 'status']).json.upkeep.todo.some((t) => t.id === 'old_rules'));
  const overlay = ov.loadOverlay();
  for (const short of [true, false]) {
    const text = report.renderReport(store.loadState(), overlay, { now: Date.parse('2026-12-01T00:00:00Z'), profile: {}, short });
    assert.doesNotMatch(text, /Old rules/, `short=${short}`);
    assert.doesNotMatch(text, /exclude_term|\(no clearance jobs\) id r1/);
  }
  assert.equal(runJobs(home, ['rules', 'remove', 'r1']).json.removed, 1);
  assert.ok(Array.isArray(runJobs(home, ['rules']).json), 'no old rule left: the list is a plain list again');
  assert.doesNotMatch(report.renderReport(store.loadState(), ov.loadOverlay(), { now: Date.parse('2026-12-01T00:00:00Z'), profile: {}, short: true }), /Old rules/);
});
