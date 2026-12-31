// The move of an older setup: J older, the check of the document that the model writes from it, and the gate until then. Invented old states.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { updateState } from '../../skills/everjobs-start/scripts/lib/store.mjs';
import { ANSWERS, FIELDS, J, seen, SKILL, within } from './helpers/env.mjs';
import { AT, job, jobs, now, old as setup, PROFILE, state, url, YES } from './helpers/older.mjs';
import { paceMs, wakeAt } from '../../skills/everjobs-start/scripts/lib/find.mjs';
import { parseBlock, perText } from '../../skills/everjobs-start/scripts/lib/block.mjs';
import { periodStart } from '../../skills/everjobs-start/scripts/lib/gates.mjs';
import { doc, home } from './helpers/env.mjs';

// Here the move is made by a command, as in a session.
const old = (o) => { const h = setup(o); return Object.assign(h, { move: () => h.must('status'), state: h.stored }); };

test('S44 no record of spending stops the move', () => {
  const h = old({ st: state({ money: { features: ['sources'] }, paidCalls: [{ need: 'contacts', cents: 'a few', at: now() }], search: { history: [{ paid: true, at: now(), input: { tool: 'x' } }] } }) });
  within(h.own, () => updateState((s) => { s.spend = [{ id: '1', at: now(), for: 'searches', usd: 0.5 }]; }));
  h.move();
  assert.equal(h.check({ paid: 'at most 4 USD a day on searches' }).ok, true);
  assert.equal(h.must('searches').paid, 'at most 4 USD a day on searches');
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

test('S45 an application the person brought into the earlier skill holds the same job at any age, also where two shared one link', () => {
  const at = new Date(Date.now() - 240 * 86400000).toISOString();
  const apply = 'https://acme.example/apply';
  const imported = (key, companyKey) => ({ key, companyKey, at, source: 'import', importId: 'imp-1' });
  const h = old({ st: state({ jobs: jobs(job(1, { key: apply, url: apply, company: 'Acme', title: 'Analyst' })), applications: [imported('import:x:0', 'brindle works|field analyst'), imported(apply, 'acme|designer'), imported(apply, 'acme|backend engineer')] }) });
  h.move();
  assert.equal(h.check().ok, true); h.write({ send: 'on my own' });
  for (const [key, company, title] of [['a', 'Brindle Works', 'Field Analyst'], ['b', 'Acme', 'Designer'], ['c', 'Acme', 'Backend Engineer']]) {
    h.ready(key, { company, title });
    assert.equal(h.start(key).why, 'needs_yes', title);
  }
  h.ready('d', { company: 'Brindle Works', title: 'Designer' });
  assert.equal(h.start('d').ok, true, 'another job there is free');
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
    for (const j of moved) assert.deepEqual([j.form, j.answers, j.ok], [undefined, undefined, undefined], 'the form is read and answered again');
    assert.deepEqual(moved.map((j) => Boolean(j.before.yes)), [true, false]);
    assert.doesNotMatch(JSON.stringify(r.answers), /maps that Acme|Beta builds/);
  });
}

test('J older prints the old settings as data, read anew each time', () => {
  const entry = (q, answer, more = {}) => ({ q, answer, how: 'typed', ...more });
  const h = old({
    note: 'No ad tech.',
    rules: [{ effect: 'note', words: 'small teams' }],
    lessons: [{ effect: 'note', text: 'holds', expires: '2999-01-01T00:00:00Z' }, { effect: 'note', text: 'ended', expires: '2000-01-01T00:00:00Z' }],
    answers: [entry('notice', 'Two weeks'), entry('level', 'Junior', { options: ['Junior', 'Senior'] }), entry('why us', 'A draft', { how: 'approved', source: url(1) }), entry('met before', 'No', { perJob: true, source: url(1) })],
    st: state({ money: { features: ['sources'] }, watcherEver: true, leads: [{}, {}], jobs: jobs(job(1, { status: 'submitted' }), job(2, { unknownSend: AT, status: 'apply_ready' })) }),
    files: { 'sent/bad.json': '{' },
  });
  fs.mkdirSync(path.join(h.own.TENJIN_SKILLS_DIR, 'writing'));
  fs.writeFileSync(path.join(h.own.TENJIN_SKILLS_DIR, 'writing/rules.md'), 'Short sentences.');
  const r = h.must('older');
  assert.equal(r.profile.resumeText, undefined);
  assert.deepEqual([r.profile.facts, r.profile.applyMode], [PROFILE.facts, 'auto_no_new']);
  assert.deepEqual([r.rules.length, r.lessons.map((l) => l.text), r.note], [1, ['holds'], 'No ad tech.']);
  assert.deepEqual(r.answers, [{ q: 'notice', answer: 'Two weeks' }, { q: 'level', answer: 'Junior', firstOption: true }, { q: 'met before', answer: 'No', perJob: true, givenFor: 'Company 1' }]);
  assert.deepEqual(r.writing, [path.join(h.own.TENJIN_SKILLS_DIR, 'writing/rules.md')]);
  assert.deepEqual(r.counts, { jobs: 2, sent: 1, mayHaveBeenSent: 1, waitingForms: 0, unreadableRecords: 1, unreadableFiles: [] });
  assert.deepEqual(r.notMoved, {});
  assert.deepEqual([r.widest.send, r.widest.paid], ['on my own', { on: ['searches'] }]);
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
  assert.equal(fs.existsSync(h.mine), false);
});

// Each case: the old setup, the lines that pass, and lines that are wider with the name of the line that the answer gives.
const NAMED = { profile: { ...PROFILE, unattended: { excludeCompanies: ['Salt and Pine, Inc.'] }, referrals: { globex: { company: 'Globex', status: 'pending' } } }, rules: [{ effect: 'exclude_company', value: { name: 'Initech', domains: ['initech.com'] }, words: 'w' }] };
const NEVER = 'Initech (initech.com), Salt & Pine Inc';
const CASES = [
  ['sent alone before', {}, [{ send: 'show you first' }, { send: 'you press submit' }, { send: 'paused' }, { most: '1 a day' }, { most: '1 a week' }], { Send: [{ send: 'on my own, emails too' }], Most: [{ most: 'no number' }, { most: '6 a day' }, { most: '1 an hour' }, { most: '6 a week' }, { most: '35 a week' }, { most: '20 now, then 5 a day' }] }],
  ['show you first', { profile: { ...PROFILE, applyMode: 'attended' } }, [{ send: 'show you first' }], { Send: [{ send: 'on my own' }] }],
  ['you press submit', { profile: { ...PROFILE, applyMode: 'fill_only' } }, [{ send: 'you press submit' }, { send: 'paused' }], { Send: [{ send: 'show you first' }, { send: 'on my own' }] }],
  ['paused', { st: state({ sendPause: { at: AT } }) }, [{ send: 'paused' }], { Send: [{ send: 'you press submit' }, { send: 'show you first' }] }],
  ['no number', { rules: [{ effect: 'period_max', value: 'none', words: 'w' }] }, [{ most: 'no number' }, { most: '99 an hour' }], {}],
  ['names', NAMED, [{ never: NEVER, ask: 'Globex (referral: pending)' }, { never: `${NEVER}, Globex` }, { never: 'initech.com, Initech (initech.com), Salt & Pine', ask: 'Globex (you wait for a referral)' }], { Never: [{ never: 'Salt & Pine Inc', ask: 'Globex (referral: pending)' }, { never: 'Initech, Salt & Pine Inc', ask: 'Globex (referral: pending)' }, { never: 'Initech (initech.com), Salt', ask: 'Globex (referral: pending)', text: 'Salt and Pine, Inc.' }, { never: 'Initech (initech.com)', ask: 'Globex (referral: pending), Salt & Pine Inc' }], 'Ask first': [{ never: NEVER }, { never: NEVER, ask: 'Globex' }, { never: NEVER, text: 'Globex' }] }],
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
      fs.rmSync(h.mine, { recursive: true, force: true });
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
  assert.match(h.check({ send: 'show you first' }).say, /"Never".*AG/);
  assert.equal(h.check({ send: 'on my own', text: 'Never apply to AG.' }).why, 'wider');
  assert.equal(h.check({ send: 'show you first', text: 'Never apply to AG.' }).ok, true);
});

