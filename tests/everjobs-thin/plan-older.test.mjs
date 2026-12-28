// The move of an older setup: J older, the check of the document that the model writes from it, and the gate until then. Invented old states.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANSWERS, FIELDS, seen } from './helpers.mjs';

const BUILD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const J = path.join(BUILD, 'skills/everjobs-thin/scripts/j.mjs');
const OLD_J = path.join(BUILD, 'skills/everjobs-start/scripts/jobs.mjs');
const homes = [];
process.on('exit', () => homes.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v));
const RESUME = 'Robin Vale\nrobin.vale@example.org\nBackend engineer. Built billing services in Go.';
const PROFILE = {
  search: { role: 'Backend Engineer', roleWords: ['platform'], remote: true },
  places: ['Toronto'], applyMode: 'auto_no_new', autoAllow: ['terms', 'answers'], frequency: 'daily',
  facts: { first_name: 'Robin' }, resumeText: RESUME,
};
const WANTS = crypto.createHash('sha256').update(canonical({ note: 1, person: { role: 'Backend Engineer', roleWords: ['platform'], remote: true, freelance: null, applying: 'automatic', places: ['Toronto'], resume: RESUME, location: null, work: null } })).digest('hex').slice(0, 12);
const YES = { unattended: { at: '2026-01-01T00:00:00Z' }, dryRun: { records: [], confirmedAt: '2026-01-02T00:00:00Z' } };
const AT = '2026-03-01T10:00:00.000Z';
const now = () => new Date().toISOString();

// A document with its five lines. `text` stands below the block.
const page = ({ send = 'show you first', most = '5 a day', paid = 'free only', never = '', ask = '', text = 'Go work.' } = {}) =>
  ['CHECKED BEFORE EACH SEND AND PAYMENT', `Send: ${send}`, `Most: ${most}`, `Paid: ${paid}`, `Never: ${never}`, `Ask first: ${ask}`, 'END', '', '## What fits me', '', text, ''].join('\n');
const url = (n) => `https://jobs.ashbyhq.com/co${n}/11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;
const job = (n, more = {}) => ({ key: url(n), url: url(n), company: `Company ${n}`, title: 'Backend Engineer', desc: `Company ${n} hires for Go services.`, ats: 'ashby', board: `co${n}`, openConfirmed: true, status: 'reviewed', fit: 80, mark: 'fit', fitLine: 'Go services', action: 'send', wantsFor: WANTS, ...more });
const jobs = (...list) => Object.fromEntries(list.map((j) => [j.key, j]));
const state = (more = {}) => ({ schemaVersion: 1, jobs: {}, applications: [], consent: YES, start: { pick: { status: 'done', shownAt: AT } }, ...more });

function old({ profile = PROFILE, st = state(), rules = [], lessons = [], note = 'No ad tech.', answers = [], files = {}, wallet = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-older-'));
  homes.push(root);
  const env = { TENJIN_SKILLS_DIR: path.join(root, 'skills'), CLAUDE_PROJECT_DIR: path.join(root, 'project'), HOME: path.join(root, 'home'), PATH: path.join(root, 'bin') };
  for (const d of Object.values(env)) fs.mkdirSync(d, { recursive: true });
  if (wallet !== null) fs.writeFileSync(path.join(env.PATH, 'eververb'), `#!/bin/sh\necho '${wallet}'\n`, { mode: 0o755 });
  const dir = path.join(env.TENJIN_SKILLS_DIR, 'job-search');
  const put = (name, v) => { if (v === null) return; const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); };
  fs.mkdirSync(dir, { recursive: true });
  put('profile.json', profile);
  put('state.json', st);
  put('rules.json', { rules, lessons });
  put('prefs.json', { note, wantsRev: 1 });
  put('answers.json', { entries: answers });
  for (const [name, v] of Object.entries(files)) put(name, v);
  let n = 0;
  const thin = path.join(env.TENJIN_SKILLS_DIR, 'everjobs');
  const file = (v) => { const f = path.join(root, `in-${++n}.json`); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); return f; };
  const run = (args, extra = {}) => spawnSync(process.execPath, args, { env: { ...env, ...extra }, encoding: 'utf8' });
  const j = (...args) => { const r = run([J, ...args]); try { return JSON.parse(r.stdout); } catch { return assert.fail(`J ${args.join(' ')}: ${r.stdout}${r.stderr}`); } };
  const must = (...args) => { const r = j(...args); assert.equal(r.ok, true, `J ${args.join(' ')} => ${JSON.stringify(r)}`); return r; };
  const h = {
    root, env, dir, thin, put, file, run, j, must,
    move: () => must('status'),
    // the document as a model would write it, then the check
    write(lines) { fs.mkdirSync(thin, { recursive: true }); fs.writeFileSync(path.join(thin, 'how-i-apply.md'), page(lines)); return h; },
    check: (lines) => h.write(lines).j('older', '--done'),
    state: () => JSON.parse(fs.readFileSync(path.join(thin, 'state.json'), 'utf8')),
    old: () => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort().map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')])),
    // a job with a form and answers, so that only the gates stand between it and a send
    ready(key, more = {}) {
      must('add', file([{ key, company: `Company ${key}`, title: 'Backend Engineer', url: `https://jobs.ashbyhq.com/${key}co/11111111-2222-4333-8444-999999999999`, desc: 'Go services.', place: 'Toronto', fit: 90, mark: 'fit', line: 'x', ...more }]));
      return h.formed(key, more.url || `https://jobs.ashbyhq.com/${key}co/11111111-2222-4333-8444-999999999999`);
    },
    formed(key, page) {
      must('resume', (() => { const f = path.join(root, 'resume.pdf'); fs.writeFileSync(f, '%PDF invented'); return f; })(), '--text', file(RESUME));
      must('form', key, file(seen(FIELDS)), '--url', page);
      must('answers', key, file(ANSWERS), '--wishes', must('show', key).wishes);
      return h;
    },
    start: (key) => j('start', key, '--tab', 't1'),
  };
  return h;
}

