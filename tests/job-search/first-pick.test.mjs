import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

// The first-run pick and the card after it: the first search stops at a list, only the jobs the person keeps are worked on, and one
// card then asks for the referrals and the missing form answers of those jobs.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const work = await import(`${S}work.mjs`);
const apply = await import(`${S}apply.mjs`);
const ss = await import(`${S}searchstate.mjs`);
const report = await import(`${S}report.mjs`);

const J = (...a) => runJobs(home, a, { offline: true });
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const empty = { rules: [], lessons: [] };
const PROFILE = { applyMode: 'attended', places: ['Berlin'], search: { role: 'software engineer', place: 'Berlin' }, facts: { first_name: 'Ada', last_name: 'Example', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', resumeText: 'Ada builds compilers.', updates: false };
const plain = [{ label: 'First name', required: true, type: 'input_text' }, { label: 'Email', required: true, type: 'input_text' }, { label: 'Resume', required: true, type: 'input_file' }];
const key = (n) => `https://boards.greenhouse.io/acme/jobs/${n}`;
// A job the first search found and the check kept: reviewed, with an exact employer posting, ready to be prepared in code.
const checked = (n, over = {}) => mkJob({ key: key(n), status: 'reviewed', mark: 'fit', fit: 90 - n, company: `Co${n}`, title: `Engineer ${n}`, questions: plain, layoffCheckedAt: '2026-12-01T00:00:00Z', checkedAt: '2026-12-01T00:00:00Z', ...over });
// A new person: the first `J start record` opens the pick (none with `--no-pick`).
function fresh(jobs = [], { profile = PROFILE, record = [] } = {}) {
  for (const f of ['rules.json', 'profile.json', 'answers.json']) fs.rmSync(path.join(dir(), f), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify(profile));
  const mode = profile.applyMode === 'fill_only' ? 'fill_only' : String(profile.applyMode).startsWith('auto') ? 'auto_no_new' : 'attended';
  assert.equal(J('start', 'record', '--mode', mode, '--frequency', 'daily', '--where', 'employer', ...record).code, 0);
  return profile;
}
const status = (n) => store.loadState().jobs[key(n)].status;
const worked = () => Object.values(store.loadState().jobs).filter((j) => !['new', 'reviewed', 'closed', 'skipped'].includes(j.status)).map((j) => j.key).sort();
const listed = (out) => out.split('\n').filter((l) => /^\d+\. /.test(l));
const profileNow = () => JSON.parse(fs.readFileSync(path.join(dir(), 'profile.json'), 'utf8'));

test('the first start record opens the pick; with --no-pick there is none and the first jobs are worked on with no keep', async () => {
  fresh();
  assert.equal(store.loadState().start.pick.status, 'pending');
  const profile = fresh([checked(1), checked(2)], { record: ['--no-pick'] });
  assert.equal(store.loadState().start.pick, undefined);
  await prep.prepareInCode({ fetch: null, profile });
  assert.deepEqual(worked(), [key(1), key(2)], 'prepared as in every later round');
  assert.deepEqual(listed(J('report').stdout), [], 'no pick list');
});

test('while the pick waits nothing is prepared, and the report is the pick alone: the jobs, how many more are saved, the question', async () => {
  const jobs = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => checked(n, n === 8 ? { mark: 'possible', fitLine: 'pay unclear' } : {}));
  const profile = fresh(jobs);
  assert.deepEqual(work.plannedJobs(store.loadState(), profile, empty), []);
  await prep.prepareInCode({ fetch: null, profile });
  assert.equal(J('work', '--commit').code, 0);
  assert.deepEqual(worked(), [], 'neither the watcher\'s prepare pass nor J work prepares a job');
  assert.throws(() => store.applyOps([{ op: 'transition', key: key(1), to: 'shortlisted' }]), /keep/);
  const { say: out, keys } = J('report').json;
  assert.deepEqual(listed(out).map((l) => l.split(',')[0]), ['1. Co1', '2. Co2', '3. Co3', '4. Co4', '5. Co5', '6. Co6'], 'best first, six');
  assert.match(out, /^1 more strong fit and 1 possible one are saved\./m, 'the rest are counted, not listed');
  assert.match(out, /Say "all" for all 8,/);
  assert.deepEqual(keys, jobs.map((j) => j.key), '"all" names as many jobs as the keys the model can pass: the six shown, then the saved ones');
  assert.doesNotMatch(out, /Contacts:|referral|Tenjin|Loop:|Job Search report/, 'nothing else rides on the pick');
});

test('the numbers stay fixed: a better job checked after the list was shown does not move them, and "1 and 3" keeps those two', () => {
  const profile = fresh([checked(1), checked(2), checked(3)]);
  const first = listed(J('report').json.say);
  store.updateState((s) => { s.jobs[key(0)] = checked(0, { fit: 99, checkedAt: new Date(Date.now() + 1000).toISOString() }); });
  assert.deepEqual(listed(J('report').json.say), first, 'the same list, in the same order');
  const r = J('keep', key(1), key(3));
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.kept.map((k) => k.key), [key(1), key(3)]);
  assert.deepEqual(r.json.pick, { status: 'done', how: 'picked' });
  assert.match(r.json.say, /^On it\. I'm getting these 2 ready:\nCo1: reading the form\nCo3: reading the form\n/);
  assert.deepEqual(work.plannedJobs(store.loadState(), profile, empty).map((j) => j.key).sort(), [key(0), key(1), key(3)].sort(), 'the kept jobs, and the job checked after the pick, as for anyone');
  assert.equal(J('keep', '9').code, 4, 'a number is not a key: it lands nothing');
});

test('a picked job is the person\'s own choice: their rules and the score floor do not hold it, a site sending automatically may not use or a later warning does', () => {
  const unattended = { roles: ['engineer'], places: ['Berlin'], remote: false, minScore: 70, hosts: ['greenhouse'] };
  const designer = { title: 'Product Designer', fit: 60 };
  fresh([checked(1, designer), checked(2, { ats: 'lever' }), checked(3, designer)], { profile: { ...PROFILE, applyMode: 'auto_no_new', unattended } });
  J('report');
  const r = J('keep', key(1), key(2));
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.json.say, /\nCo2 will wait for your yes\. Before the first one goes out, I'll show you one filled form\.$/, 'the reply names only the job a hard limit holds');
  const { jobs } = store.loadState();
  const gate = (j) => apply.unattendedRuleFailure(j, profileNow(), empty);
  assert.deepEqual([gate(jobs[key(1)]), apply.unattendedNeedsYes(jobs[key(1)])], [null, false], 'role words and the score floor do not hold the picked job, and it waits for no yes');
  assert.equal(gate(jobs[key(2)]), 'host_not_in_rules', 'the allowed sites still hold a picked job');
  assert.equal(gate(jobs[key(3)]), 'role_not_in_rules', 'the same job not picked is held by the rules');
  assert.equal(gate({ ...jobs[key(1)], layoffDue: true }), 'layoff_check_pending', 'a pick is not a yes to a layoff check still due');
  store.applyOps([{ op: 'layoff', key: key(1), warning: 'layoffs announced in November' }]);
  const warned = store.loadState().jobs[key(1)];
  assert.deepEqual([gate(warned), apply.unattendedNeedsYes(warned)], ['warning_blocks_unattended', true], 'a warning that lands after the pick holds the job until the person says yes');
  assert.equal(report.keptSay([jobs[key(2)]], [], profileNow()), "On it. I'm getting this one ready:\nCo2: reading the form\nI'll show you each one before I send it.", 'when every kept job waits for a yes, no send is promised');
  assert.match(report.keptSay([jobs[key(1)]], [], { ...profileNow(), autoAllow: ['terms'] }), /I'll send each one on my own and tick the legal checkboxes for you\. New answers wait for your yes\.$/, 'the promised send names what the permissions leave to the person');
});

test('a possible job the person kept gets its layoff search before it is prepared, and the send waits for it', () => {
  fresh([checked(1, { mark: 'possible', fitLine: 'pay unclear', layoffCheckedAt: null })], { profile: { ...PROFILE, applyMode: 'auto_no_new', unattended: { roles: ['engineer'], places: ['Berlin'], remote: false, minScore: 0, hosts: ['*'] } } });
  J('report');
  assert.equal(J('keep', key(1)).code, 0);
  store.applyOps([{ op: 'transition', key: key(1), to: 'shortlisted' }]);
  assert.equal(apply.unattendedRuleFailure(store.loadState().jobs[key(1)], profileNow(), empty), 'layoff_check_pending');
});

test('"all" is every key the pick gives: a job that closed since is skipped and named', () => {
  fresh([checked(1), checked(2), checked(3)]);
  const { keys } = J('report').json;
  store.updateState((s) => { s.jobs[key(2)].status = 'closed'; });
  const r = J('keep', ...keys);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.kept.map((k) => k.key), [key(1), key(3)]);
  assert.deepEqual(r.json.gone.map((g) => [g.key, g.why]), [[key(2), 'closed']]);
  assert.match(r.json.say, /Co2 has closed, so I skipped it\./);
  assert.equal(store.loadState().start.pick.how, 'picked');
});

test('when every job the person named has closed, nothing is kept: the pick stays open and the reply asks for the others', () => {
  fresh([checked(1), checked(2), checked(3)]);
  J('report');
  store.updateState((s) => { s.jobs[key(2)].status = 'closed'; });
  const r = J('keep', key(2));
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.say, 'Co2 has closed. Want any of the others?');
  assert.deepEqual(r.json.pick, { status: 'pending', how: null });
  assert.doesNotMatch(r.json.next, /done/, 'the task stays open with the pick');
  assert.equal(J('keep', key(1)).json.pick.status, 'done', 'the next answer ends it');
});