test('J older --done: no document, a block that cannot be read, and one sentence for each wider line', () => {
  const h = old({ profile: { ...PROFILE, applyMode: 'attended' } });
  h.move();
  assert.equal(h.j('older', '--done').why, 'no_document');
  assert.equal(h.check({ send: 'as you like' }).why, 'block');
  assert.match(h.check({ send: 'on my own', most: 'no number' }).say, /"Send".*"Most"/);
  assert.equal(h.state().older.send, 'show you first');
});

test('the check also reads the old setup as it is now, and takes the stricter of both', () => {
  const h = old();
  h.move();
  h.put('profile.json', { ...PROFILE, applyMode: 'attended', unattended: { excludeCompanies: ['Initech'] } });
  h.put('rules.json', { rules: [{ effect: 'period_max', value: 2, words: 'two a day' }], lessons: [] });
  const { widest } = h.must('older');
  assert.deepEqual([widest.send, widest.most, widest.never], ['show you first', { n: 2, per: 'day' }, [{ name: 'Initech', sites: [] }]]);
  assert.match(h.check({ send: 'on my own', most: '5 a day' }).say, /"Send".*"Most".*2 a day.*"Never".*Initech/);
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
  assert.deepEqual(h.must('older').widest.askFirst, [{ name: 'Hooli', sites: ['hooli.com'], fill: true }]);
  assert.match(h.check({ ask: 'Hooli' }).say, /"Ask first".*hooli\.com/);
  assert.equal(h.check({ ask: 'Hooli (hooli.com, only fill)' }).ok, true);
});

test('the note tells that waiting forms keep their answers and their yes, and counts no form that went out', () => {
  const sheet = { hash: 'h', passed: true, fields: [] };
  const waiting = [job(1, { status: 'apply_ready', sheet }), job(2, { status: 'prepared', sheet, awaitingApproval: true, missingFacts: ['phone'] }), job(3, { status: 'prepared', sheet: { ...sheet, passed: false }, awaitingApproval: false }), job(5, { status: 'prepared', sheet, awaitingApproval: false })];
  const others = [job(4, { status: 'apply_ready', sheet, unknownSend: AT }), job(6, { status: 'submitted', sheet }), job(7, { status: 'skipped', sheet })]; // may be out, went out, left out
  const note = (st) => { const h = old({ st: state(st) }); h.move(); return h.check({}).note; };
  for (const [n, count] of [[0, 1], [1, 1], [2, 0]]) assert.equal(note({ jobs: jobs(waiting[n]) }).counts.waitingForms, count, `shape ${n}`);
  assert.equal(note({ jobs: jobs(job(8, { status: 'shortlisted' })), approvals: { [url(8)]: { sheetHash: 'h', at: AT } } }).counts.waitingForms, 1, 'their yes, with the form not made yet');
  const moved = note({ jobs: jobs(...waiting, ...others), approvals: Object.fromEntries([1, 5, 7].map((n) => [url(n), { sheetHash: 'h', at: AT }])) });
  assert.equal(moved.counts.waitingForms, 3, 'the finished one, the one that waits for a fact, and the one with their yes');
  assert.ok(moved.tell.some((t) => /waited for you: 3\b.*answers came over.*yes.*same answers/.test(t)), JSON.stringify(moved.tell));
  assert.ok(moved.tell.some((t) => /paid writer/.test(t)));
  assert.ok(!note({ jobs: jobs(job(3, { status: 'submitted' })) }).tell.some((t) => /waited/.test(t)));
});