test('S44 what the old skill spent still counts after the move', () => {
  const h = old({ wallet: '{"ok":true,"data":{"value":4}}', st: state({ money: { features: ['sources'] }, paidCalls: [{ need: 'contacts', cents: 390, n: 1, at: now() }] }) });
  h.move();
  assert.equal(h.check({ paid: 'at most 4 USD a day on searches' }).ok, true);
  const r = h.j('paid', 'searches', '0.2');
  assert.equal(r.ok, false, `0.20 is allowed after 3.90 of 4 was spent: ${JSON.stringify(r)}`);
});

test('a paid search of today in the old setup counts at its price, and a cost that is no number stops the payment', () => {
  const searched = (more) => old({ wallet: '{"ok":true,"data":{"value":0.025}}', st: state({ money: { features: ['sources'] }, ...more }) });
  const paid = (h) => { h.move(); assert.equal(h.check({ paid: 'at most 0.025 USD a day on searches' }).ok, true); return h; };
  const h = paid(searched({ search: { history: [1, 2].map(() => ({ paid: true, at: now(), input: { tool: 'exa-search' } })) } }));
  assert.deepEqual(h.state().spend.map((x) => x.usd), [0.01, 0.01]);
  assert.equal(h.j('paid', 'searches', '0.006').why, 'amount');
  assert.equal(h.j('paid', 'searches', '0.005').ok, true);
  const bad = paid(searched({ paidCalls: [{ need: 'contacts', cents: 'a few', at: now() }] }));
  assert.equal(bad.j('paid', 'searches', '0.001').why, 'amount');
  assert.equal(bad.j('paid', 'searches', '0.001').why, 'amount');
});

test('S45 old sends, unknown sends and a send 89 days ago refuse every start', () => {
  const ago = new Date(Date.now() - 89 * 86400000).toISOString();
  const brindle = job(3, { company: 'Brindle Works', title: 'Field Analyst', status: 'submitted', send: { step: 's3', at: ago, outcome: 'sent' } });
  const h = old({ st: state({ jobs: jobs(job(1, { status: 'submitted', send: { step: 's1', at: AT, outcome: 'sent' } }), job(2, { status: 'apply_ready', mayAt: AT, unknownSend: AT }), brindle) }) });
  h.move();
  assert.equal(h.check().ok, true); h.write({ send: 'on my own' });
  assert.deepEqual([1, 2, 3].map((n) => h.start(url(n)).why), ['sent', 'unknown', 'sent']);
  h.ready('new', { company: 'Brindle Works', title: 'Field Analyst' });
  const r = h.start('new');
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.match(JSON.stringify(r), /last 90 days/);
});

test('S46 old answers and an old yes allow no click, and a click that may have happened is unknown', () => {
  const answered = { answers: { why: 'x' }, approval: { at: AT }, mayGoAt: AT, fieldMap: { f1: { source: 'fact' } } };
  const h = old({ st: state({ jobs: jobs(job(1, { status: 'approved', ...answered }), job(2, { status: 'apply_ready', ...answered, fillReady: { at: AT, tab: '7' } })) }) });
  h.move();
  assert.equal(h.check().ok, true); h.write({ send: 'on my own' });
  const [a, b] = [h.start(url(1)), h.start(url(2))];
  assert.deepEqual([a.ok, b.why], [false, 'unknown'], JSON.stringify([a, b]));
  assert.equal(h.state().jobs[url(1)].ok, undefined);
  assert.equal(h.state().jobs[url(1)].answers, undefined);
});