test('a job the person applied to themselves is not on the list, and one job found under two links shows once', () => {
  const twin = checked(4, { company: 'Co1', title: 'Engineer 1', key: 'https://jobs.lever.co/co1/engineer-1', fit: 85 });
  fresh([checked(1), checked(2), checked(3), twin]);
  const imp = path.join(home, 'applied.json');
  fs.writeFileSync(imp, JSON.stringify([{ company: 'Co2', title: 'Engineer 2', url: key(2), appliedAt: '2026-11-01' }]));
  assert.equal(J('import', 'applied', '--file', imp).code, 0);
  const lines = listed(J('report').json.say);
  assert.deepEqual(lines.map((l) => l.split(',')[0]), ['1. Co1', '2. Co3']);
});

test('nothing fits: the report says so and gives the check\'s reasons for the one change to suggest; the pick stays open', () => {
  fresh([checked(1, { status: 'skipped', mark: null, skipReason: 'senior role' }), checked(2, { status: 'skipped', mark: null, skipReason: 'senior role' }), checked(3, { status: 'skipped', mark: null, skipReason: 'outside your cities' })]);
  const out = J('report').json.say;
  assert.match(out, /^I found no good fits yet\./);
  assert.match(out, /senior role \(2\); outside your cities \(1\)/);
  assert.equal(store.loadState().start.pick.status, 'pending');
});