test('a name with no letter or digit is dropped, and a bare legal form is told the way out', () => {
  const h = old({ profile: { ...PROFILE, unattended: { excludeCompanies: ['???', ' - ', 'AG'] } } });
  h.move();
  assert.deepEqual(h.must('older').widest.never.map((e) => e.name), ['AG']);
  assert.match(h.check({ send: 'on my own' }).say, /"AG".*below the block.*"show you first"/);
  assert.equal(h.check({ send: 'show you first', text: 'Never AG.' }).ok, true);
});

test('the note comes with --done, J told ends it, and a second --done changes nothing', () => {
  const h = old({ st: state({ jobs: jobs(job(1, { status: 'submitted' })), leads: [{}] }), profile: { ...PROFILE, applyMode: 'attended', resumePath: '/nowhere/resume.pdf' } });
  h.move();
  assert.equal(h.must('status').notes, undefined);
  assert.equal(h.check({}).ok, true);
  const [note, ...more] = h.must('status').notes;
  assert.equal(more.length, 0);
  assert.deepEqual([note.counts.jobs, note.counts.sent, note.notMoved.resume, note.why], [1, 1, 'missing', []]);
  assert.equal(h.must('older', '--done').older, 'done');
  const told = h.must('told', note.id); // closes the note, so it hands out all of it
  assert.deepEqual(told.note, note);
  assert.match(told.say, /asks them/);
  assert.equal(h.must('status').notes, undefined);
});

test('the note asks who can refer them, unless the document or their earlier answer has it', () => {
  const note = (profile, lines = {}) => { const h = old({ profile: { ...PROFILE, ...profile } }); h.move(); const r = h.check(lines); assert.equal(r.ok, true, JSON.stringify(r)); return h.must('told', r.note.id); };
  assert.match(note({}).note.ask, /refer/);
  for (const r of [note({ referralList: { answeredAt: AT, words: 'nobody' } }), note({}, { ask: 'Globex (Sam can refer me)' })]) assert.deepEqual([r.note.ask, /asks them/.test(r.say)], [undefined, false]);
});

test('while the gate stands, nothing is sent, with a yes in hand', () => {
  const h = old();
  // a job that already waits with the person's yes, in a setup of this version
  const aside = `${h.dir}.aside`;
  fs.renameSync(h.dir, aside);
  h.write({ send: 'on my own', most: '9 a day' }).ready('a');
  const { ref } = h.must('show', 'a').jobs[0];
  within(h.own, () => updateState((s) => { s.jobs.a.shown.at = AT; }));
  h.must('ok', ref, '--words', 'send it');
  fs.renameSync(aside, h.dir);
  // no J status yet: J start sees the older setup itself
  const r = h.start('a');
  assert.deepEqual([r.ok, r.why], [false, 'older_setup']);
  assert.match(r.say, /J older/);
  assert.equal(h.j('ok', ref, '--words', 'send it').jobs[0].why, 'older_setup');
  assert.match(h.must('next').send, /J older/);
  assert.equal(fs.existsSync(path.join(h.mine, 'sent')), false);
  assert.equal(h.j('older', '--done').why, 'wider'); // the document that the person already had gets the same check
  assert.equal(h.check({}).ok, true);
  h.write({ send: 'show you first' });
  assert.equal(h.start('a').ok, true);
});

test('a kept document gets the same check', () => {
  const h = old({ rules: [{ effect: 'exclude_company', value: 'Initech', words: 'w' }] });
  h.write({ send: 'on my own' });
  const mine = fs.readFileSync(h.document, 'utf8');
  h.move();
  assert.equal(fs.readFileSync(h.document, 'utf8'), mine);
  assert.match(h.j('older', '--done').say, /"Never".*Initech/);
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
    assert.equal(h.state().older.send, 'on my own', part);
    assert.equal(h.j('start', url(1), '--tab', 't').why, 'older_setup', part);
    h.move();
    assert.deepEqual(h.old(), before);
    const s = h.state();
    assert.deepEqual(Object.keys(s.jobs).sort(), [url(1), url(2), url(3)], part);
    assert.equal(h.must('sent').sends.length, 2, part);
    assert.equal(s.older.send, 'on my own', part);
  }
});

test('a later run, or two at once, never shut the gate again', async () => {
  const h = old();
  h.move();
  assert.equal(h.check().ok, true); h.write({ send: 'on my own' });
  h.move();
  fs.utimesSync(path.join(h.dir, 'state.json'), new Date(), new Date(Date.now() + 5000));
  const both = await Promise.all([1, 2].map(() => new Promise((resolve) => { const p = spawn(process.execPath, [J, 'status'], { env: h.own }); p.on('close', resolve); p.stdout.resume(); })));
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
  const lib = path.join(h.own.HOME, '.claude/skills/job-search/scripts/lib');
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(lib, 'move.mjs'), '// an older copy with other text\n');
  const s = h.move();
  assert.deepEqual([s.oldCopy.length, s.questions, s.halt], [1, [], undefined]);
});

// ---- a session of the earlier version is still open after the update ----
const going = (h) => { h.move(); assert.equal(h.check().ok, true); h.write({ send: 'on my own' }); return h.ready('a'); };
const inWork = (h, touchedAt = now(), more = {}) => h.put('state.json', state({ batch: { mode: 'attended', opener: '/old', openedAt: AT, touchedAt }, ...more }));