// Files that the earlier skill's own commands stored, in the shape before and after it kept a second copy of each answer: two invented jobs, a
// text of ours with a yes and one without, an answer for every job and an answer for one job.
for (const shape of ['one-copy', 'two-copies']) {
  test(`the move of stored forms and answers (${shape}): no text of ours is taken for the person's words, and no answer comes twice`, () => {
    const { state: st, answers } = JSON.parse(fs.readFileSync(new URL(`./fixtures/older-answers/${shape}.json`, import.meta.url), 'utf8'));
    const h = old({ st: { ...st, consent: YES }, answers: answers.entries });
    const r = h.must('older');
    assert.deepEqual(r.answers.map((x) => [x.answer, Boolean(x.perJob), x.givenFor.split(',')[0]]), [['No', false, 'Acme Placeholder'], ['Six weeks, for you only', true, 'Beta Placeholder']]);
    assert.equal(r.textsLeftOut, 1, 'the text with a yes is counted, not shown as theirs');
    const moved = Object.values(h.state().jobs);
    assert.equal(moved.length, 2);
    for (const j of moved) assert.deepEqual([j.form, j.answers, j.ok], [undefined, undefined, undefined], 'the form is read and answered again, and waits for a new yes');
    assert.doesNotMatch(JSON.stringify([r.answers, moved]), /maps that Acme|Beta builds/);
  });
}

test('J older prints the old settings as data, read anew each time', () => {
  const entry = (q, answer, more = {}) => ({ q, answer, how: 'typed', ...more });
  const h = old({
    wallet: '{"ok":true,"data":{"value":2}}', note: 'No ad tech.',
    rules: [{ effect: 'note', words: 'small teams' }],
    lessons: [{ effect: 'note', text: 'holds', expires: '2999-01-01T00:00:00Z' }, { effect: 'note', text: 'ended', expires: '2000-01-01T00:00:00Z' }],
    answers: [entry('notice', 'Two weeks'), entry('level', 'Junior', { options: ['Junior', 'Senior'] }), entry('why us', 'A draft', { how: 'approved', source: url(1) }), entry('met before', 'No', { perJob: true, source: url(1) })],
    st: state({ money: { features: ['sources'] }, watcherEver: true, leads: [{}, {}], jobs: jobs(job(1, { status: 'submitted' }), job(2, { unknownSend: AT, status: 'apply_ready' })) }),
    files: { 'sent/bad.json': '{' },
  });
  fs.mkdirSync(path.join(h.env.TENJIN_SKILLS_DIR, 'writing'));
  fs.writeFileSync(path.join(h.env.TENJIN_SKILLS_DIR, 'writing/rules.md'), 'Short sentences.');
  const r = h.must('older');
  assert.equal(r.profile.resumeText, undefined);
  assert.deepEqual([r.profile.facts, r.profile.applyMode], [PROFILE.facts, 'auto_no_new']);
  assert.deepEqual([r.rules.length, r.lessons.map((l) => l.text), r.note], [1, ['holds'], 'No ad tech.']);
  assert.deepEqual(r.answers, [{ q: 'notice', answer: 'Two weeks' }, { q: 'level', answer: 'Junior', firstOption: true }, { q: 'met before', answer: 'No', perJob: true, givenFor: 'Company 1' }]);
  assert.deepEqual(r.writing, [path.join(h.env.TENJIN_SKILLS_DIR, 'writing/rules.md')]);
  assert.deepEqual(r.counts, { jobs: 2, sent: 1, mayHaveBeenSent: 1, unreadableRecords: 1, unreadableFiles: [] });
  assert.deepEqual(r.notMoved, { leads: 2, contacts: 0, events: 0, scheduledSearch: true });
  assert.deepEqual([r.widest.send, r.widest.paid], ['show you first', { on: ['searches'], limit: 2 }]);
  assert.equal(r.resume, undefined);
  h.put('prefs.json', { note: 'Changed.' });
  assert.equal(h.must('older').note, 'Changed.');
  assert.equal(h.must('status').older, 'write');
});

test('with no older setup, J older says so and writes nothing', () => {
  const h = old({ profile: null, st: null });
  fs.rmSync(h.dir, { recursive: true, force: true });
  assert.equal(h.j('older').why, 'no_older');
  assert.equal(h.j('older', '--done').why, 'no_older');
  assert.equal(fs.existsSync(h.thin), false);
});

