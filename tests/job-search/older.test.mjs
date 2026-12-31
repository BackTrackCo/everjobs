// What code brings of an older setup, and the widest that it lets the new document allow. Invented old states.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { placesTaken } from '../../skills/everjobs-start/scripts/lib/gates.mjs';
import { SKILL } from './helpers/env.mjs';
import { dailyFiles, J, network } from './helpers/find.mjs';
import { AT, job, jobs, now, old, PROFILE, state, url, YES } from './helpers/older.mjs';
import { perText } from '../../skills/everjobs-start/scripts/lib/block.mjs';

test('the move writes no document, keeps the widest, brings no verdict, and a second run changes nothing', () => {
  const h = old({ st: state({ jobs: jobs(job(1, { office: 'Toronto', kept: true, askFirst: true, readHolds: ['unnamed company'] }), job(2)) }) });
  const before = fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8');
  assert.deepEqual(h.move(), { moved: true });
  assert.equal(fs.existsSync(h.document), false);
  assert.deepEqual(h.widest(), { send: 'on my own', alone: h.widest().alone, showFirst: ['nothing'], limits: [], most: { n: 5, per: 'day' }, paid: { on: [] }, never: [], askFirst: [], why: h.widest().why });
  const j = h.job(1);
  assert.deepEqual([j.fit, j.mark, j.action, j.line, j.office, j.wants], [undefined, undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual([j.kept, j.askFirst, j.readHolds], [true, true, ['unnamed company']]);
  assert.equal(j.desc, 'Company 1 hires for Go services.');
  assert.equal(j.found, "The company's careers page");
  assert.equal(h.stored().person, undefined);
  assert.equal(fs.readFileSync(path.join(h.dir, 'state.json'), 'utf8'), before);
  const files = h.mtimes();
  assert.equal(h.move(), null);
  assert.deepEqual(h.mtimes(), files);
});

test('on my own only for a person who had it, and stricter where the old setup was', () => {
  const widest = (setup) => { const h = old(setup); h.move(); return h.widest(); };
  assert.equal(widest({ profile: { ...PROFILE, applyMode: 'auto_write' } }).send, 'on my own');
  const off = [
    [{ st: state({ consent: { unattended: null, dryRun: YES.dryRun } }) }, 'show you first'],
    [{ st: state({ consent: { ...YES, dryRun: { records: [], confirmedAt: null } } }) }, 'show you first'],
    [{ st: state({ consent: { ...YES, unattended: null } }) }, 'show you first'],
    [{ profile: { ...PROFILE, unattended: { places: ['Berlin'] } } }, 'show you first'],
    [{ profile: { ...PROFILE, unattended: { remote: false } } }, 'show you first'],
    [{ profile: { ...PROFILE, unattended: { roles: ['Designer'] } } }, 'show you first'],
    [{ profile: { ...PROFILE, unattended: { places: ['Toronto'], remote: true, roles: ['backend engineer'] } } }, 'on my own'],
    [{ st: state({ start: { pick: { status: 'pending' } } }) }, 'on my own'], // the line First list holds that one
    [{ profile: { ...PROFILE, apply: { where: 'site' } } }, 'on my own'], // the line Job site listings holds those
    [{ profile: { ...PROFILE, apply: { where: 'linkedin' } } }, 'on my own'], // the line Job site listings holds those
    [{ profile: { ...PROFILE, apply: { where: 'ask' } } }, 'on my own'], // the line Job site listings holds those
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

test('a pick that waited in the old setup still waits, and a finished one never comes back', () => {
  const pending = (more = {}) => old({ st: state({ jobs: jobs(job(1)), start: { pick: { status: 'pending' } } }), ...more });
  const read = (h) => h.must('add', h.file([{ key: url(1), url: url(1), company: 'Company 1', title: 'Backend Engineer', desc: 'Go services.', fit: 90, mark: 'fit' }])); // a moved job is read again
  const h = pending();
  h.must('status');
  read(h);
  assert.deepEqual([h.next().jobs, h.next().waiting], [[], { first_pick: 1 }], 'before the document is written');
  assert.match(h.check({}).say, /First list: you pick/);
  assert.match(h.check({ send: 'paused' }).say, /First list: you pick/, 'a pause is no pick');
  assert.equal(h.check({ extra: 'First list: you pick' }).ok, true);
  assert.equal(h.next().waiting.first_pick, 1);
  assert.equal(h.next(url(1)).jobs.length, 1);
  const seeOnly = pending({ profile: { ...PROFILE, applyMode: 'open_only' } });
  seeOnly.must('status');
  assert.equal(seeOnly.check({}).ok, true);
  const later = pending();
  later.must('status');
  later.put('state.json', state({ jobs: jobs(job(1)) }));
  assert.equal(later.check({}).ok, true, 'they picked in the old session after the move');
  const done = old({ st: state({ jobs: jobs(job(1)) }) });
  done.must('status');
  assert.equal(done.check({}).ok, true);
  read(done);
  assert.equal(done.next().jobs.length, 1);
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
    return [m ? perText(m) : 'no number', send];
  };
  assert.deepEqual(most({ catchUp: 40, perRound: 10 }, 'twice_daily'), ['10 every 12 hours', 'on my own']);
  assert.deepEqual(most(3, 'weekly'), ['3 a week', 'on my own']);
  assert.deepEqual(most(undefined, 'every_2880m'), ['5 every 2 days', 'on my own']);
  assert.deepEqual(most('none', 'daily'), ['no number', 'on my own']);
  assert.deepEqual(most(3, 'every_60m'), ['3 an hour', 'on my own']);
  assert.deepEqual(most(1, 'every_43200m'), ['1 every 30 days', 'on my own']);
  // an hour starts on the hour
  const sent = ['09:59', '10:01'].map((t) => ({ outcome: 'sent', by: 'skill', at: new Date(`2026-01-01T${t}:00`).toISOString() }));
  assert.equal(placesTaken(sent, 'hour', new Date('2026-01-01T10:59:00').getTime()), 1);
});

test('the names to never apply to, with their sites, and the names to ask first about', () => {
  const h = old({
    profile: { ...PROFILE, unattended: { excludeCompanies: ['Salt and Pine, Inc.', 'AG'] }, referrals: { globex: { company: 'Globex', status: 'pending' }, umbra: { company: 'Umbra', status: 'in' } } },
    rules: [{ effect: 'exclude_company', value: { name: 'Initech', aliases: ['Initech Labs'], domains: ['www.initech.com'] }, words: 'not Initech' }, { effect: 'fill_only', value: 'Hooli', words: 'fill Hooli only' }],
    lessons: [{ effect: 'company_attended', subject: 'Vandelay', text: 'the form broke', expires: '2999-01-01T00:00:00Z' }, { effect: 'company_attended', subject: 'Ended', text: 'over', expires: '2000-01-01T00:00:00Z' }],
  });
  h.move();
  const { never, askFirst, send } = h.widest();
  assert.equal(send, 'on my own');
  assert.deepEqual(never, [{ name: 'Initech', sites: ['initech.com'] }, { name: 'Initech Labs', sites: [] }, { name: 'Salt and Pine', sites: [] }, { name: 'AG', sites: [] }]);
  assert.deepEqual(askFirst, ['Hooli', 'Globex', 'Vandelay'].map((name) => ({ name, sites: [], ...(name === 'Globex' ? { referral: true } : {}), ...(name === 'Hooli' ? { fill: true } : {}) })));
});

test('paid: what the earlier setup paid for is named, with no amount', () => {
  const paid = (money) => { const h = old({ st: state({ money }) }); h.move(); return [h.widest().paid, h.widest().why]; };
  // one line for each thing that was on: what stays, and what is gone
  for (const [features, on, lines] of [[['sources', 'writing'], ['searches'], 2], [['sources'], ['searches'], 1], [['writing'], [], 1]]) {
    const [now, why] = paid({ features });
    assert.deepEqual([now, why.length], [{ on }, lines], features.join());
    assert.doesNotMatch(why.join(' '), /\d|\$|USD/, 'no amount');
  }
  for (const m of [undefined, { features: ['sources'], sourcesOff: true }, { features: [], answer: 'add10' }]) assert.deepEqual(paid(m), [{ on: [] }, []]);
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
  assert.ok(h.job(9).left && h.job(10).left, 'the one they opened to apply themselves, and the one they were to pick, stay left out');
  assert.equal(h.job(11).stop.kind, 'bot_check');
  assert.equal(h.job(12).holdWarnings.length, 1);
  const log = h.log();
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
  // a command that moves nothing stored it first
  h.must('add', h.file([1, 2].map((n) => ({ key: url(n), url: url(n), company: 'Found', title: 'Again', desc: 'new text' }))));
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
  assert.equal(most.n - placesTaken(h.log(), most.per, Date.now()), 3);
});

test('a broken old state: the old send records still hold', () => {
  const h = old({ st: '{"jobs":', files: { 'sent/a.json': { key: url(1), company: 'Company 1', title: 'Backend Engineer', url: url(1), checkedAt: AT } } });
  h.move();
  assert.equal(h.why({ key: url(1), company: 'Company 1', title: 'Backend Engineer', url: url(1) }), 'sent');
});

test('the new skill folder alone does the move, with the resume', () => {
  const h = old({ st: state({ jobs: jobs(job(1, { status: 'submitted' })) }) });
  const alone = path.join(h.root, 'alone');
  fs.cpSync(SKILL, alone, { recursive: true });
  const resume = path.join(h.dir, 'resume.pdf');
  fs.writeFileSync(resume, '%PDF invented');
  h.put('profile.json', { ...PROFILE, resumePath: resume });
  const r = JSON.parse(h.run([path.join(alone, 'scripts/jobs.mjs'), 'status']).stdout);
  assert.deepEqual([r.ok, r.older, r.sent.all, r.resume.name], [true, 'write', 1, 'resume.pdf']);
  assert.equal(h.widest().noResume, undefined);
  const lost = old({ profile: { ...PROFILE, resumePath: path.join(h.root, 'gone.pdf') } });
  lost.move();
  assert.equal(lost.widest().noResume, true);
});

test('a job that they chose to apply for on a job site is shown first', () => {
  for (const [own, held] of [[{ applyVia: 'site' }, true], [{ applyVia: 'linkedin' }, true], [{ linkedinUrl: 'https://jobs.example.org/1' }, undefined]]) {
    const h = old({ st: state({ jobs: jobs(job(1, own), job(2)) }) });
    h.move();
    assert.equal(h.widest().send, 'on my own', JSON.stringify(own));
    assert.deepEqual([h.job(1).askFirst, h.job(2).askFirst], [held, undefined], JSON.stringify(own));
  }
});

test('J list, J pick, J start and J check bring a send that an old session made after the move', () => {
  for (const args of [['list'], ['pick', '-asked'], ['start', url(1)], ['check', 'x']]) {
    const st = state({ jobs: jobs(job(1), job(2)) });
    const h = old({ st });
    h.move();
    st.jobs[url(1)] = { ...st.jobs[url(1)], status: 'submitted', send: { at: AT, outcome: 'sent' } };
    h.put('state.json', st);
    h.j(...args.filter((a) => a !== '-asked'), ...(args[0] === 'check' ? [h.file({})] : args[0] === 'pick' ? [h.file({ go: [] })] : []));
    assert.equal(h.job(1).end?.outcome, 'sent', args[0]);
  }
});


test('a company that they said is another one stays so after the move', () => {
  const h = old({ rules: [{ effect: 'exclude_company', value: { name: 'Acme', aliases: [], domains: ['acme.com'], notCovered: ['Acme Robotics Inc.'] }, words: 'never Acme' }] });
  h.move();
  assert.deepEqual(h.stored().otherCompany, { acme: ['acme robotics'] });
});

test('"only fill it" for one company stays through the move and is told', () => {
  const h = old({ rules: [{ effect: 'fill_only', value: { name: 'Globex', aliases: [], domains: ['globex.com'] }, words: 'only fill Globex' }] });
  h.move();
  assert.deepEqual(h.widest().askFirst, [{ name: 'Globex', sites: ['globex.com'], fill: true }]);
  assert.match(h.check({ ask: 'Globex (globex.com)' }).say, /only fill/);
  assert.equal(h.check({ ask: 'Globex (globex.com, only fill)' }).ok, true);
  assert.match(h.stored().notes[0].tell.join(' '), /press submit yourself stay so: Globex/);
});

test('writing samples are listed only when they allowed the excerpts', () => {
  const listed = (consent) => { const h = old({ st: state({ consent }) });
    const dir = path.join(h.own.TENJIN_SKILLS_DIR, 'writing');
    fs.mkdirSync(dir);
    for (const [name, text] of [['samples.md', 'A private letter.'], ['rules.md', 'Short.']]) fs.writeFileSync(path.join(dir, name), text);
    h.move(); return h.must('older').writing.map((f) => path.basename(f)); };
  assert.deepEqual(listed(YES), ['rules.md']);
  assert.deepEqual(listed({ ...YES, excerpts: { hash: 'abc', at: AT } }), ['rules.md', 'samples.md']);
});

// The earlier version kept a company of an imported application as letters a to z and digits alone: "soci t g n rale".
test('an application from before holds a company with an accent in its name, as it did', () => {
  const companies = ['Société Générale', 'Müller Technik', 'Northwind'];
  const applications = companies.map((c, i) => ({ key: `import:x:${i}`, companyKey: `${c.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}|backend engineer`, at: AT, source: 'import' }));
  const h = old({ st: state({ applications }) });
  h.move();
  assert.equal(h.check({ send: 'on my own' }).ok, true);
  companies.forEach((company, i) => {
    h.ready(`n${i}`, { company });
    const r = h.start(`n${i}`);
    assert.deepEqual([r.ok, r.why, r.reasons], [false, 'needs_yes', ['you applied to the same company and title before']], company);
  });
});

test('a setup with nothing in it is not moved, and no search is said to run', () => {
  const h = old({ profile: null, st: { schemaVersion: 1, watcherEver: true, jobs: {} }, note: '' });
  assert.equal(h.move(), null);
  assert.equal(h.j('older').why, 'no_older');
});

test('a resume that they pasted comes over as their resume', () => {
  const h = old();
  h.move();
  assert.equal(h.stored().resume.name, 'resume.txt');
  assert.equal(h.stored().older.noResume, undefined);
});

test('the note asks about forms that were filled and wait for their submit', () => {
  const h = old({ st: state({ jobs: jobs(job(1, { status: 'apply_ready', sheet: { hash: 'h', passed: true, fields: [] }, fillReady: { at: AT, tab: 't1' } })) }) });
  h.move();
  assert.equal(h.check({ send: 'on my own' }).ok, true);
  assert.match(h.stored().notes[0].tell.join(' '), /1 form is filled and waits for your submit: did you press it\?/);
});

test('why sending was paused comes over', () => {
  const why = (sendPause) => { const h = old({ st: state({ sendPause }) }); h.move(); return h.widest().why.join(' '); };
  assert.match(why({ at: AT, why: 'person', words: 'hold everything until the 10th' }), /paused, as you asked\. You said: "hold everything until the 10th"/);
  assert.match(why({ at: AT, why: 'unchecked_send', company: 'Northwind' }), /application to Northwind went out, and I have no record that its form passed the last check/);
});

test('a resume file that they chose for one job is named on the job', () => {
  const h = old({ st: state({ jobs: jobs(job(1, { resumeFile: '/old/uploads/Vale-Resume-Northwind.pdf' })) }) });
  h.move();
  assert.deepEqual(h.job(1).holdWarnings, ['you had chosen another resume file for this job: Vale-Resume-Northwind.pdf']);
});

test('a company name with brackets or a comma is carried as names that the block can hold', () => {
  const h = old({ rules: ['Meta (Facebook)', 'Initech, Inc.'].map((value) => ({ effect: 'exclude_company', value, words: 'no' })) });
  h.move();
  assert.deepEqual(h.widest().never.map((e) => e.name), ['Meta', 'Facebook', 'Initech']);
  assert.equal(h.check({ never: 'Meta, Facebook, Initech' }).ok, true);
});

test('an application from before comes with what was written in it', () => {
  const fields = [{ id: 'why', label: 'Why us?', value: 'I like small teams.', from: 'written' }];
  const h = old({ st: state({ jobs: jobs(job(1, { status: 'submitted' })) }), files: { 'sent/one.json': { key: url(1), company: 'Company 1', title: 'Backend Engineer', checkedAt: AT, fields } } });
  h.move();
  assert.deepEqual(h.log()[0].fields, [{ label: 'Why us?', value: 'I like small teams.' }]);
});

test('the followed boards and the searches come over: the next sweep reads the boards, and a new search gets a new id', async () => {
  const board = { name: 'Tinyco', ats: 'lever', token: 'tinyco', region: 'us', from: 'model', lastRead: now() };
  const past = { id: 's2', kind: 'paid', input: { query: 'go' }, at: now(), found: 1, new: 1 };
  const h = old({ st: state({ jobs: jobs(job(1, { foundBy: 's2' })), search: { boards: [board], history: [past], seq: 2 } }) });
  h.must('status');
  const before = h.must('searches');
  assert.deepEqual([before.tell, before.boards, before.history.map((x) => x.id)], [undefined, 1, ['s2']]);
  const posting = { id: '11111111-2222-4333-8444-555555555555', text: 'Backend Engineer', categories: { location: 'Toronto' }, hostedUrl: 'https://jobs.lever.co/tinyco/11111111-2222-4333-8444-555555555555', createdAt: Date.now(), descriptionPlain: 'Go' };
  const words = h.file({ title: ['backend engineer'], place: ['toronto'] });
  // The search waits for the network, so the folders of this home stay set until it ends.
  const real = globalThis.fetch, was = { ...process.env };
  network([['https://api.lever.co/v0/postings/tinyco', [posting]], ...dailyFiles()]);
  let found;
  try {
    Object.assign(process.env, { TENJIN_SKILLS_DIR: h.own.TENJIN_SKILLS_DIR, HOME: h.own.HOME, CLAUDE_PROJECT_DIR: h.own.CLAUDE_PROJECT_DIR, PATH: h.own.PATH });
    found = await J('find', 'boards', '--words', words);
  } finally {
    globalThis.fetch = real;
    for (const k of ['TENJIN_SKILLS_DIR', 'HOME', 'CLAUDE_PROJECT_DIR', 'PATH']) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k];
  }
  assert.deepEqual([found.search, found.boardsRead, found.new], ['s3', 1, 1]);
});