// An open session of the earlier version goes on by itself: its call is not run, and the answer carries the new instructions.
const takenOver = (r, args) => {
  const said = JSON.parse(r.stdout), what = args.join(' ');
  assert.deepEqual([r.status, said.ok, said.ran, said.why], [0, false, false, 'updated'], what);
  assert.ok(said.instructions.startsWith('# Job search') && said.instructions.includes(SKILL) && !said.instructions.includes('CLAUDE_SKILL_DIR'), what);
  assert.ok(said.instructionsNext.includes(`node ${J}`) && /was not run.*do not run it again/s.test(said.instructionsNext), what);
  assert.doesNotMatch(said.instructionsNext, /start a new session/);
  assert.ok(r.stdout.length < 28000, `${what}: ${r.stdout.length}`); // a longer print reaches a session only in part
};

test('every call of the earlier version gets the new instructions at its command file and changes nothing', () => {
  const h = old({ st: state({ jobs: jobs(job(1)) }) });
  h.move();
  const all = () => JSON.stringify([h.old(), h.state()]);
  const was = all();
  for (const args of [['batch', 'open'], ['apply', 'next', '--all'], ['may-submit', url(1), 'x'], ['submitted', url(1)], ['approve', url(1)], ['email', 'next'], ['money', 'pick', 'sources'], ['profile', 'set', '{}'], ['start', 'status'], ['start', 'record', '--mode', 'x'], ['resume'], ['resume', 'job', url(1), '--file', 'r.pdf'], ['leave', url(1), '--reason', 'duplicate'], ['boards', '--stats'], ['yc', 'roles'], ['referral', 'list'], ['work', '--commit']]) takenOver(h.run([J, ...args]), args);
  // An earlier copy that is still installed hands its calls over, also under a name that this version has too.
  for (const args of [['status'], ['list'], []]) takenOver(h.run([J, ...args], { JOB_SEARCH_HANDED_OVER: '/old' }), args);
  // The old watcher's output is read as one line.
  for (const env of [{}, { JOB_SEARCH_HANDED_OVER: '/old' }]) {
    const watch = h.run([J, 'watch'], env);
    assert.deepEqual([watch.status, watch.stdout.trim().split('\n').length], [0, 1]);
    assert.ok(watch.stdout.startsWith('updated: ') && watch.stdout.includes(path.join(SKILL, 'SKILL.md')) && watch.stdout.includes(`node ${J} status`), watch.stdout);
    assert.match(watch.stdout, /not start this watcher again/);
  }
  assert.equal(all(), was);
  // The same names in their new shapes are this version's.
  for (const args of [['resume', '--help'], ['start', 'a', '--tab', 't1'], ['leave', 'a', '--why', 'x']]) assert.notEqual(JSON.parse(h.run([J, ...args]).stdout).why, 'updated', args.join(' '));
});

test('a form that the open session submitted and could not record is recorded once and never sent again', () => {
  // Past its last check in a helper, past it with no word at all, and one that the person submits from a filled tab.
  const st = state({ jobs: jobs(job(1, { status: 'apply_ready', inFlight: { step: 'o1', at: now() }, mayAt: AT }), job(2, { status: 'apply_ready', mayAt: AT }), job(3, { status: 'apply_ready', fillReady: { at: AT } })) });
  const h = old({ st, profile: { ...PROFILE, applyMode: 'approve_each', autoAllow: [] } });
  takenOver(h.run([J, 'ops', '[{"op":"transition","to":"submitted"}]']), ['ops']);
  assert.equal(h.stored().moved, undefined, 'the answer itself moves nothing');
  const held = h.must('status').unknown;
  assert.deepEqual(held.map((x) => x.key).sort(), [url(1), url(2), url(3)]);
  const step = (key) => held.find((x) => x.key === key).step;
  assert.equal(h.must('result', step(url(1)), 'sent', '--words', 'Thank you for applying').halt, undefined, 'it had the earlier version\'s last check');
  h.must('result', url(2), 'sent', '--person', 'I sent it');
  assert.equal(h.j('result', url(2), 'sent', '--person', 'I sent it').why, 'recorded');
  h.must('status'); // the setup is moved once
  assert.deepEqual(h.log().map((x) => [x.key, x.outcome]).sort(), [[url(1), 'sent'], [url(2), 'sent'], [url(3), 'unknown']]);
  // Nothing goes out before the document is checked, and none of the three after it.
  assert.equal(h.start(url(1)).ok, false);
  assert.equal(h.ready('b').start('b').why, 'older_setup');
  assert.equal(h.check({ send: 'on my own' }).ok, false, 'no wider than the old setup');
  for (const n of [1, 2, 3]) assert.ok(['sent', 'unknown'].includes(h.why(h.job(n))), String(n));
});

test('a session of this version that guesses an old name, or asks help on one, gets the usual reply and the command that does it here', () => {
  const h = old();
  h.move();
  const all = () => JSON.stringify([h.old(), h.state()]);
  const was = all();
  for (const [args, use] of [[['answer', '--help'], 'answers'], [['help', 'answer'], 'answers'], [['answer'], 'answers'], [['answer', 'a', '-', '--wishes', 'w'], 'answers'], [['approve', '--help'], 'ok'], [['approve', 'a#0', '--words', 'send it'], 'ok'], [['submitted', 's', '--words', 'sent'], 'result'], [['search'], 'searches'], [['report'], 'sent'], [['batch', '--help'], null]]) {
    const said = JSON.parse(h.run([J, ...args]).stdout);
    assert.notEqual(said.why, 'updated', args.join(' '));
    if (use) assert.ok(said.say.includes(`\`J ${use}\``), `${args.join(' ')}: ${said.say}`);
  }
  assert.equal(all(), was);
});