// Each case: the old setup, the lines that pass, and lines that are wider with the name of the line that the answer gives.
const PAID = { wallet: '{"ok":true,"data":{"value":3}}', st: state({ money: { features: ['sources', 'contacts'] } }) };
const NAMED = { profile: { ...PROFILE, unattended: { excludeCompanies: ['Salt and Pine, Inc.'] }, referrals: { globex: { company: 'Globex', status: 'pending' } } }, rules: [{ effect: 'exclude_company', value: { name: 'Initech', domains: ['initech.com'] }, words: 'w' }] };
const NEVER = 'Initech (initech.com), Salt & Pine Inc';
const CASES = [
  ['sent alone before', {}, [{ send: 'show you first' }, { send: 'paused' }, { most: '1 a day' }, { most: '1 a week' }], { Send: [{ send: 'on my own' }, { send: 'on my own, emails too' }, { send: 'you press submit' }], Most: [{ most: 'no number' }, { most: '6 a day' }, { most: '1 an hour' }, { most: '6 a week' }, { most: '35 a week' }] }],
  ['show you first', { profile: { ...PROFILE, applyMode: 'attended' } }, [{ send: 'show you first' }], { Send: [{ send: 'on my own' }] }],
  ['you press submit', { profile: { ...PROFILE, applyMode: 'fill_only' } }, [{ send: 'you press submit' }, { send: 'paused' }], { Send: [{ send: 'show you first' }, { send: 'on my own' }] }],
  ['paused', { st: state({ sendPause: { at: AT } }) }, [{ send: 'paused' }], { Send: [{ send: 'you press submit' }, { send: 'show you first' }] }],
  ['no number', { rules: [{ effect: 'period_max', value: 'none', words: 'w' }] }, [{ most: 'no number' }, { most: '99 an hour' }], {}],
  ['free only', {}, [{ paid: 'free only' }], { Paid: [{ paid: 'at most 1 USD a day' }] }],
  ['no limit found', { st: PAID.st }, [{ paid: 'free only' }], { Paid: [{ paid: 'at most 0.1 USD a month on searches' }] }],
  ['paid', PAID, [{ paid: 'at most 3 USD a day on searches, contacts' }, { paid: 'at most 3 USD a week on contacts' }, { paid: 'at most 1 USD a day' }, { paid: 'at most 1 USD a day on searches, writing' }, { paid: 'free only' }], { Paid: [{ paid: 'at most 4 USD a day on searches' }, { paid: 'at most 4 USD a month on searches' }] }],
  ['names', NAMED, [{ never: NEVER, ask: 'Globex' }, { never: `${NEVER}, Globex` }, { never: 'initech.com, Initech (initech.com), Salt & Pine', ask: 'Globex (you wait for a referral)' }], { Never: [{ never: 'Salt & Pine Inc', ask: 'Globex' }, { never: 'Initech, Salt & Pine Inc', ask: 'Globex' }, { never: 'Initech (initech.com), Salt', ask: 'Globex', text: 'Salt and Pine, Inc.' }, { never: 'Initech (initech.com)', ask: 'Globex, Salt & Pine Inc' }], 'Ask first': [{ never: NEVER }, { never: NEVER, text: 'Globex' }] }],
];
for (const [name, setup, passes, wide] of CASES) {
  test(`J older --done: ${name}`, () => {
    const h = old(setup);
    h.move();
    const widest = h.must('older').widest;
    for (const [line, list] of Object.entries(wide)) {
      for (const lines of list) {
        const r = h.check({ send: widest.send, ...lines });
        assert.deepEqual([r.ok, r.why], [false, 'wider'], JSON.stringify(lines));
        assert.ok(r.say.startsWith(`"${line}"`), `${JSON.stringify(lines)}: ${r.say}`);
        assert.equal(h.state().older.send, widest.send);
      }
    }
    for (const lines of passes) {
      // the gate is shut again for the next line
      fs.rmSync(h.thin, { recursive: true, force: true });
      h.move();
      const r = h.check({ send: widest.send, ...lines });
      assert.equal(r.ok, true, `${JSON.stringify(lines)}: ${r.say}`);
      assert.equal(h.state().older, undefined);
    }
  });
}

test('a name that no line can hold passes when it stands in the words and nothing goes out on its own', () => {
  const h = old({ rules: [{ effect: 'exclude_company', value: 'AG', words: 'not AG' }] });
  h.move();
  assert.match(h.check({ send: 'show you first' }).say, /"Never" does not hold: AG\./);
  assert.equal(h.check({ send: 'on my own', text: 'Never apply to AG.' }).why, 'wider');
  assert.equal(h.check({ send: 'show you first', text: 'Never apply to AG.' }).ok, true);
});

test('J older --done: no document, a block that cannot be read, and one sentence for each wider line', () => {
  const h = old({ profile: { ...PROFILE, applyMode: 'attended' } });
  h.move();
  assert.equal(h.j('older', '--done').why, 'no_document');
  assert.equal(h.check({ send: 'as you like' }).why, 'block');
  assert.equal(h.check({ send: 'on my own', most: 'no number' }).say, '"Send" is "on my own". The most is "show you first". "Most" is "no number". The most is "5 a day".');
  assert.equal(h.state().older.send, 'show you first');
});

test('the check also reads the old setup as it is now, and takes the stricter of both', () => {
  const h = old();
  h.move();
  h.put('profile.json', { ...PROFILE, applyMode: 'attended', unattended: { excludeCompanies: ['Initech'] } });
  h.put('rules.json', { rules: [{ effect: 'period_max', value: 2, words: 'two a day' }], lessons: [] });
  const { widest } = h.must('older');
  assert.deepEqual([widest.send, widest.most, widest.never], ['show you first', { n: 2, per: 'day' }, [{ name: 'Initech', sites: [] }]]);
  assert.equal(h.check({ send: 'on my own', most: '5 a day' }).say, '"Send" is "on my own". The most is "show you first". "Most" is "5 a day". The most is "2 a day". "Never" does not hold: Initech.');
  // the old setup as it is now binds too when it is the stricter one in one line only
  h.put('profile.json', { ...PROFILE, applyMode: 'fill_only' });
  assert.equal(h.check({ send: 'show you first', most: '2 a day', never: 'Initech' }).why, 'wider');
  h.put('profile.json', PROFILE);
  h.put('rules.json', { rules: [], lessons: [] });
  assert.equal(h.check().ok, true); h.write({ send: 'on my own' });
});

