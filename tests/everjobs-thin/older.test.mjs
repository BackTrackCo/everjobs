// What code brings of an older setup, and the widest that it lets the new document allow. Invented old states. Each run is a child process with its own folders, home and PATH.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

const PAGE = ['CHECKED BEFORE EACH SEND AND PAYMENT', 'Send: on my own', 'Most: no number', 'Paid: free only', 'Never:', 'Ask first:', 'END', ''].join('\n');
const url = (n) => `https://jobs.ashbyhq.com/co${n}/11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;
const job = (n, more = {}) => ({ key: url(n), url: url(n), company: `Company ${n}`, title: 'Backend Engineer', desc: `Company ${n} hires for Go services.`, ats: 'ashby', board: `co${n}`, openConfirmed: true, status: 'reviewed', fit: 80, mark: 'fit', fitLine: 'Go services', action: 'send', wantsFor: WANTS, ...more });
const jobs = (...list) => Object.fromEntries(list.map((j) => [j.key, j]));
const state = (more = {}) => ({ schemaVersion: 1, jobs: {}, applications: [], consent: YES, start: { pick: { status: 'done', shownAt: AT } }, ...more });

function old({ profile = PROFILE, st = state(), rules = [], lessons = [], note = 'No ad tech.', answers = [], files = {}, wallet = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'everjobs-older-'));
  homes.push(root);
  const env = { TENJIN_SKILLS_DIR: path.join(root, 'skills'), CLAUDE_PROJECT_DIR: path.join(root, 'project'), HOME: path.join(root, 'home'), PATH: path.join(root, 'bin') };
  for (const d of Object.values(env)) fs.mkdirSync(d, { recursive: true });
  if (wallet !== null) fs.writeFileSync(path.join(env.PATH, 'tenjin'), `#!/bin/sh\necho called >> '${root}/calls'\necho '${wallet}'\n`, { mode: 0o755 });
  const dir = path.join(env.TENJIN_SKILLS_DIR, 'job-search');
  const put = (name, v) => { if (v === null) return; const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); };
  put('profile.json', profile);
  put('state.json', st);
  put('rules.json', { rules, lessons });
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
    widest: () => loadState().older,
    job: (n) => loadState().jobs[url(n)],
    // the gates as they stand once the document is checked: only the sends and the holds of the move decide
    why: (j) => {
      const file = path.join(env.TENJIN_SKILLS_DIR, 'everjobs', 'how-i-apply.md');
      if (!fs.existsSync(file)) fs.writeFileSync(file, PAGE);
      const s = loadState();
      delete s.older;
      return mayGo(s, j, look(s)).why;
    },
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