test('nothing goes out while the earlier version has applications in work', () => {
  const h = going(old());
  inWork(h);
  assert.equal(h.start('a').why, 'older_batch');
  assert.ok(h.must('next').waits);
  assert.deepEqual(h.must('next').jobs, []);
  assert.ok(h.must('status').waits);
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
  assert.equal(fs.existsSync(path.join(h.mine, 'sent')) && fs.readdirSync(path.join(h.mine, 'sent')).length > 0, false);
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

// ---- sending alone goes on with the limits that the earlier version held in code ----
const sends = (h, lines = {}) => { const r = h.check({ send: 'on my own', ...lines }); assert.equal(r.ok, true, JSON.stringify(r)); return r.note.why.join(' '); };
test('a person who sent alone still does, and one who did not never does', () => {
  const h = old();
  h.move();
  assert.match(sends(h), /still send on my own/);
  h.ready('a');
  assert.equal(h.start('a').ok, true);
  for (const setup of [{ profile: { ...PROFILE, applyMode: 'attended' } }, { st: state({ consent: { unattended: null, dryRun: YES.dryRun } }) }, { st: state({ consent: { ...YES, dryRun: { records: [], confirmedAt: null } } }) }]) {
    const other = old(setup);
    other.move();
    assert.equal(other.check({ send: 'on my own' }).why, 'wider', JSON.stringify(setup));
  }
});

test('a form with legal terms, or with a text that the skill wrote, waits as it did before unless they had allowed it', () => {
  const [bare, given] = [FIELDS, ANSWERS].map((l) => l.filter((x) => x.id !== 'why')); // no text of the skill in them
  const LEGAL = [...bare, { id: 'terms', label: 'I agree to the terms', text: 'I agree to the terms of use.', type: 'checkbox', kind: 'legal', required: true }];
  const TICKED = [...given, { id: 'terms', kind: 'legal', by: 'agree', words: 'tick the terms' }];
  const TEXT = [...bare, { id: 'why', label: 'Why us?', type: 'textarea', kind: 'open', required: true }];
  const WRITTEN = [...given, { id: 'why', kind: 'open', by: 'written', value: 'The billing work is close to mine.' }];
  const QUOTED = [...given, { id: 'why', kind: 'open', by: 'words', words: 'I like small teams', value: 'I like small teams.' }];
  const LETTER = [...given, { id: 'why', kind: 'open', by: 'words', words: 'I like small teams', value: 'Small teams suit me, as I like them.' }];
  const starts = (autoAllow, line, fields, answers, send = 'on my own') => {
    const h = old({ profile: { ...PROFILE, autoAllow } });
    h.move();
    const text = 'Go work. tick the terms. I like small teams.';
    if (line) assert.match(h.check({ send: 'on my own', text }).say, /"Show first" does not name/);
    sends(h, { text, ...(line ? { extra: `Show first: ${line}` } : {}) });
    h.write({ send, text, ...(line ? { extra: `Show first: ${line}` } : {}) });
    h.ready('a', {}, fields, answers);
    const r = h.start('a');
    return r.ok ? 'goes' : r.reasons.join();
  };
  assert.match(starts(['answers'], 'legal boxes', LEGAL, TICKED), /legal terms/);
  assert.equal(starts(['terms'], 'written answers', LEGAL, TICKED), 'goes');
  assert.match(starts(['terms'], 'written answers', TEXT, WRITTEN), /that I wrote/);
  assert.match(starts(['terms'], 'written answers', TEXT, WRITTEN, 'on my own, emails too'), /that I wrote/);
  assert.match(starts(['terms'], 'written answers', TEXT, LETTER), /that I wrote/, 'their words made into another text');
  assert.equal(starts(['terms'], 'written answers', TEXT, QUOTED), 'goes');
  assert.equal(starts(['answers'], 'legal boxes', TEXT, WRITTEN), 'goes');
  assert.match(starts(undefined, 'legal boxes, written answers', TEXT, WRITTEN), /that I wrote/);
  for (const [fields, answers] of [[LEGAL, TICKED], [TEXT, WRITTEN]]) assert.equal(starts(['terms', 'answers'], null, fields, answers), 'goes');
  const both = old({ profile: { ...PROFILE, autoAllow: ['terms'] } });
  both.move();
  both.put('profile.json', { ...PROFILE, autoAllow: ['answers'] });
  assert.match(both.check({ send: 'on my own' }).say, /written answers, legal boxes/, 'what the move kept and what the old files say now');
});

test('their own limits from a still older setup have to stand in the document before anything goes out alone', () => {
  const h = old({ profile: { ...PROFILE, unattended: { minScore: 90, excludeLevels: ['Staff'], hosts: ['greenhouse'] } } });
  h.move();
  for (const send of ['on my own', 'paused']) assert.match(h.check({ send, text: 'Send only from a score of 90.' }).say, /Staff, greenhouse/);
  assert.match(sends(h, { text: 'Send alone only from a score of 90, no staff jobs, and only forms on Greenhouse. Show me the others.' }), /from a score of 90.*Staff.*greenhouse/);
  assert.equal(old({ profile: { ...PROFILE, unattended: { minScore: 0, hosts: ['*'] } } }).must('older').widest.limits.length, 0);
});

test('the note says how sending stands, what is shown first, and why it does not go on', () => {
  const note = (setup) => { const h = old(setup); h.move(); const w = h.must('older').widest; return h.check({ send: w.send, ...(w.showFirst.length ? { extra: `Show first: ${w.showFirst.join(', ')}` } : {}) }).note.why.join(' '); };
  const strict = note({ profile: { ...PROFILE, autoAllow: undefined } });
  for (const said of [/still send on my own/, /legal terms/, /answer that I wrote/]) assert.match(strict, said);
  assert.doesNotMatch(note({}), /legal terms|Your own limits|Emails/);
  const unconfirmed = note({ st: state({ consent: { ...YES, dryRun: { records: [], confirmedAt: null } } }) });
  assert.match(unconfirmed, /never confirmed.*show you each form/);
  assert.match(note({ profile: { ...PROFILE, unattended: { places: ['Berlin'] } } }), /not the ones of your search.*show you each form/);
  assert.match(note({ profile: { ...PROFILE, emailMinScore: 95 }, st: state({ consent: { ...YES, email: { at: AT } } }) }), /Emails.*95.*each one/);
  assert.match(note({ st: state({ consent: YES, sendPause: { at: AT } }) }), /paused/);
  assert.equal(note({ rules: [{ effect: 'fill_only', value: true, words: 'w' }] }), '');
  assert.equal(note({ profile: { ...PROFILE, applyMode: 'attended' } }), '');
  assert.notEqual(note({ st: state({ money: { features: ['writing'] } }) }), note({}), 'the note says that the writer is gone');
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
  assert.deepEqual([r.toWrite, r.notMoved.contacts, r.notMoved.events], [{ contacts: 1, events: 1 }, undefined, undefined], 'they are not counted as left behind');
});

test('an application brought into the earlier skill is taken back by their word, and stays so when that skill writes once more', () => {
  const st = state({ applications: [{ key: 'import:x:0', companyKey: 'brindle works|field analyst', at: AT, source: 'import' }], emails: { sent: { 'jobs@example.org': AT }, log: [{ to: 'jobs@example.org', how: 'sent' }] } });
  const h = old({ st });
  h.move();
  assert.equal(h.check().ok, true); h.write({ send: 'on my own' });
  h.ready('a', { company: 'Brindle Works', title: 'Field Analyst' });
  const sends = h.must('sent').sends;
  const mail = sends.find((s) => s.key === 'email:jobs@example.org');
  const { step } = sends.find((s) => s !== mail);
  assert.equal(h.j('result', mail.step, 'not_sent', '--person', 'I never applied there').ok, false, 'the earlier skill sent this email');
  assert.equal(h.must('sent', mail.step).sends[0].outcome, 'sent');
  assert.equal(h.j('result', step, 'not_sent', '--words', 'no').ok, false, 'only their word does it');
  h.must('result', step, 'not_sent', '--person', 'I never applied there');
  h.put('state.json', { ...st, touched: 1 });
  assert.equal(h.start('a').ok, true);
  assert.deepEqual(h.must('sent').sends.filter((s) => s.step === step).map((s) => s.outcome), ['not_sent']);
});

test('an old session with no usable time of its last step counts from the last change of its file', () => {
  for (const touchedAt of [undefined, 'x', '2999-01-01T00:00:00Z']) {
    const h = going(old());
    h.put('state.json', state({ batch: { mode: 'attended', opener: '/old', openedAt: AT, touchedAt } }));
    assert.equal(h.start('a').why, 'older_batch', String(touchedAt));
    assert.ok(h.must('status').waits);
    const past = new Date(Date.now() - 3 * 3600000);
    fs.utimesSync(path.join(h.dir, 'state.json'), past, past);
    assert.equal(h.start('a').ok, true, String(touchedAt));
  }
});

// A form that waited for the person's yes keeps its answers, and a yes that they gave still holds, as the earlier version did.
const sheetOf = (values) => ({ hash: 'h1', passed: true, fields: Object.entries(values).map(([label, value]) => ({ id: label.toLowerCase(), label, value, tag: 'fact', required: true })) });
const SHEET = { 'Full name': 'Robin Vale', Email: 'robin.vale@example.org', Resume: 'resume.pdf', 'Why do you want to work here?': 'I like small teams and developer tools.' };
function waitingForm({ yes, resume = true }) {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'r-')), 'resume.pdf');
  fs.writeFileSync(file, '%PDF invented');
  const h = setup({ profile: { ...PROFILE, applyMode: 'attended', ...(resume ? { resumeUploadPath: file } : {}) }, st: state({ jobs: jobs(job(1, { status: 'apply_ready', sheet: sheetOf(SHEET) })), approvals: yes ? { [url(1)]: { sheetHash: 'h1', at: AT } } : {} }) });
  h.must('status');
  assert.equal(h.check().ok, true);
  return h;
}
const make = (h, answers = ANSWERS) => {
  h.must('add', h.file([{ key: url(1), company: 'Company 1', title: 'Backend Engineer', url: url(1), desc: 'Company 1 hires for Go services.', fit: 90, mark: 'fit', line: 'x', action: 'send' }]));
  h.must('form', url(1), h.file(seen(FIELDS)), '--url', url(1));
  return h.must('answers', url(1), h.file(answers), '--wishes', h.must('show', url(1)).wishes);
};