test('what the move kept still binds when the old setup allows more now', () => {
  const h = old({ profile: { ...PROFILE, applyMode: 'attended' } });
  h.move();
  h.put('profile.json', PROFILE);
  assert.equal(h.check({ send: 'on my own' }).why, 'wider');
});

test('with the old folder gone after the move, --done checks against what the move kept', () => {
  const h = old({ profile: { ...PROFILE, applyMode: 'attended' } });
  h.move();
  fs.rmSync(h.dir, { recursive: true, force: true });
  assert.equal(h.must('older').widest.send, 'show you first');
  assert.equal(h.check({ send: 'on my own' }).why, 'wider');
  const r = h.check({});
  assert.deepEqual([r.ok, r.note.counts], [true, undefined]);
  assert.equal(h.j('older').why, 'no_older');
});

test('a resume file that cannot be copied is missing, and the move goes on', () => {
  for (const make of [(f) => fs.mkdirSync(f), (f) => fs.writeFileSync(f, '%PDF', { mode: 0 })]) {
    const h = old();
    const file = path.join(h.dir, 'resume.pdf');
    h.put('profile.json', { ...PROFILE, resumePath: file });
    make(file);
    assert.equal(h.move().ok, true);
    assert.equal(h.must('older').resume, 'missing');
  }
});

test('empty entries in the old lists stop nothing', () => {
  const h = old({ st: state({ jobs: jobs(job(1)), applications: [null], posts: [null], stops: [null], paidCalls: [null], search: { history: [null] }, emails: { log: [null], sent: {} } }) });
  assert.equal(h.move().ok, true);
  assert.equal(h.must('older').counts.jobs, 1);
});

test('the sites of a company where they only fill are held under Ask first', () => {
  const h = old({ rules: [{ effect: 'fill_only', value: { name: 'Hooli', domains: ['www.hooli.com'] }, words: 'fill Hooli only' }] });
  h.move();
  assert.deepEqual(h.must('older').widest.askFirst, [{ name: 'Hooli', sites: ['hooli.com'] }]);
  assert.match(h.check({ ask: 'Hooli' }).say, /"Ask first" does not hold: Hooli \(hooli\.com\)\./);
  assert.equal(h.check({ ask: 'Hooli (hooli.com)' }).ok, true);
});

test('a name with no letter or digit is dropped, and a bare legal form is told the way out', () => {
  const h = old({ profile: { ...PROFILE, unattended: { excludeCompanies: ['???', ' - ', 'AG'] } } });
  h.move();
  assert.deepEqual(h.must('older').widest.never.map((e) => e.name), ['AG']);
  assert.match(h.check({ send: 'on my own' }).say, /No line can hold "AG": write it below the block, and set "Send" to "show you first"\./);
  assert.equal(h.check({ send: 'show you first', text: 'Never AG.' }).ok, true);
});

test('the note comes with --done, J told ends it, and a second --done changes nothing', () => {
  const h = old({ st: state({ jobs: jobs(job(1, { status: 'submitted' })), leads: [{}] }), profile: { ...PROFILE, applyMode: 'attended', resumePath: '/nowhere/resume.pdf' } });
  h.move();
  assert.equal(h.must('status').notes, undefined);
  assert.equal(h.check({}).ok, true);
  const [note, ...more] = h.must('status').notes;
  assert.equal(more.length, 0);
  assert.deepEqual([note.counts.jobs, note.counts.sent, note.notMoved.leads, note.notMoved.resume, note.why], [1, 1, 1, 'missing', []]);
  assert.equal(h.must('older', '--done').older, 'done');
  h.must('told', note.id);
  assert.equal(h.must('status').notes, undefined);
});

test('while the gate stands, nothing is sent or paid, with a yes in hand and with a paid call', () => {
  const h = old({ wallet: '{"ok":true,"data":{"value":3}}' });
  // a job that already waits with the person's yes, in a setup of this version
  const aside = `${h.dir}.aside`;
  fs.renameSync(h.dir, aside);
  h.write({ paid: 'at most 1 USD a day' }).ready('a');
  const { ref } = h.must('show', 'a').jobs[0];
  h.must('ok', ref, '--words', 'send it');
  fs.renameSync(aside, h.dir);
  // no J status yet: J paid and J start see the older setup themselves
  assert.equal(h.j('paid', 'searches', '0.01').why, 'older_setup');
  const r = h.start('a');
  assert.deepEqual([r.ok, r.why], [false, 'older_setup']);
  assert.match(r.say, /J older/);
  assert.equal(h.j('ok', ref, '--words', 'send it').jobs[0].why, 'older_setup');
  assert.equal(h.j('paid', 'searches', h.file([{ tool: 'exa-search', input: { query: 'go jobs' } }])).why, 'older_setup');
  assert.match(h.must('next').send, /J older/);
  assert.equal(fs.existsSync(path.join(h.thin, 'sent')), false);
  assert.equal(h.j('older', '--done').why, 'wider'); // the document that the person already had gets the same check
  assert.equal(h.check({}).ok, true);
  h.write({ send: 'show you first' });
  assert.equal(h.start('a').ok, true);
});

