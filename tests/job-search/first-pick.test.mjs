import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome, searched } from './helpers/env.mjs';

// The first round, the jobs the person names (`J keep`) and the card after the first jobs: there is no pick, the first round works as
// every later one, and one card asks for the referrals and the missing form answers.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const work = await import(`${S}work.mjs`);
const apply = await import(`${S}apply.mjs`);
const report = await import(`${S}report.mjs`);

const J = (...a) => runJobs(home, a, { offline: true });
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const empty = { rules: [], lessons: [] };
const PROFILE = { applyMode: 'attended', places: ['Berlin'], search: { role: 'software engineer', place: 'Berlin' }, facts: { first_name: 'Ada', last_name: 'Example', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', resumeText: 'Ada builds compilers.', updates: false };
const plain = [{ label: 'First name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }, { label: 'Resume', required: true, type: 'input_file' }];
const key = (n) => `https://boards.greenhouse.io/acme/jobs/${n}`;
// A job the first search found and the check kept: reviewed, with an exact employer posting, ready to be prepared in code.
const checked = (n, over = {}) => mkJob({ key: key(n), status: 'reviewed', mark: 'fit', fit: 90 - n, company: `Co${n}`, title: `Engineer ${n}`, questions: plain, layoffCheckedAt: '2026-12-01T00:00:00Z', checkedAt: '2026-12-01T00:00:00Z', ...over });
// A new person after `J start record`, with the first search done unless `search: false`.
function fresh(jobs = [], { profile = PROFILE, record = [], search = true } = {}) {
  for (const f of ['rules.json', 'profile.json', 'answers.json']) fs.rmSync(path.join(dir(), f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify(profile));
  const mode = profile.applyMode === 'fill_only' ? 'fill_only' : String(profile.applyMode).startsWith('auto') ? 'auto_no_new' : 'attended';
  assert.equal(J('start', 'record', '--mode', mode, '--frequency', 'daily', '--where', 'employer', ...record).code, 0);
  if (search) store.updateState((s) => searched(s));
  return profile;
}
const status = (n) => store.loadState().jobs[key(n)].status;
const worked = () => Object.values(store.loadState().jobs).filter((j) => !['new', 'reviewed', 'closed', 'skipped'].includes(j.status)).map((j) => j.key).sort();
const profileNow = () => JSON.parse(fs.readFileSync(path.join(dir(), 'profile.json'), 'utf8'));

test('the first round works as every later one: no pick opens, and the best jobs are prepared up to the number', async () => {
  const jobs = [1, 2, 3, 4, 5, 6, 7].map((n) => checked(n));
  const profile = fresh(jobs, { record: ['--no-pick'] }); // a flag of an older version is read and ignored
  assert.equal(store.loadState().start.pick, undefined);
  await prep.prepareInCode({ fetch: null, profile });
  assert.deepEqual(worked(), [1, 2, 3, 4, 5].map(key), 'five, the same number as every later round');
  assert.doesNotMatch(J('report').stdout, /Pick the ones|^1\. /m, 'no pick list');
});

test('until the period\'s search has run nothing new is prepared; a job the person named goes on', async () => {
  const profile = fresh([checked(1), checked(2)], { search: false });
  await prep.prepareInCode({ fetch: null, profile });
  assert.deepEqual(worked(), [], 'the search comes first');
  assert.equal(J('keep', key(2)).code, 0);
  await prep.prepareInCode({ fetch: null, profile });
  assert.deepEqual(worked(), [key(2)]);
});

test('a named job is the person\'s own choice: their rules and the score floor do not hold it, a site sending automatically may not use or a later warning does', () => {
  const unattended = { minScore: 70, excludeLevels: ['designer'], hosts: ['greenhouse'] };
  const designer = { title: 'Product Designer', fit: 60, placeFit: 'yes', placeFitFor: ['Berlin'] };
  fresh([checked(1, designer), checked(2, { ats: 'lever' }), checked(3, designer)], { profile: { ...PROFILE, applyMode: 'auto_no_new', unattended } });
  const r = J('keep', key(1), key(2));
  assert.equal(r.code, 0, r.stdout);
  const { jobs } = store.loadState();
  const gate = (j) => apply.unattendedRuleFailure(j, profileNow(), empty);
  assert.deepEqual([gate(jobs[key(1)]), apply.unattendedNeedsYes(jobs[key(1)])], [null, false], 'level words and the score floor do not hold the named job, and it waits for no yes');
  assert.equal(gate(jobs[key(2)]), 'host_not_in_rules', 'the allowed sites still hold a named job');
  assert.equal(gate(jobs[key(3)]), 'level_excluded', 'the same job not named is held: its verdict did not clear the level words');
  store.applyOps([{ op: 'warn', key: key(1), warning: 'layoffs announced in November', hold: true }]);
  const warned = store.loadState().jobs[key(1)];
  assert.deepEqual([gate(warned), apply.unattendedNeedsYes(warned)], ['warning_blocks_unattended', true], 'a warning that lands later holds the job until the person says yes');
  assert.equal(report.keptSay([jobs[key(2)]], [], profileNow()), "On it. I'm getting this one ready:\nCo2: reading the form\nI'll show you each one before I send it.", 'when every named job waits for a yes, no send is promised');
  assert.match(report.keptSay([jobs[key(1)]], [], { ...profileNow(), autoAllow: ['terms'] }), /I'll send each one on my own and tick the legal checkboxes for you\. .*pay answer.* Other new answers I write wait/, 'the promised send names what the permissions leave to the person');
});

test('a named job that closed since is skipped and named; when every one closed, the reply asks for the others', () => {
  fresh([checked(1), checked(2), checked(3)]);
  store.updateState((s) => { s.jobs[key(2)].status = 'closed'; });
  const r = J('keep', key(1), key(2), key(3));
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.kept.map((k) => k.key), [key(1), key(3)]);
  assert.deepEqual(r.json.gone.map((g) => [g.key, g.why]), [[key(2), 'closed']]);
  const none = J('keep', key(2));
  assert.equal(none.code, 0, none.stdout);
  assert.match(none.json.next, /record their next answer/);
  assert.equal(J('keep', '9').code, 4, 'a number is not a key: it lands nothing');
});

test('nothing fits: the report gives the check\'s reasons for the one change to suggest', () => {
  fresh([checked(1, { status: 'skipped', mark: null, skipReason: 'senior role' }), checked(2, { status: 'skipped', mark: null, skipReason: 'senior role' }), checked(3, { status: 'skipped', mark: null, skipReason: 'outside your cities' })]);
  const out = J('report').stdout;
  assert.match(out, /^nothing fits \(for you, not the person\)/m);
  assert.match(out, /senior role \(2\); outside your cities \(1\)/);
});

test('while jobs still wait for the check, the report does not say that nothing fits', () => {
  fresh([checked(1, { status: 'skipped', mark: null, skipReason: 'senior role' }), checked(2, { status: 'new', mark: null, fit: null })]);
  assert.doesNotMatch(J('report').stdout, /nothing fits/);
});

test('the count of jobs to apply to yourself leaves out a job already sent and one the person applied to by hand', () => {
  const own = (n, over = {}) => checked(n, { employerPosting: null, lookup: { kind: 'no_apply', at: '2026-11-20T00:00:00Z', done: 'none' }, ...over });
  fresh([own(1), own(2, { status: 'submitted' }), own(3)]);
  const imp = path.join(home, 'applied-own.json');
  fs.writeFileSync(imp, JSON.stringify([{ company: 'Co3', title: 'Engineer 3', url: key(3), appliedAt: '2026-11-01' }]));
  assert.equal(J('import', 'applied', '--file', imp).code, 0);
  assert.match(J('report').stdout, /; 1 for you to apply to yourself \(best you can apply to yourself: Co1\)/);
});

// Jobs whose forms were read: prepared, with these questions on their forms.
function keptAndRead(questions) {
  for (const [n, extra] of Object.entries(questions)) {
    store.updateState((s) => { s.jobs[key(n)].status = 'prepared'; });
    const file = path.join(home, `q${n}.json`);
    fs.writeFileSync(file, JSON.stringify([...plain.slice(0, 2), ...extra]));
    assert.equal(J('sheet', 'build', key(n), '--questions', file).code, 0);
    J('sheet', 'check', key(n));
  }
}

test('the card after the first jobs: referrals for their companies, a question two jobs ask once, at most 4 pages a card', () => {
  fresh([checked(1), checked(2), checked(3)]);
  const start = { label: 'When can you start?', required: true, type: 'input_text' };
  keptAndRead({ 1: [], 2: [start, { label: 'School', required: true, type: 'input_text' }], 3: [start, { label: 'Notice period', required: true, type: 'input_text' }, { label: 'Current company', required: true, type: 'input_text' }] });
  const r = J('ask', 'ready-card');
  assert.equal(r.code, 0, r.stdout);
  const pages = r.json.cards.flatMap((c) => c.questions);
  assert.deepEqual(r.json.cards.map((c) => c.questions.length), [4, 1], 'a card holds 4: the rest come in a second card');
  assert.equal(pages[0].header, 'Referrals');
  assert.equal(pages[0].multiSelect, true);
  assert.deepEqual(pages[0].options.map((o) => o.label), ['Co1', 'Co2', 'Co3', 'None of them'], 'the companies of the planned jobs');
  const startPage = pages.find((q) => q.header === 'Start date');
  assert.match(startPage.question, /Co2 and Co3 ask\./, 'asked once, naming both jobs');
  assert.equal(pages.filter((q) => q.header === 'Start date').length, 1);
  assert.equal(J('ask', 'after-pick', '--unattended').json.asked, false, 'a woken turn asks nothing, also under the older name of the card');
});

test('after the card: the answers are saved and used again, a job waits for its referral, and "send it without" sends it without', () => {
  const profile = fresh([checked(1), checked(2)]);
  keptAndRead({ 1: [], 2: [{ label: 'When can you start?', required: true, type: 'input_text' }] });
  J('ask', 'ready-card');
  assert.equal(J('referral', 'list', 'set', '--words', 'Co2, Priya can refer me', '--json', '[{"company":"Co2","referrer":"Priya Shah"}]').code, 0);
  assert.equal(J('facts', 'answer', 'fact:start_date', 'Right away').code, 0);
  assert.equal(profileNow().facts.start_date, 'Right away', 'saved for later forms');
  assert.match(J('ask', 'ready-card', '--done').json.say, /Co2.*Priya/, 'the line names the job that waits for its referral, and the referrer');
  assert.equal(J('ask', 'ready-card', '--done').json.say, null, 'said once');
  const job2 = store.loadState().jobs[key(2)];
  assert.equal(apply.referralHeld(job2, profileNow(), empty, { submitNow: true }), true, 'the job waits for the referral');
  assert.equal(J('referral', 'without', 'Co2').code, 0);
  assert.equal(apply.referralHeld(job2, profileNow(), empty, { submitNow: true }), false, 'sent without it');
  // a later job asks only what is new: the start date is answered from the saved fact
  store.updateState((s) => { s.jobs[key(3)] = checked(3); });
  keptAndRead({ 3: [{ label: 'When can you start?', required: true, type: 'input_text' }] });
  assert.equal(J('ask', 'facts').json.count, 0);
  assert.ok(profile);
});

test('fill only: the Referrals page notes a referral, nothing waits for it', () => {
  fresh([checked(1)], { profile: { ...PROFILE, applyMode: 'fill_only' } });
  const page = J('ask', 'ready-card').json.cards[0].questions[0];
  assert.doesNotMatch(page.question, /I'll wait for it/);
});