test('a waiting form comes over with its answers for the writer', () => {
  const h = waitingForm({ yes: false });
  const [shown] = h.must('show', url(1), '--to-write').jobs;
  assert.deepEqual(shown.before.fields.map((f) => [f.label, f.value]), Object.entries(SHEET));
  assert.equal(make(h).next, 'yes');
});

test('a yes given before the update holds for the same answers', () => {
  const h = waitingForm({ yes: true });
  assert.equal(make(h).next !== 'yes', true);
  assert.equal(h.start(url(1)).ok, true);
});

test('a yes given before the update does not hold for another answer, and the difference is named', () => {
  const h = waitingForm({ yes: true });
  const r = make(h, ANSWERS.map((a) => (a.id === 'why' ? { ...a, value: 'Another reason entirely.' } : a)));
  assert.deepEqual([r.next, r.changedSinceYes], ['yes', ['Why do you want to work here?']]);
  assert.equal(h.start(url(1)).why, 'needs_yes');
});

test('a yes given before the update does not hold without its resume file, or after it was taken back', () => {
  const gone = waitingForm({ yes: true, resume: false });
  gone.must('resume', gone.file('%PDF another', 'pdf'), '--text', gone.file('Robin Vale\nrobin.vale@example.org', 'txt'));
  assert.equal(make(gone).next, 'yes');
  const h = waitingForm({ yes: true });
  make(h);
  h.must('ok', url(1), '--withdraw', '--words', 'Not this one yet');
  assert.equal(make(h).next, 'yes');
});