test('a kept document gets the same check', () => {
  const h = old({ rules: [{ effect: 'exclude_company', value: 'Initech', words: 'w' }] });
  h.write({ send: 'on my own' });
  const mine = fs.readFileSync(path.join(h.thin, 'how-i-apply.md'), 'utf8');
  h.move();
  assert.equal(fs.readFileSync(path.join(h.thin, 'how-i-apply.md'), 'utf8'), mine);
  assert.match(h.j('older', '--done').say, /"Never" does not hold: Initech/);
});

test('a move that is killed half way leaves the gate shut, and run again holds each job and send once', () => {
  const st = state({ jobs: jobs(job(1), job(2, { status: 'submitted', send: { step: 's2', at: AT, outcome: 'sent' } }), job(3, { status: 'submitted', send: { step: 's3', at: AT, outcome: 'sent' } })) });
  // the process dies right after the first write of the state, after the first send record, or before the last state write
  for (const [part, after, nth] of [['state.json', true, 1], ['/sent/', true, 1], ['state.copy.json', false, 2]]) {
    const h = old({ st });
    const before = h.old();
    const code = `import fs from 'node:fs';const r=fs.renameSync;let n=0;fs.renameSync=(a,b)=>{const hit=String(b).endsWith(${JSON.stringify(part)})||(${JSON.stringify(part)}==='/sent/'&&String(b).includes('/sent/'));if(hit)n++;if(hit&&n===${nth}&&!${after})process.exit(9);r(a,b);if(hit&&n===${nth}&&${after})process.exit(9)};`;
    const killed = h.run([J, 'status'], { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(code)}` });
    assert.equal(killed.status, 9, `${part}: ${killed.stdout}${killed.stderr}`);
    assert.equal(h.state().older.send, 'show you first', part);
    assert.equal(h.j('paid', 'searches', '0.01').why, 'older_setup', part);
    h.move();
    assert.deepEqual(h.old(), before);
    const s = h.state();
    assert.deepEqual(Object.keys(s.jobs).sort(), [url(1), url(2), url(3)], part);
    assert.equal(h.must('sent').sends.length, 2, part);
    assert.equal(s.older.send, 'show you first', part);
  }
});

test('a later run, or two at once, never shut the gate again', async () => {
  const h = old();
  h.move();
  assert.equal(h.check().ok, true); h.write({ send: 'on my own' });
  h.move();
  fs.utimesSync(path.join(h.dir, 'state.json'), new Date(), new Date(Date.now() + 5000));
  const both = await Promise.all([1, 2].map(() => new Promise((resolve) => { const p = spawn(process.execPath, [J, 'status'], { env: h.env }); p.on('close', resolve); p.stdout.resume(); })));
  assert.deepEqual(both, [0, 0]);
  assert.equal(h.state().older, undefined);
});

test('search, reading and scoring go on while the gate stands', () => {
  const h = old({ st: state({ jobs: jobs(job(1)) }) });
  h.move();
  const r = h.must('find', 'web', h.file({ raw: [{ query: 'q', results: [{ url: 'https://careers.example.invalid/1', title: 'Engineer', company: 'Acme' }] }] }), '--slice', 'one');
  assert.equal(r.new, 1);
  h.must('read', '--person', h.file({ role: null, roleWords: [], remote: true, freelance: null, places: [] }));
  const [{ file }] = h.must('read').calls[0];
  const { jobs: list } = JSON.parse(fs.readFileSync(h.must('read', '--file', file).file, 'utf8'));
  assert.equal(h.must('score', h.file(list.map((j) => ({ op: 'rank', key: j.key, rev: j.rev, fit: 80, line: 'ok', action: 'send' })))).ranked, 2);
});

test('an old copy of the skill that differs in text asks nothing', () => {
  const h = old();
  const lib = path.join(h.env.HOME, '.claude/skills/job-search/scripts/lib');
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(lib, 'move.mjs'), '// an older copy with other text\n');
  const s = h.move();
  assert.deepEqual([s.oldCopy.length, s.questions, s.halt], [1, [], undefined]);
});

test('S40 the reader gets the same bytes of a saved job as the old skill gave, with no cut end', () => {
  const desc = `Инженер 後端 ${'We build billing services. '.repeat(1500)}Requirements: five years of Go, café.`;
  const full = job(1, { status: 'new', fit: undefined, mark: undefined, fitLine: undefined, action: undefined, wantsFor: undefined, desc, rawLocation: 'Toronto | Remote', city: 'Toronto', country: 'CA', salary: '150000 CAD/year', posted: '2026-03-01', warnings: ['not confirmed open'] });
  const h = old({ st: state({ jobs: jobs(full) }) });
  // the old state gets no hash of its own here, so both sides make it
  const before = h.run([OLD_J, 'review', 'show', url(1)]);
  const was = JSON.parse(fs.readFileSync(JSON.parse(before.stdout).file, 'utf8')).jobs[0];
  h.put('state.json', state({ jobs: jobs(full) }));
  h.move();
  h.must('read', '--person', h.file({ role: 'Backend Engineer', roleWords: ['platform'], remote: true, freelance: null, places: ['Toronto'] }));
  const is = JSON.parse(fs.readFileSync(h.must('read', '--file', h.file([url(1)])).file, 'utf8')).jobs[0];
  assert.ok(is.text.join(' ').endsWith('café.'));
  assert.equal(JSON.stringify({ ...is, rev: null }), JSON.stringify({ ...was, rev: null }));
});

// ---- a session of the earlier version is still open after the update ----
const STAND_IN = path.join(BUILD, 'skills/everjobs-thin/scripts/jobs.mjs');
const going = (h) => { h.move(); assert.equal(h.check().ok, true); h.write({ send: 'on my own' }); return h.ready('a'); };
const inWork = (h, touchedAt = now(), more = {}) => h.put('state.json', state({ batch: { mode: 'attended', opener: '/old', openedAt: AT, touchedAt }, ...more }));

test('every command of the earlier version gets one refusal at its old path and changes nothing', () => {
  const h = old({ st: state({ jobs: jobs(job(1)) }) });
  h.move();
  const all = () => JSON.stringify([h.old(), h.state()]);
  const was = all();
  for (const args of [['batch', 'open'], ['apply', 'next', '--all'], ['may-submit', url(1), 'x'], ['submitted', url(1)], ['approve', url(1)], ['email', 'next'], ['money', 'pick', 'sources'], ['profile', 'set', '{}'], ['start', 'status'], []]) {
    const r = h.run([STAND_IN, ...args]);
    const said = JSON.parse(r.stdout);
    assert.deepEqual([r.status, said.ok, said.why], [4, false, 'updated'], args.join(' '));
    assert.match(said.error, /send nothing.*start a new session/s);
  }
  const watch = h.run([STAND_IN, 'watch']);
  assert.deepEqual([watch.status, watch.stdout.startsWith('stop: ')], [0, true]);
  assert.equal(all(), was);
});

test('nothing goes out while the earlier version has applications in work', () => {
  const h = going(old());
  inWork(h);
  assert.equal(h.start('a').why, 'older_batch');
  assert.match(h.must('next').waits, /before the update/);
  assert.deepEqual(h.must('next').jobs, []);
  assert.match(h.must('status').waits, /before the update/);
  inWork(h, new Date(Date.now() - 119 * 60000).toISOString());
  assert.equal(h.start('a').why, 'older_batch');
  inWork(h, new Date(Date.now() - 121 * 60000).toISOString());
  assert.equal(h.start('a').ok, true, 'two hours with no step: it is dead');
});

test('a form that is being filled gets no ok once the earlier version has applications in work', () => {
  const h = going(old());
  const step = h.start('a');
  assert.equal(step.ok, true);
  inWork(h);
  const c = h.j('check', step.step, h.file(seen(FIELDS)), '--tab', 't1', '--url', step.url);
  assert.deepEqual([c.ok, c.why, c.over], [false, 'older_batch', true]);
  assert.equal(fs.existsSync(path.join(h.thin, 'sent')) && fs.readdirSync(path.join(h.thin, 'sent')).length > 0, false);
  h.put('state.json', state());
  assert.equal(h.start('a').ok, true, 'the job waits and is not lost');
});

test('what the earlier version sent or had in work at its end gets no second form', () => {
  const h = old({ st: state({ jobs: jobs(job(1), job(2), job(3)) }) });
  inWork(h, now(), { jobs: jobs(job(1), job(2), job(3)) });
  h.move();
  assert.equal(h.check().ok, true); h.write({ send: 'on my own' });
  h.put('state.json', state({ batch: null, jobs: jobs(job(1, { status: 'submitted', send: { step: 's', at: now(), outcome: 'sent' } }), job(2, { status: 'apply_ready', inFlight: { at: now() } }), job(3)) }));
  assert.deepEqual([1, 2].map((n) => h.start(url(n)).why), ['sent', 'unknown']);
  assert.notEqual(h.start(url(3)).why, 'older_batch');
});

test('an old state that cannot be read holds for two hours after its last change', () => {
  const h = going(old());
  h.put('state.json', '{"batch":');
  assert.equal(h.start('a').why, 'older_batch');
  const past = new Date(Date.now() - 3 * 3600000);
  fs.utimesSync(path.join(h.dir, 'state.json'), past, past);
  assert.equal(h.start('a').ok, true);
});

test('a job that the person sent alone is told to them while the earlier version is at work', () => {
  const h = going(old());
  inWork(h);
  assert.match(h.must('result', 'a', 'sent', '--person', 'I sent it').tell, /close that session/);
});

// ---- nobody comes over as "on my own" ----
test('a setup that sent alone lands on show you first, with or without limits, and one sentence after the move turns it on', () => {
  const all = { ...PROFILE, autoAllow: ['terms', 'answers'] };
  const limits = [all, { ...PROFILE, autoAllow: undefined }, { ...PROFILE, autoAllow: [] }, { ...PROFILE, autoAllow: ['terms'] }, { ...PROFILE, autoAllow: ['answers'] }, { ...PROFILE, applyMode: 'auto_write' }, { ...all, unattended: { minScore: 90, excludeLevels: ['senior'], hosts: ['greenhouse'] } }];
  for (const profile of limits) {
    const h = old({ profile });
    h.move();
    const { widest } = h.must('older');
    assert.equal(widest.send, 'show you first', JSON.stringify(profile.autoAllow));
    assert.match(widest.alone, /^Before, I could send on my own\. Among the limits were: only a job that clearly fits/);
    assert.equal(h.check({ send: 'on my own' }).why, 'wider');
    assert.match(h.check({ send: widest.send }).note.why.join(), /until you tell me/);
    h.ready('a', { mark: 'possible' });
    assert.equal(h.start('a').why, 'needs_yes');
    h.write({ send: 'on my own' });
    assert.equal(h.start('a').ok, true, 'their sentence, as for a new person');
  }
  const asked = old({ profile: { ...PROFILE, applyMode: 'attended' } });
  asked.move();
  assert.deepEqual([asked.must('older').widest.why, asked.must('older').widest.alone], [[], null]);
});

test('the note names the old limits from the old files, and claims nothing about the document', () => {
  const note = (setup) => { const h = old(setup); h.move(); return h.check({ send: h.must('older').widest.send }).note.why.join(' '); };
  const limits = note({ profile: { ...PROFILE, autoAllow: undefined, unattended: { minScore: 90, excludeLevels: ['senior'], hosts: ['greenhouse'], emailMinScore: 95 } } });
  for (const said of [/never one marked "possible"/, /only from a score of 90/, /no job at the level senior/, /only forms on greenhouse/, /emails only from a score of 95/, /legal terms to agree to was shown to you first/, /answer that I wrote was shown to you first/, /only as far as your document says them, so please look: \/.*how-i-apply\.md/]) assert.match(limits, said);
  assert.doesNotMatch(limits, /are now lines/);
  assert.doesNotMatch(note({}), /score|level|forms on|shown to you first/);
  const YES = { unattended: { at: AT }, dryRun: { records: [], confirmedAt: AT } };
  assert.match(note({ st: state({ consent: { ...YES, dryRun: { records: [], confirmedAt: null } } }) }), /the first form was never confirmed, so no form went out that way/);
  assert.match(note({ st: state({ consent: YES, sendPause: { at: AT } }) }), /Sending is paused$/);
  assert.equal(note({ rules: [{ effect: 'fill_only', value: true, words: 'w' }] }), '');
  assert.doesNotMatch(note({ profile: { ...PROFILE, unattended: { hosts: ['*'] } } }), /only forms on/);
  assert.match(note({ st: state({ money: { features: ['writing'] } }) }), /paid writing was on, and it no longer exists/);
  const paused = old();
  paused.move();
  assert.match(paused.check({ send: 'paused' }).note.why.join(), /Sending is paused$/, 'as the document says it');
});

test('open_only never becomes a way that fills without a yes, and --done takes only a way that the old setup had', () => {
  const fill = [{ effect: 'fill_only', value: true, words: 'w' }];
  for (const [applyMode, rules, send] of [['open_only', [], 'show you first'], ['open_only', fill, 'show you first'], ['attended', [], 'show you first'], ['attended', fill, 'you press submit'], ['fill_only', [], 'you press submit']]) {
    const h = old({ profile: { ...PROFILE, applyMode }, rules });
    h.move();
    assert.equal(h.must('older').widest.send, send, applyMode);
    for (const other of ['show you first', 'you press submit', 'on my own'].filter((x) => x !== send)) assert.equal(h.check({ send: other }).why, 'wider', `${applyMode} ${other}`);
    assert.equal(h.check({ send }).ok, true);
  }
});

test('the old contacts and events come with J older, so nobody is written to twice', () => {
  const h = old({ st: state({ contacts: { a: [{ name: 'Ada Example', draft: 'Hello' }] }, events: { items: { e: { name: 'Meetup' } } } }) });
  h.move();
  const r = h.must('older');
  assert.deepEqual([r.contacts.a[0].name, r.events.e.name], ['Ada Example', 'Meetup']);
});

test('an old session with no usable time of its last step counts from the last change of its file', () => {
  for (const touchedAt of [undefined, 'x', '2999-01-01T00:00:00Z']) {
    const h = going(old());
    h.put('state.json', state({ batch: { mode: 'attended', opener: '/old', openedAt: AT, touchedAt } }));
    assert.equal(h.start('a').why, 'older_batch', String(touchedAt));
    assert.match(h.must('status').waits, /close that session now/);
    const past = new Date(Date.now() - 3 * 3600000);
    fs.utimesSync(path.join(h.dir, 'state.json'), past, past);
    assert.equal(h.start('a').ok, true, String(touchedAt));
  }
});