test('nothing passed the check yet while jobs still wait for it: the report says they wait, not that nothing fits', () => {
  fresh([checked(1, { status: 'skipped', mark: null, skipReason: 'senior role' }), checked(2, { status: 'new', mark: null, fit: null }), checked(3, { status: 'new', mark: null, fit: null })]);
  assert.equal(J('report').json.say, '2 jobs still wait for the check, so there is nothing to pick from yet.');
  assert.equal(store.loadState().start.pick.status, 'pending');
});

test('one push once the list is shown, which nothing rides on; a kept pick pushes nothing', () => {
  fresh([checked(1), checked(2), checked(3)]);
  assert.equal(work.notifyLine(store.loadState(), empty, Date.now()).line, null, 'not before the list is shown');
  J('report');
  const n = work.notifyLine(store.loadState(), empty, Date.now());
  assert.equal(n.line, '3 jobs found. Pick the ones you want.');
  assert.equal(work.workList({ commit: true }).notify, n.line);
  assert.equal(work.workList({ commit: true }).notify, null, 'it goes out once');
  J('keep', '--none');
  assert.equal(work.notifyLine(store.loadState(), empty, Date.now()).line, null);
});

test('the count of jobs to apply to yourself leaves out a job already sent and one the person applied to by hand', () => {
  const own = (n, over = {}) => checked(n, { employerPosting: null, unresolved: true, ...over });
  fresh([own(1), own(2, { status: 'submitted' }), own(3)], { record: ['--no-pick'] });
  const imp = path.join(home, 'applied-own.json');
  fs.writeFileSync(imp, JSON.stringify([{ company: 'Co3', title: 'Engineer 3', url: key(3), appliedAt: '2026-11-01' }]));
  assert.equal(J('import', 'applied', '--file', imp).code, 0);
  assert.match(J('report').stdout, /; 1 for you to apply to yourself \(best you can apply to yourself: Co1\)/);
});