test('a reader that now says skip does not drop a form that waited', () => {
  const h = waitingForm({ yes: false });
  h.must('read', '--person', h.file({ role: 'Backend Engineer', roleWords: [], remote: true, freelance: null, places: [], facts: {} }));
  const call = h.must('read').calls.flat().find((c) => c.kind === 'slice');
  const [read] = h.must('read', '--file', call.file).jobs;
  h.must('score', h.file([{ op: 'rank', key: read.key, rev: read.rev, action: 'skip', fit: 40, line: 'x' }]));
  assert.equal(h.stored().jobs[url(1)].action, 'prepare');
});

// The hiring posts that waited for a message were a list of their own. They come over as jobs, and none is lost to a new read.
const lead = (n, more = {}) => ({ url: `hn:${n}`, key: `hn:${n}`, source: 'hn', channel: 'email', author: 'poster', email: `jobs${n}@hire${n}.example`, employer: `Hire ${n}`, role: 'Backend Engineer', place: 'Toronto', excerpt: `Hire ${n} is hiring.`, postText: `Hire ${n} is hiring a backend engineer. Write to jobs${n}@hire${n}.example.`, status: 'new', foundAt: AT, intro: null, joinedJob: null, ...more });
test('saved hiring posts come over, with their drafts, and can be emailed', () => {
  const intro = { channel: 'email', subject: 'Go work', text: 'Hi, I build billing services in Go.' };
  const h = old({ st: state({ leads: [lead(1, { intro }), lead(2, { employer: '', author: 'ada', status: 'new' }), lead(3, { status: 'not_interested' }), lead(4, { joinedJob: url(9) })] }) });
  h.move();
  const moved = h.state().jobs;
  assert.deepEqual(Object.keys(moved).sort(), ['hn:1', 'hn:2', 'hn:3']);
  assert.deepEqual([moved['hn:1'].company, moved['hn:1'].title, moved['hn:2'].company, Boolean(moved['hn:3'].left)], ['Hire 1', 'Backend Engineer', 'ada, employer not named', true]);
  const older = h.must('older');
  assert.deepEqual(older.leads.map((l) => [l.key, l.draft?.text]), [['hn:1', intro.text]]);
  const note = h.check({}).note;
  assert.ok(note.tell.some((t) => /hiring posts/.test(t)), JSON.stringify(note.tell));
  assert.equal(note.notMoved.leads, undefined);
  h.must('read', '--person', h.file({ role: 'Backend Engineer', roleWords: [], remote: true, freelance: null, places: [], facts: {} }));
  const call = h.must('read').calls.flat().find((c) => c.kind === 'slice');
  const jobs = h.must('read', '--file', call.file).jobs;
  h.must('score', h.file(jobs.map((j) => ({ op: 'rank', key: j.key, rev: j.rev, action: 'skip', fit: 20, line: 'x' }))));
  assert.deepEqual(['hn:1', 'hn:2'].map((k) => h.state().jobs[k].action), ['show', 'show']);
  h.must('next', 'hn:1'); // their pick, as for every job that is only shown
  assert.equal(h.must('form', 'hn:1', '--email', 'jobs1@hire1.example').ok, true);
});

// The earlier version searched by itself while a session was open. So does this one, at the same pace, with no question.
test('a search that ran by itself goes on at its pace', () => {
  const h = old({ st: state({ watcherEver: true }), profile: { ...PROFILE, frequency: 'twice_daily' } });
  h.move();
  assert.equal(h.must('older').wake, 'twice_daily');
  const note = h.check({}).note;
  assert.ok(note.tell.some((t) => /still runs by itself while a session is open/.test(t)), JSON.stringify(note.tell));
  assert.equal(note.notMoved.scheduledSearch, undefined);
  const never = old({ st: state({}) });
  never.move();
  assert.equal(never.must('older').wake, undefined);
});

test('J wake ends when the next search is due, and never at once', () => {
  const at = (ms) => new Date(ms).toISOString();
  const now = Date.parse('2026-12-28T12:00:00Z');
  assert.deepEqual([paceMs('daily'), paceMs('twice_daily'), paceMs('weekly'), paceMs('every_120m'), paceMs('6h'), paceMs('2d')], [86400000, 43200000, 604800000, 7200000, 21600000, 172800000]);
  for (const bad of ['', 'often', 'every_30m', '0h', '40d']) assert.equal(paceMs(bad), null, bad);
  assert.equal(wakeAt([{ at: at(now - 3600000) }, { at: at(now - 7200000) }], 86400000, now), now - 3600000 + 86400000);
  assert.equal(wakeAt([{ at: at(now - 2 * 86400000) }], 86400000, now), now + 900000);
  assert.equal(wakeAt([], 86400000, now), now + 900000);
  const h = old({ st: state({}) });
  assert.equal(h.j('wake', 'often').why, 'usage');
});

