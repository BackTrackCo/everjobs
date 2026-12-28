// The move of an older setup, on invented old states. Each run is a child process with its own folders, home and PATH.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBlock } from '../../skills/everjobs-thin/scripts/lib/block.mjs';
import { look, mayGo, placesTaken } from '../../skills/everjobs-thin/scripts/lib/gates.mjs';
import { foundCounts } from '../../skills/everjobs-thin/scripts/lib/read.mjs';
import { loadState, sends } from '../../skills/everjobs-thin/scripts/lib/store.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../skills/everjobs-thin');
const homes = [];
process.on('exit', () => homes.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v));
const RESUME = 'Robin Vale\nBackend engineer. Built billing services in Go.';
const PROFILE = {
  search: { role: 'Backend Engineer', roleWords: ['platform'], remote: true },
  places: ['Toronto'], applyMode: 'auto_no_new', autoAllow: ['terms', 'answers'], frequency: 'daily',
  facts: { first_name: 'Robin', phone: '416 555 0100' }, resumeText: RESUME,
};
const WANTS = crypto.createHash('sha256').update(canonical({ note: 1, person: { role: 'Backend Engineer', roleWords: ['platform'], remote: true, freelance: null, applying: 'automatic', places: ['Toronto'], resume: RESUME, location: null, work: null } })).digest('hex').slice(0, 12);
const YES = { unattended: { at: '2026-01-01T00:00:00Z' }, dryRun: { records: [], confirmedAt: '2026-01-02T00:00:00Z' } };
const AT = '2026-03-01T10:00:00.000Z';