test('the move writes no document, keeps the widest, brings no verdict, and a second run changes nothing', () => {
  const h = old({ st: state({ jobs: jobs(job(1, { office: 'Toronto', kept: true, askFirst: true, readHolds: ['unnamed company'] }), job(2)) }) });
  const before = fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8');
  assert.deepEqual(h.move(), { moved: true });
  assert.equal(fs.existsSync(path.join(h.env.TENJIN_SKILLS_DIR, 'everjobs', 'how-i-apply.md')), false);
  assert.deepEqual(h.widest(), { send: 'show you first', alone: h.widest().alone, most: { n: 5, per: 'day' }, paid: { on: [], limit: null }, never: [], askFirst: [], why: h.widest().why });
  const j = h.job(1);
  assert.deepEqual([j.fit, j.mark, j.action, j.line, j.office, j.wants], [undefined, undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual([j.kept, j.askFirst, j.readHolds], [true, true, ['unnamed company']]);
  assert.equal(j.desc, 'Company 1 hires for Go services.');
  assert.equal(j.found, "The company's careers page");
  assert.equal(loadState().person, undefined);
  assert.equal(fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8'), before);
  const files = h.mtimes();
  assert.equal(h.move(), null);
  assert.deepEqual(h.mtimes(), files);
});

test('never on my own, and stricter where the old setup was', () => {
  const widest = (setup) => { const h = old(setup); h.move(); return h.widest(); };
  assert.equal(widest({ profile: { ...PROFILE, applyMode: 'auto_write' } }).send, 'show you first');
  const off = [
    [{ st: state({ consent: { unattended: null, dryRun: YES.dryRun } }) }, 'show you first'],
    [{ st: state({ consent: { ...YES, dryRun: { records: [], confirmedAt: null } } }) }, 'show you first'],
    [{ st: state({ start: { pick: { status: 'pending' } } }) }, 'show you first'],
    [{ profile: { ...PROFILE, apply: { where: 'site' } } }, 'show you first'],
    [{ profile: { ...PROFILE, apply: { where: 'ask' } } }, 'show you first'],
    [{ profile: { ...PROFILE, applyMode: 'attended' } }, 'show you first'],
    [{ profile: { ...PROFILE, applyMode: 'open_only' } }, 'show you first'],
    [{ profile: { ...PROFILE, applyMode: undefined } }, 'show you first'],
    [{ rules: [{ effect: 'fill_only', value: true, words: 'never press submit' }] }, 'you press submit'],
    [{ profile: { ...PROFILE, applyMode: 'fill_only' } }, 'you press submit'],
    [{ st: state({ sendPause: { at: AT } }) }, 'paused'],
  ];
  for (const [setup, send] of off) assert.equal(widest(setup).send, send, JSON.stringify(setup));
  assert.deepEqual(widest({ rules: [{ effect: 'fill_only', value: 'all', words: 'w' }] }).askFirst, []);
});

test('a file that cannot be read: never on my own', () => {
  for (const name of ['state.json', 'profile.json', 'rules.json', 'prefs.json', 'answers.json']) {
    const h = old({ files: { [name]: 'nope' } });
    h.move();
    assert.equal(h.widest().send, 'show you first', name);
  }
});

test('round sizes and frequencies', () => {
  const most = (value, frequency) => {
    const h = old({ profile: { ...PROFILE, frequency }, rules: value === undefined ? [] : [{ effect: 'period_max', value, words: 'w' }] });
    h.move();
    const { most: m, send } = h.widest();
    return [m ? `${m.n} a ${m.per}` : 'no number', send];
  };
  assert.deepEqual(most({ catchUp: 40, perRound: 10 }, 'twice_daily'), ['20 a day', 'show you first']);
  assert.deepEqual(most(3, 'weekly'), ['3 a week', 'show you first']);
  assert.deepEqual(most(undefined, 'every_2880m'), ['17 a week', 'show you first']);
  assert.deepEqual(most('none', 'daily'), ['no number', 'show you first']);
  assert.deepEqual(most(3, 'every_60m'), ['3 a hour', 'show you first']);
  assert.deepEqual(most(1, 'every_43200m'), ['1 a week', 'show you first']);
});

test('the names to never apply to, with their sites, and the names to ask first about', () => {
  const h = old({
    profile: { ...PROFILE, unattended: { excludeCompanies: ['Salt and Pine, Inc.', 'AG'] }, referrals: { globex: { company: 'Globex', status: 'pending' }, umbra: { company: 'Umbra', status: 'in' } } },
    rules: [{ effect: 'exclude_company', value: { name: 'Initech', aliases: ['Initech Labs'], domains: ['www.initech.com'] }, words: 'not Initech' }, { effect: 'fill_only', value: 'Hooli', words: 'fill Hooli only' }],
    lessons: [{ effect: 'company_attended', subject: 'Vandelay', text: 'the form broke', expires: '2999-01-01T00:00:00Z' }, { effect: 'company_attended', subject: 'Ended', text: 'over', expires: '2000-01-01T00:00:00Z' }],
  });
  h.move();
  const { never, askFirst, send } = h.widest();
  assert.equal(send, 'show you first');
  assert.deepEqual(never, [{ name: 'Initech', sites: ['initech.com'] }, { name: 'Initech Labs', sites: [] }, { name: 'Salt and Pine, Inc.', sites: [] }, { name: 'AG', sites: [] }]);
  assert.deepEqual(askFirst, ['Hooli', 'Globex', 'Vandelay'].map((name) => ({ name, sites: [] })));
});

test('paid: only with paid work on and a daily limit of the wallet', () => {
  const money = state({ money: { features: ['sources', 'writing'] } });
  const gone = 'paid writing was on, and it no longer exists: I write the texts myself';
  const paid = (setup) => { const h = old(setup); h.move(); return [h.widest().paid, h.widest().why, h.calls()]; };
  assert.deepEqual(paid({ st: money, wallet: '{"ok":true,"data":{"value":{"usd":"3.00"}}}' }), [{ on: ['searches'], limit: 3 }, [gone], true]);
  const none = [{ on: [], limit: null }, [gone, 'paid work was on for searches, but I found no daily limit']];
  assert.deepEqual(paid({ st: money, wallet: '{"ok":true,"data":{"value":"none"}}' }).slice(0, 2), none);
  assert.deepEqual(paid({ st: money }).slice(0, 2), none);
  assert.deepEqual(paid({ wallet: '{"ok":true,"data":{"value":5}}' }), [{ on: [], limit: null }, [], false]);
  for (const m of [{ features: ['sources'], sourcesOff: true }, { features: [], answer: 'add10' }]) assert.deepEqual(paid({ st: state({ money: m }), wallet: '{"ok":true,"data":{"value":5}}' })[0], { on: [], limit: null });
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
  h.move();
  assert.equal(h.why(h.job(1)), 'sent');
  assert.equal(h.why(h.job(2)), 'sent');
  for (const n of [3, 4, 5]) assert.equal(h.why(h.job(n)), 'unknown', String(n));
  assert.equal(h.job(6).end, undefined);
  assert.equal(h.job(7).left.why, 'the person skipped it');
  assert.equal(h.job(8).left, undefined);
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
  h.move();
  const { most } = h.widest();
  assert.equal(most.n - placesTaken(sends(), most.per, Date.now()), 3);
});

test('a broken old state: the old send records still hold', () => {
  const h = old({ st: '{"jobs":', files: { 'sent/a.json': { key: url(1), company: 'Company 1', title: 'Backend Engineer', url: url(1), checkedAt: AT } } });
  h.move();
  assert.equal(h.why({ key: url(1), company: 'Company 1', title: 'Backend Engineer', url: url(1) }), 'sent');
});

test('the new skill folder alone does the move, with the resume', () => {
  const h = old({ st: state({ jobs: jobs(job(1)) }) });
  const alone = path.join(h.root, 'alone');
  fs.cpSync(SKILL, alone, { recursive: true });
  const resume = path.join(h.dir, 'resume.pdf');
  fs.writeFileSync(resume, '%PDF invented');
  h.put('profile.json', { ...PROFILE, resumePath: resume });
  assert.deepEqual(h.move(alone), { moved: true });
  assert.equal(loadState().resume.name, 'resume.pdf');
  assert.equal(h.widest().noResume, undefined);
  const lost = old({ profile: { ...PROFILE, resumePath: path.join(h.root, 'gone.pdf') } });
  lost.move();
  assert.equal(lost.widest().noResume, true);
});

test('a job that they chose to apply for on a job site is shown first', () => {
  for (const [own, held] of [[{ applyVia: 'site' }, true], [{ applyVia: 'linkedin' }, true], [{ linkedinUrl: 'https://jobs.example.org/1' }, undefined]]) {
    const h = old({ st: state({ jobs: jobs(job(1, own), job(2)) }) });
    h.move();
    assert.equal(h.widest().send, 'show you first', JSON.stringify(own));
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

test('a limit for each hour stays a limit for each hour', () => {
  const h = old({ profile: { ...PROFILE, frequency: 'every_60m' }, rules: [{ effect: 'period_max', value: 3, words: 'three an hour' }] });
  h.move();
  assert.deepEqual(h.widest().most, { n: 3, per: 'hour' });
  const s = loadState();
  const hour = new Date('2026-01-01T10:59:00').getTime();
  assert.equal(placesTaken([{ outcome: 'sent', by: 'skill', at: new Date('2026-01-01T09:59:00').toISOString() }, { outcome: 'sent', by: 'skill', at: new Date('2026-01-01T10:01:00').toISOString() }], 'hour', hour), 1);
});