// Their number was for each round of their search. It comes over with the same period, and the windows start where they did.
test('a number for each period of days or hours comes over as that period', () => {
  const of = (frequency, value = 5) => { const h = old({ profile: { ...PROFILE, frequency }, rules: [{ effect: 'period_max', value, words: 'w' }] }); h.move(); return h.must('older').widest.most; };
  assert.deepEqual(['every_2880m', 'every_180m', 'twice_daily', 'daily', 'weekly', 'every_60m', 'every_90m'].map((f) => perText(of(f))), ['5 every 2 days', '5 every 3 hours', '5 every 12 hours', '5 a day', '5 a week', '5 an hour', '5 every 90 minutes']);
  // The first round's own number is for that round alone.
  assert.equal(perText(of('daily', { catchUp: 40, perRound: 3, at: AT })), '3 a day');
  assert.deepEqual(parseBlock(doc({ most: '5 every 2 days' })).most, { n: 5, per: 'day', every: 2 });
  for (const bad of ['5 every 0 days', '5 every 2 weeks', '5 every day']) assert.equal(parseBlock(doc({ most: bad })).ok, false, bad);
  // Windows of two whole days, counted from a Monday, as before.
  const at = (s) => Date.parse(`${s}T10:00:00`);
  const starts = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'].map((d) => periodStart(at(d), 'day', 2));
  assert.ok([2, 3].includes(new Set(starts).size));
  assert.ok(starts.every((s) => (s - starts[0]) % (2 * 86400000) === 0 || Math.abs((s - starts[0]) % (2 * 86400000)) === 3600000));
  assert.equal(new Date(periodStart(at('2026-12-28'), 'hour', 12)).getHours(), 0);
  const h = old({ profile: { ...PROFILE, frequency: 'every_2880m' }, rules: [{ effect: 'period_max', value: 5, words: 'w' }] });
  h.move();
  assert.equal(h.check({ send: 'on my own', most: '5 a day' }).why, 'wider');
  assert.equal(h.check({ send: 'on my own', most: '5 every 2 days' }).why, undefined);
});

// Where a job had a page on a job site, they applied there themselves, or were asked for each. The document keeps that, and sending goes on.
test('their choice for job site listings comes over, and sending on their own goes on', () => {
  const links = [{ site: 'LinkedIn', url: 'https://www.linkedin.com/jobs/view/1' }];
  for (const [where, line] of [['site', 'you apply'], ['linkedin', 'you apply'], ['ask', 'ask me']]) {
    const h = old({ profile: { ...PROFILE, apply: { where } } });
    h.move();
    const { widest } = h.must('older');
    assert.deepEqual([widest.send, widest.jobSites], ['on my own', line], where);
    assert.equal(h.check({ send: 'on my own', most: '5 a day' }).why, 'wider', where);
    if (line === 'you apply') assert.equal(h.check({ send: 'on my own', most: '5 a day', extra: 'Job site listings: ask me' }).why, 'wider');
    assert.equal(h.check({ send: 'on my own', most: '5 a day', extra: `Job site listings: ${line}` }).why, undefined);
  }
  const plain = old({ st: state({}) });
  plain.move();
  assert.equal(plain.must('older').widest.jobSites, undefined);
  for (const [line, why] of [['you apply', 'you_apply'], ['ask me', 'needs_yes'], [null, undefined]]) {
    const h = home({ document: doc({ send: 'on my own', ...(line ? { extra: `Job site listings: ${line}` } : {}) }) });
    h.ready('a', { siteLinks: links });
    assert.equal(h.start('a').why, why, String(line));
    if (why === 'needs_yes') assert.ok(h.start('a').reasons.some((r) => /job site/.test(r)));
    const listed = h.must('list').jobs.find((j) => j.key === 'a');
    assert.deepEqual(listed.siteLinks, line ? links : undefined);
  }
});

// A referral that they wait for holds the company's jobs, a near name too, and no "send it" lifts that. Only they can say that it is in.
test('a pending referral holds a near name, and no yes lifts it', () => {
  const h = home({ document: doc({ send: 'show you first', ask: 'Meta (referral: Sam, pending)' }) });
  h.ready('a', { company: 'Meta Platforms, Inc.' });
  h.ready('b', { company: 'Metabase' });
  assert.equal(h.start('a').why, 'referral');
  assert.equal(h.start('b').why, 'needs_yes');
  h.must('show', 'a');
  assert.equal(h.must('next').jobs.some((j) => j.key === 'a'), false);
  h.write(doc({ send: 'on my own' }));
  assert.equal(h.start('a').why, undefined);
  h.write(doc({ send: 'you press submit', ask: 'Meta (referral: Sam, pending)' }));
  assert.equal(h.start('a').why, 'out');
  const plain = home({ document: doc({ send: 'on my own', ask: 'Meta (a friend works there)' }) });
  plain.ready('a', { company: 'Meta' });
  assert.equal(plain.start('a').why, 'needs_yes'); // any other entry there: a yes lifts it
});

test('a pending referral comes over as one, and the note says nothing is gone but the paid writer', () => {
  const h = old({ profile: { ...PROFILE, referrals: { globex: { company: 'Globex', status: 'pending', referrer: 'Sam', askedAt: AT }, umbra: { company: 'Umbra', status: 'in' } } } });
  h.move();
  assert.deepEqual(h.must('older').widest.askFirst, [{ name: 'Globex', sites: [], referral: true }]);
  assert.equal(h.check({ send: 'on my own', ask: 'Globex' }).why, 'wider');
  const note = h.check({ send: 'on my own', ask: 'Globex (referral: Sam, pending)' }).note;
  assert.ok(note.tell.every((t) => !/referral/i.test(t)), JSON.stringify(note.tell));
  assert.ok(note.tell.some((t) => /paid writer/.test(t)));
});