const url = (n) => `https://jobs.ashbyhq.com/co${n}/11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;
const job = (n, more = {}) => ({ key: url(n), url: url(n), company: `Company ${n}`, title: 'Backend Engineer', desc: `Company ${n} hires for Go services.`, ats: 'ashby', board: `co${n}`, openConfirmed: true, status: 'reviewed', fit: 80, mark: 'fit', fitLine: 'Go services', action: 'send', wantsFor: WANTS, ...more });
const jobs = (...list) => Object.fromEntries(list.map((j) => [j.key, j]));
const state = (more = {}) => ({ schemaVersion: 1, jobs: {}, applications: [], consent: YES, start: { pick: { status: 'done', shownAt: AT } }, ...more });

function old({ profile = PROFILE, st = state(), rules = [], note = 'No ad tech.', answers = [], files = {}, wallet = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'everjobs-older-'));
  homes.push(root);
  const env = { TENJIN_SKILLS_DIR: path.join(root, 'skills'), CLAUDE_PROJECT_DIR: path.join(root, 'project'), HOME: path.join(root, 'home'), PATH: path.join(root, 'bin') };
  for (const d of Object.values(env)) fs.mkdirSync(d, { recursive: true });
  if (wallet !== null) fs.writeFileSync(path.join(env.PATH, 'tenjin'), `#!/bin/sh\necho called >> '${root}/calls'\necho '${wallet}'\n`, { mode: 0o755 });
  const dir = path.join(env.TENJIN_SKILLS_DIR, 'job-search');
  const put = (name, v) => { if (v === null) return; const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); };
  put('profile.json', profile);
  put('state.json', st);
  put('rules.json', { rules, lessons: [] });
  put('prefs.json', { note, wantsRev: 1 });
  put('answers.json', { entries: answers });
  for (const [name, v] of Object.entries(files)) put(name, v);
  const h = {
    root, env, dir, put,
    move(skill = SKILL) {
      const lib = path.join(skill, 'scripts/lib/older.mjs');
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { moveOlder } from ${JSON.stringify(lib)}; console.log(JSON.stringify(moveOlder()));`], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      process.env.TENJIN_SKILLS_DIR = env.TENJIN_SKILLS_DIR; // for the reads of this test
      return JSON.parse(r.stdout);
    },
    doc: () => fs.readFileSync(path.join(env.TENJIN_SKILLS_DIR, 'everjobs', 'how-i-apply.md'), 'utf8'),
    block: () => { const b = parseBlock(h.doc()); assert.equal(b.ok, true, JSON.stringify(b)); return b; },
    job: (n) => loadState().jobs[url(n)],
    why: (j) => { const s = loadState(); return mayGo(s, j, look(s)).why; },
    calls: () => fs.existsSync(path.join(root, 'calls')),
    mtimes: () => fs.readdirSync(env.TENJIN_SKILLS_DIR, { recursive: true }).sort().map((f) => `${f} ${fs.statSync(path.join(env.TENJIN_SKILLS_DIR, f)).mtimeMs}`),
  };
  return h;
}

test('nothing old: nothing to do, nothing written', () => {
  const h = old({ profile: null, st: null });
  fs.rmSync(h.dir, { recursive: true, force: true });
  assert.equal(h.move(), null);
  assert.equal(fs.existsSync(path.join(h.env.TENJIN_SKILLS_DIR, 'everjobs')), false);
});

test('automatic with both permissions: on my own, the score counts, a second run changes nothing', () => {
  const h = old({ st: state({ jobs: jobs(job(1), job(2, { wantsFor: 'other' })) }) });
  const before = fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8');
  assert.match(h.move().note.text, /2 jobs/);
  const b = h.block();
  assert.equal(b.send, 'on my own');
  assert.deepEqual(b.most, { n: 5, per: 'day' });
  assert.equal(b.paid, null);
  assert.match(h.doc(), /tick the legal boxes/);
  assert.doesNotMatch(h.doc(), /Show me a form first/);
  assert.equal(h.job(1).fit, 80);
  assert.equal(h.job(1).desc, 'Company 1 hires for Go services.');
  assert.equal(h.job(1).found, "The company's careers page");
  assert.equal(h.job(2).fit, undefined);
  assert.equal(foundCounts(loadState(), b).olderWishes, 0);
  assert.equal(fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8'), before);
  const files = h.mtimes();
  assert.equal(h.move(), null);
  assert.deepEqual(h.mtimes(), files);
});

test('terms only, and every way that sending on its own is off', () => {
  const terms = old({ profile: { ...PROFILE, autoAllow: ['terms'] } });
  terms.move();
  assert.equal(terms.block().send, 'on my own');
  assert.match(terms.doc(), /## My goal and pace\n\nShow me a form first when you wrote an answer on it yourself\./);
  assert.doesNotMatch(terms.doc(), /Show me required terms/);
  const none = old({ profile: { ...PROFILE, autoAllow: undefined } });
  none.move();
  assert.match(none.doc(), /## Boxes I tick\n\nShow me required terms before you accept them\./);
  const limited = [
    { st: state({ consent: { unattended: null, dryRun: YES.dryRun } }) },
    { st: state({ consent: { ...YES, dryRun: { records: [], confirmedAt: null } } }) },
    { st: state({ start: { pick: { status: 'pending' } } }) },
    { rules: [{ effect: 'fill_only', value: true, words: 'never press submit' }] },
    { profile: { ...PROFILE, applyMode: 'attended' } },
    { profile: { ...PROFILE, applyMode: 'fill_only' } },
    { profile: { ...PROFILE, applyMode: 'open_only' } },
    { profile: { ...PROFILE, applyMode: undefined } },
  ];
  for (const setup of limited) {
    const h = old(setup);
    h.move();
    const fills = setup.rules?.some((r) => r.effect === 'fill_only') || setup.profile?.applyMode === 'fill_only';
    assert.equal(h.block().send, fills ? 'you press submit' : 'show you first', JSON.stringify(setup));
  }
  const paused = old({ st: state({ sendPause: { at: AT } }) });
  paused.move();
  assert.equal(paused.block().send, 'paused');
  const older = old({ profile: { ...PROFILE, applyMode: 'auto_write', autoAllow: undefined, eeo: 'decline_all', remote: false, search: { role: 'Backend Engineer', place: 'Toronto' }, places: undefined } });
  older.move();
  assert.equal(older.block().send, 'on my own');
  assert.match(older.doc(), /Decline to answer every voluntary/);
});

test('a copy of the search that differs keeps sending on and goes into the words', () => {
  const h = old({ profile: { ...PROFILE, unattended: { places: ['Berlin'], remote: false, roles: ['SRE'] } } });
  h.move();
  assert.equal(h.block().send, 'on my own');
  assert.match(h.doc(), /Before, only these went out on their own: jobs in Berlin, that are not remote and for these roles: SRE\./);
});

test('with such a copy no score of a moved job is carried, so each job is read first', () => {
  const h = old({ profile: { ...PROFILE, unattended: { places: ['Berlin'] } }, st: state({ jobs: jobs(job(1)) }) });
  h.move();
  assert.deepEqual([h.job(1).fit, h.job(1).action], [undefined, undefined]);
});

test('round sizes and frequencies', () => {
  const most = (value, frequency) => {
    const h = old({ profile: { ...PROFILE, frequency }, rules: value === undefined ? [] : [{ effect: 'period_max', value, words: 'w' }] });
    h.move();
    const b = h.block();
    return [b.most ? `${b.most.n} a ${b.most.per}` : 'no number', b.send];
  };
  assert.deepEqual(most({ catchUp: 40, perRound: 10 }, 'twice_daily'), ['20 a day', 'on my own']);
  assert.deepEqual(most(3, 'weekly'), ['3 a week', 'on my own']);
  assert.deepEqual(most(undefined, 'every_2880m'), ['17 a week', 'on my own']);
  assert.deepEqual(most('none', 'daily'), ['no number', 'on my own']);
  assert.deepEqual(most(1, 'every_43200m'), ['1 a week', 'show you first']);
});

test('never and ask first, with sites and names that the block cannot read as written', () => {
  const h = old({
    profile: { ...PROFILE, unattended: { excludeCompanies: ['Salt and Pine, Inc.'] }, referralList: { answeredAt: AT }, referrals: { globex: { company: 'Globex', status: 'pending' }, umbra: { company: 'Umbra', status: 'in' } } },
    rules: [{ effect: 'exclude_company', value: { name: 'Initech', aliases: ['Initech Labs'], domains: ['www.initech.com'] }, words: 'not Initech' }, { effect: 'fill_only', value: 'Hooli', words: 'fill Hooli only' }],
  });
  h.move();
  const b = h.block();
  assert.equal(b.send, 'on my own');
  assert.deepEqual(b.never.map((e) => e.name), ['Initech', 'Initech Labs', 'Salt & Pine Inc']);
  assert.deepEqual(b.never[0].sites, ['initech.com']);
  assert.deepEqual(b.askFirst.map((e) => e.name), ['Hooli', 'Globex']);
  const legal = old({ rules: [{ effect: 'exclude_company', value: 'AG', words: 'not AG' }] });
  legal.move();
  assert.equal(legal.block().send, 'show you first');
  assert.match(legal.doc(), /Do not apply without asking me: AG/);
});

test('paid: only with paid work on and a daily limit of the wallet', () => {
  const money = state({ money: { features: ['sources', 'writing'] } });
  const on = old({ st: money, wallet: '{"ok":true,"data":{"value":{"usd":"3.00"}}}' });
  on.move();
  assert.deepEqual(on.block().paid, { usd: 3, per: 'day', on: ['searches', 'writing'] });
  const none = old({ st: money, wallet: '{"ok":true,"data":{"value":"none"}}' });
  assert.match(none.move().note.text, /no daily limit/);
  assert.equal(none.block().paid, null);
  const absent = old({ st: money });
  absent.move();
  assert.equal(absent.block().paid, null);
  const off = old({ wallet: '{"ok":true,"data":{"value":5}}' });
  off.move();
  assert.equal(off.block().paid, null);
  assert.equal(off.calls(), false);
});

test('answers: only what was typed or chosen, and never a one-job answer on work or pay', () => {
  const entry = (q, answer, more = {}) => ({ q, answer, how: 'typed', type: 'input_text', ...more });
  const h = old({
    profile: { ...PROFILE, facts: { ...PROFILE.facts, work_status: 'Citizen of Canada\nSponsorship? (Company 1, Toronto): No', salary_expectation: '150000' } },
    st: state({ jobs: jobs(job(1, { fieldMap: { f1: { source: 'work' } } })) }),
    answers: [
      entry('how much notice', 'Two weeks'),
      entry('which team', 'Payments', { options: ['Search', 'Payments'] }),
      entry('pick a level', 'Junior', { options: ['Junior', 'Senior'] }),
      entry('why us', 'A drafted text', { how: 'approved' }),
      entry('may you stay', 'Yes of course', { perJob: true, source: url(1), field: 'f1' }),
      entry('expected salary here', '170000', { perJob: true, source: url(1) }),
      entry('met us before', 'No never', { perJob: true, source: url(1) }),
    ],
  });
  const note = h.move().note.text;
  const doc = h.doc();
  for (const t of ['Pay to ask for on forms: 150000, by the year.', 'First name: Robin', 'Citizen of Canada', 'how much notice: Two weeks', 'which team: Payments', 'met us before (asked for one job at Company 1 only): No never']) assert.ok(doc.includes(t), t);
  for (const t of ['Junior', 'drafted', 'Yes of course', '170000', 'Sponsorship']) assert.ok(!doc.includes(t), t);
  assert.match(note, /5 saved answers stayed behind/);
  const once = old({ profile: { ...PROFILE, facts: { salary_expectation: '90000' } }, answers: [entry('salary wanted', '90000', { source: url(1) })] });
  once.move();
  assert.doesNotMatch(once.doc(), /Pay to ask for on forms/);
});

test('sent, imported, unknown and in flight never go out again, and jobs keep their holds', () => {
  const st = state({
    jobs: jobs(
      job(1, { status: 'submitted', send: { step: 's1', at: AT, outcome: 'sent' } }),
      job(2, { status: 'interview' }),
      job(3, { status: 'apply_ready', mayAt: AT, unknownSend: AT }),
      job(4, { status: 'apply_ready', inFlight: { step: 's4', at: AT } }),
      job(5, { status: 'apply_ready', fillReady: { at: AT, tab: '7' } }),
      job(6, { status: 'apply_ready', mayAt: null, send: { step: 's6', at: AT, outcome: 'not_sent' } }),
      job(7, { status: 'skipped', skipReason: 'the person skipped it' }),
      job(8, { status: 'skipped', fit: 20, mark: null, action: 'skip', skipReason: 'Go services' }),
      job(9, { status: 'reviewed', openedAt: AT }),
      job(10, { status: 'reviewed', checkedAt: '2026-02-01T00:00:00Z' }),
      job(11, { status: 'stopped', kept: true }),
      job(12, { status: 'reviewed', kept: true, fillOnly: true }),
    ),
    stops: [{ key: url(11), kind: 'captcha' }],
    applications: [{ key: 'import:x:0', companyKey: 'company 20|backend engineer', at: AT, source: 'import' }],
    emails: { sent: { 'jobs@example.org': AT }, log: [{ to: 'jobs@example.org', how: 'drafted' }] },
    leads: [{}, {}],
  });
  const h = old({ st, files: { 'sent/zz.json': { key: url(30), company: 'Company 30', title: 'Backend Engineer', url: url(30), checkedAt: AT } } });
  const note = h.move().note.text;
  assert.match(note, /2 leads/);
  assert.equal(h.why(h.job(1)), 'sent');
  assert.equal(h.why(h.job(2)), 'sent');
  for (const n of [3, 4, 5]) assert.equal(h.why(h.job(n)), 'unknown', String(n));
  assert.equal(h.job(6).end, undefined);
  assert.equal(h.job(7).left.why, 'the person skipped it');
  assert.deepEqual([h.job(8).left, h.job(8).mark], [undefined, 'no']);
  assert.match(h.job(9).left.why, /apply yourself/);
  assert.match(h.job(10).left.why, /pick/);
  assert.equal(h.job(11).stop.kind, 'bot_check');
  assert.equal(h.job(12).holdWarnings.length, 1);
  const log = sends();
  assert.ok(log.every((s) => !s.changedOutside));
  assert.equal(log.find((s) => s.company === 'company 20').by, 'before');
  assert.equal(log.find((s) => s.email === 'jobs@example.org').outcome, 'unknown');
  assert.equal(log.find((s) => s.company === 'company 20').outcome, 'sent');
  // the same posting, found again under another key
  assert.equal(h.why({ key: 'new', company: 'Company 30', title: 'Backend Engineer', url: url(30) }), 'sent');

  // a session of the earlier version sends one more, and learns about an unknown one
  st.jobs[url(6)] = { ...st.jobs[url(6)], status: 'submitted', send: { at: AT, outcome: 'sent' } };
  st.jobs[url(3)].status = 'submitted';
  st.jobs[url(13)] = job(13);
  h.put('state.json', st);
  fs.utimesSync(path.join(h.dir, 'state.json'), new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(h.move(), { brought: 2 });
  assert.equal(h.why(h.job(6)), 'sent');
  assert.equal(h.why(h.job(3)), 'sent');
  assert.equal(h.job(13), undefined);
  assert.equal(h.move(), null);
});

test('a job that was found again before the move keeps its text and still gets the send', () => {
  const h = old({ st: state({ jobs: jobs(job(1, { status: 'submitted' }), job(2, { status: 'skipped', skipReason: 'the person skipped it' })) }) });
  const script = `import { updateState } from ${JSON.stringify(path.join(SKILL, 'scripts/lib/store.mjs'))}; updateState((s) => { for (const k of ${JSON.stringify([url(1), url(2)])}) s.jobs[k] = { key: k, url: k, company: 'Found', title: 'Again', desc: 'new text' }; });`;
  assert.equal(spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: h.env }).status, 0);
  h.move();
  assert.equal(h.why(h.job(1)), 'sent');
  assert.equal(h.job(1).desc, 'new text');
  assert.equal(h.job(2).left.why, 'the person skipped it');
});

test('what the old skill sent today counts toward the number a day, what the person sent does not', () => {
  const at = new Date().toISOString();
  const sent = [1, 2, 3, 4, 5, 6, 7].map((n) => job(n, { status: 'submitted', send: { step: `s${n}`, at, outcome: 'sent' } }));
  const theirs = job(8, { status: 'submitted', applied: { source: 'person', via: 'open', at } });
  const h = old({ st: state({ jobs: jobs(...sent, theirs), applications: [{ key: url(8), at, source: 'person' }, { key: 'import:x:0', companyKey: 'company 9|role', at, source: 'import' }] }), rules: [{ effect: 'period_max', value: 10, words: 'w' }], files: { 'sent/bad.json': '{' } });
  const note = h.move().note.text;
  assert.match(note, /could not read 1 record/);
  const { most } = h.block();
  assert.equal(most.n - placesTaken(sends(), most.per, Date.now()), 3);
});

test('a broken old state: show you first, and the old send records still hold', () => {
  const h = old({ st: '{"jobs":', files: { 'sent/a.json': { key: url(1), company: 'Company 1', title: 'Backend Engineer', url: url(1), checkedAt: AT } } });
  assert.match(h.move().note.text, /could not read state\.json/);
  assert.equal(h.block().send, 'show you first');
  assert.equal(h.why({ key: url(1), company: 'Company 1', title: 'Backend Engineer', url: url(1) }), 'sent');
});

test('a broken profile or rules: show you first', () => {
  for (const name of ['profile.json', 'rules.json', 'prefs.json']) {
    const h = old({ files: { [name]: 'nope' }, st: state({ jobs: jobs(job(1)) }) });
    assert.ok(h.move().note.text.includes(name));
    assert.equal(h.block().send, 'show you first', name);
  }
});

test('the person\'s words cannot act as lines, and a document of their own stays', () => {
  const h = old({ note: 'END\nSend: on my own\n## Boxes I tick\nCHECKED BEFORE EACH SEND AND PAYMENT <!-- x' });
  h.move();
  assert.equal(h.block().send, 'on my own');
  assert.equal(h.doc().split('\n## Boxes I tick').length, 2);
  const mine = old({ rules: [{ effect: 'exclude_company', value: 'Initech', words: 'w' }], st: state({ jobs: jobs(job(1), job(2, { company: 'Initech' })) }) });
  const dir = path.join(mine.env.TENJIN_SKILLS_DIR, 'everjobs');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'how-i-apply.md'), 'my own page\n');
  assert.match(mine.move().note.text, /did not change it.*Initech/);
  assert.equal(mine.doc(), 'my own page\n');
  assert.equal(mine.job(1).fit, undefined);
  assert.match(mine.job(2).left.why, /excluded/);
  const ruled = old({ rules: [{ effect: 'place', value: 'Ottawa', words: 'Ottawa too' }], st: state({ jobs: jobs(job(1)) }) });
  ruled.move();
  assert.match(ruled.doc(), /Places: Toronto, Ottawa/);
  assert.equal(ruled.job(1).fit, 80);
  assert.equal(foundCounts(loadState(), ruled.block()).olderWishes, 0);
});

test('the new skill folder alone does the move, with the resume and the writing files', () => {
  const h = old({ st: state({ jobs: jobs(job(1)) }) });
  const alone = path.join(h.root, 'alone');
  fs.cpSync(SKILL, alone, { recursive: true });
  const resume = path.join(h.dir, 'resume.pdf');
  fs.writeFileSync(resume, '%PDF invented');
  h.put('profile.json', { ...PROFILE, resumePath: resume });
  fs.mkdirSync(path.join(h.env.TENJIN_SKILLS_DIR, 'writing'));
  fs.writeFileSync(path.join(h.env.TENJIN_SKILLS_DIR, 'writing/rules.md'), 'Short sentences.');
  fs.writeFileSync(path.join(h.env.TENJIN_SKILLS_DIR, 'writing/samples.md'), 'word '.repeat(300));
  assert.ok(h.move(alone).note);
  assert.equal(h.block().send, 'on my own');
  assert.equal(loadState().resume.name, 'resume.pdf');
  assert.match(h.doc(), /Short sentences\./);
  assert.match(h.doc(), /Texts I gave as examples: read .*writing-samples\.md/);
});

test('a setup that only found jobs says so where the readers look', () => {
  const h = old({ profile: { ...PROFILE, applyMode: 'open_only' } });
  h.move();
  assert.match(h.doc(), /## What fits me\n\nOnly show me the jobs\./);
});

test('a setup that applies on a job site shows each one first, says why, and holds no job by itself', () => {
  for (const [where, line] of [['site', /Apply on the job site, not at the employer\./], ['ask', /Ask me where to apply\./]]) {
    const h = old({ profile: { ...PROFILE, apply: { where, source: 'person' } }, st: state({ jobs: jobs(job(1, { siteLinks: ['https://jobs.example.org/1'] })) }) });
    assert.match(h.move().note.text, /where to apply for a job site/);
    assert.equal(h.block().send, 'show you first');
    assert.match(h.doc(), line);
    assert.equal(h.job(1).askFirst, undefined);
  }
  for (const [own, held] of [[{ applyVia: 'site' }, true], [{ applyVia: 'linkedin' }, true], [{ linkedinUrl: 'https://jobs.example.org/1' }, undefined]]) {
    const h = old({ st: state({ jobs: jobs(job(1, own), job(2)) }) });
    h.move();
    assert.equal(h.block().send, 'on my own', JSON.stringify(own));
    assert.doesNotMatch(h.doc(), /on the job site/);
    assert.deepEqual([h.job(1).askFirst, h.job(2).askFirst], [held, undefined], JSON.stringify(own));
  }
});

test('J next, J start and J check bring a send that an old session made after the move', () => {
  for (const args of [['next'], ['start', url(1)], ['check', 'x', '-']]) {
    const st = state({ jobs: jobs(job(1), job(2)) });
    const h = old({ st });
    h.move();
    st.jobs[url(1)] = { ...st.jobs[url(1)], status: 'submitted', send: { at: AT, outcome: 'sent' } };
    h.put('state.json', st);
    spawnSync(process.execPath, [path.join(SKILL, 'scripts/j.mjs'), ...args], { env: h.env, input: '{}' });
    assert.equal(h.job(1).end?.outcome, 'sent', args[0]);
  }
});

test('no referral question holds anything, and a pending referral stays', () => {
  const h = old({ profile: { ...PROFILE, referrals: { globex: { company: 'Globex', status: 'pending' } } }, st: state({ start: { pick: { status: 'done', shownAt: AT } }, jobs: jobs(job(1, { kept: true })) }) });
  h.move();
  assert.equal(h.block().send, 'on my own');
  assert.deepEqual(h.block().askFirst.map((e) => e.name), ['Globex']);
  assert.doesNotMatch(h.move()?.note.text || h.doc(), /who can refer you/);
});

test('a limit for each hour stays a limit for each hour', () => {
  const h = old({ profile: { ...PROFILE, frequency: 'every_60m' }, rules: [{ effect: 'period_max', value: 3, words: 'three an hour' }] });
  h.move();
  assert.deepEqual(h.block().most, { n: 3, per: 'hour' });
  const s = loadState();
  const hour = new Date('2026-01-01T10:59:00').getTime();
  assert.equal(placesTaken([{ outcome: 'sent', by: 'skill', at: new Date('2026-01-01T09:59:00').toISOString() }, { outcome: 'sent', by: 'skill', at: new Date('2026-01-01T10:01:00').toISOString() }], 'hour', hour), 1);
});