test('a pick shown and not answered ends when the next period\'s search is handed out; its jobs stay out', () => {
  const profile = fresh([checked(1, { checkedAt: '2025-12-31T00:00:00.000Z' })]);
  J('report');
  store.updateState((s) => { s.start.pick.shownAt = '2026-01-01T00:00:00.000Z'; });
  assert.equal(store.pickLapsed(store.loadState(), profile, Date.now()), true);
  assert.equal(ss.fitWaiting(store.loadState(), profile, Date.now()), 0, 'its jobs no longer count as waiting, so the search is due');
  work.workList({ commit: true });
  assert.deepEqual([store.loadState().start.pick.status, store.loadState().start.pick.how], ['done', 'no_answer']);
  assert.deepEqual(work.plannedJobs(store.loadState(), profile, empty), []);
});

// Kept jobs whose forms were read: prepared, with these questions on their forms.
function keptAndRead(questions) {
  for (const [n, extra] of Object.entries(questions)) {
    store.updateState((s) => { s.jobs[key(n)].status = 'prepared'; });
    const file = path.join(home, `q${n}.json`);
    fs.writeFileSync(file, JSON.stringify([...plain.slice(0, 2), ...extra]));
    assert.equal(J('sheet', 'build', key(n), '--questions', file).code, 0);
    J('sheet', 'check', key(n));
  }
}

test('the card after the pick: referrals for the kept companies only, a question two jobs ask once, at most 4 pages a card', () => {
  fresh([checked(1), checked(2), checked(3), checked(4)]);
  J('report');
  J('keep', key(1), key(2), key(3));
  const start = { label: 'When can you start?', required: true, type: 'input_text' };
  keptAndRead({ 1: [], 2: [start, { label: 'School', required: true, type: 'input_text' }], 3: [start, { label: 'Notice period', required: true, type: 'input_text' }, { label: 'Current company', required: true, type: 'input_text' }] });
  const r = J('ask', 'after-pick');
  assert.equal(r.code, 0, r.stdout);
  const pages = r.json.cards.flatMap((c) => c.questions);
  assert.deepEqual(r.json.cards.map((c) => c.questions.length), [4, 1], 'a card holds 4: the rest come in a second card');
  assert.equal(pages[0].header, 'Referrals');
  assert.equal(pages[0].multiSelect, true);
  assert.deepEqual(pages[0].options.map((o) => o.label), ['Co1', 'Co2', 'Co3', 'None of them'], 'only the kept companies');
  const startPage = pages.find((q) => q.header === 'Start date');
  assert.match(startPage.question, /Co2 and Co3 ask\./, 'asked once, naming both jobs');
  assert.equal(pages.filter((q) => q.header === 'Start date').length, 1);
  assert.equal(J('ask', 'after-pick', '--unattended').json.asked, false, 'a woken turn asks nothing');
});

test('after the card: the answers are saved and used again, a job waits for its referral, and "send it without" sends it without', () => {
  const profile = fresh([checked(1), checked(2)]);
  J('report');
  J('keep', key(1), key(2));
  keptAndRead({ 1: [], 2: [{ label: 'When can you start?', required: true, type: 'input_text' }] });
  J('ask', 'after-pick');
  assert.equal(J('referral', 'list', 'set', '--words', 'Co2, Priya can refer me', '--json', '[{"company":"Co2","referrer":"Priya Shah"}]').code, 0);
  assert.equal(J('facts', 'answer', 'fact:start_date', 'Right away').code, 0);
  assert.equal(profileNow().facts.start_date, 'Right away', 'saved for later forms');
  const done = J('ask', 'after-pick', '--done').json;
  assert.equal(done.say, 'Thanks. Co1 is being filled in now. Co2 waits for your referral: tell me when Priya has referred you, or say "send it without".');
  assert.equal(J('ask', 'after-pick', '--done').json.say, null, 'said once');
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
  J('report');
  J('keep', key(1));
  const page = J('ask', 'after-pick').json.cards[0].questions[0];
  assert.match(page.question, /I'll note it next to that job\./);
  assert.doesNotMatch(page.question, /I'll wait for it/);
});
