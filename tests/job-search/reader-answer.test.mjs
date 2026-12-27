import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const questions = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
const J = (...a) => runJobs(home, a, { offline: true });
const dir = path.join(home, '.tenjin-skills', 'job-search');
const PROFILE = { applyMode: 'auto_no_new', search: { role: 'backend engineer' }, places: ['Toronto', 'San Francisco', 'New York'] };
// A person with this note, and one job that was read under it.
const start = (note, over = {}, profile = PROFILE) => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(profile));
  say(note);
  const j = mkJob({ status: 'reviewed', fit: 60, mark: 'possible', ...over });
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.jobs[j.key] = j; });
  return j;
};
const say = (note) => { const f = path.join(home, 'note.txt'); fs.writeFileSync(f, note); assert.equal(J('prefs', 'set', '--file', f, '--wants', 'changed').code, 0); };
const show = (key) => { const r = J('review', 'show', key); assert.equal(r.code, 0, r.stdout); return r.json.jobs[0].rev; };
const answer = (key, rev, over) => J('ops', JSON.stringify([{ op: 'rank', key, rev, fit: 88, line: 'matches', action: 'send', ...over }]));
const job = (key) => store.loadState().jobs[key];
const due = (key) => J('work').json.items.some((i) => i.key === key && i.reason === 'review_due');

for (const first of ['old', 'new']) {
  test(`two reads of one job are out and the ${first} one replies first: only the read of the current note counts`, () => {
    const j = start('Apply automatically in Toronto.');
    say('Apply automatically in Toronto and Ottawa.');
    const old = show(j.key);
    say('Apply automatically in Toronto and Ottawa. Show me Series A applications before you send them.');
    const now = show(j.key);
    const replies = [() => answer(j.key, old, { line: 'old read' }), () => answer(j.key, now, { line: 'new read' })];
    for (const reply of first === 'old' ? replies : replies.reverse()) reply();
    assert.equal(job(j.key).fitLine, 'new read');
    assert.equal(due(j.key), false);
  });
}

test('one read is out while the note changes: its reply leaves the job due', () => {
  const j = start('Apply automatically in Toronto.');
  say('Apply automatically in Toronto and Ottawa.');
  const old = show(j.key);
  say('Apply automatically in Toronto and Ottawa. Show me Series A applications before you send them.');
  answer(j.key, old, {});
  assert.equal(due(j.key), true);
});

test('words that changed after the last read was given out: nothing of the old reply lands, so a job they now want is not buried', () => {
  const j = start('No gambling.', { status: 'new', fit: undefined, mark: undefined });
  const old = show(j.key);
  say('Include gambling.');
  const late = { op: 'rank', key: j.key, fit: 85, line: 'gambling', action: 'skip' };
  for (const rank of [{ ...late, rev: old }, late]) {
    const r = J('ops', JSON.stringify([rank, { op: 'warn', key: j.key, warning: 'gambling', hold: true }, { op: 'transition', key: j.key, to: 'skipped', reason: 'gambling' }]));
    assert.deepEqual(r.json.superseded, [j.key]);
    assert.deepEqual([job(j.key).status, store.holdsOf(job(j.key))], ['new', []]);
    assert.equal(J('work').json.judgeWaits, 1, 'it still waits for the reader');
  }
  assert.equal(answer(j.key, show(j.key), {}).code, 0);
  assert.deepEqual([job(j.key).status, job(j.key).action], ['reviewed', 'send']);
});

test('a new job goes where the answer says, not where its score says: a stretch they asked for stays, a strong match they refused goes', () => {
  const put = (over) => { const j = start('Include reasonable stretches. No gambling.', { status: 'new', fit: undefined, mark: undefined }); assert.equal(answer(j.key, show(j.key), over).code, 0); return job(j.key); };
  const stretch = put({ fit: 45, action: 'send', line: 'two levels up, they want stretches' });
  assert.deepEqual([stretch.status, stretch.action, stretch.fitLine], ['reviewed', 'send', 'two levels up, they want stretches']);
  const refused = put({ fit: 92, action: 'skip', line: 'company: gambling' });
  assert.deepEqual([refused.status, refused.skipReason], ['skipped', 'company: gambling']);
  const placed = put({ action: 'prepare', office: 'San Francisco' });
  assert.equal(placed.office, 'San Francisco');
  say('Include reasonable stretches.');
  assert.equal(JSON.parse(fs.readFileSync(J('review', 'show', placed.key).json.file, 'utf8')).jobs[0].officeLastTime, 'San Francisco', 'the next read sees the office this one named');
});

test('an answer with no action, no reason, or an action the reader cannot give saves nothing', () => {
  const j = start('Backend roles.');
  say('Backend roles in Toronto.');
  const rev = show(j.key);
  for (const over of [{ action: undefined }, { action: null }, { action: 'send', line: ' ' }, { action: 'apply' }, { action: 'send', office: 7 }]) assert.notEqual(answer(j.key, rev, over).code, 0, JSON.stringify(over));
  assert.equal(job(j.key).action, undefined);
  assert.equal(due(j.key), true);
});

const status = (key) => { J('work'); return job(key).status; };

test('only a job whose form they want is written up: one that is only shown, or read under older words, stays in the list', () => {
  const read = (action, more = {}) => { const j = start('Backend roles.'); say('Prepare SF, just show me NYC.'); assert.equal(answer(j.key, show(j.key), { action, ...more }).code, 0); return j.key; };
  assert.equal(status(read('prepare')), 'shortlisted');
  assert.equal(status(read('show', { fit: 95 })), 'reviewed');
  const changed = read('prepare');
  say('Just show me SF and NYC.');
  assert.equal(status(changed), 'reviewed', 'the old answer starts no form');
  assert.equal(answer(changed, show(changed), { action: 'show' }).code, 0);
  assert.equal(status(changed), 'reviewed');
});

// A filled form that waits in sending automatically, and whether `J apply next --unattended` hands it out.
const filledForm = async (mode = 'auto_no_new') => {
  const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const batch = await import('../../skills/everjobs-start/scripts/lib/batch.mjs');
  const profile = { ...PROFILE, applyMode: mode, eeoText: 'Decline every voluntary demographic question (test placeholder).', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' } };
  const j = start('Apply automatically.', { status: 'apply_ready', fit: 92, mark: 'fit', action: 'send', sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [] } }, profile);
  store.updateState((s) => { ap.recordConsent(s, profile, Date.now()); s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date().toISOString() }; });
  // Asked in a round that a person started and in one the watcher woke: the two always agree.
  const goes = () => {
    const [chat, away] = ['attended', 'unattended'].map((turn) => {
      batch.openBatch({ mode: turn, uploadPath: null });
      const { handout } = J('apply', 'next', ...(turn === 'unattended' ? ['--unattended'] : [])).json;
      batch.closeBatch();
      store.updateState((s) => { s.jobs[j.key].inFlight = null; });
      return Boolean(handout && handout.submit);
    });
    assert.equal(chat, away, 'the same decision in the chat and away');
    return away;
  };
  return { key: j.key, goes };
};

test('a filled form goes out on its own only when the reader says send, whatever the score, and goes again once the exception is taken back', async () => {
  const form = await filledForm();
  const goes = (note, action) => {
    say(note);
    assert.equal(answer(form.key, show(form.key), { fit: 92, action, line: `${action} it` }).code === 0, action !== undefined);
    return form.goes();
  };
  assert.equal(goes('Show me Series A applications before you send them.', 'prepare'), false);
  assert.equal(goes('Just show me Series A.', 'show'), false);
  assert.equal(goes('No Series A.', 'skip'), false);
  assert.equal(goes('Just show me jobs.', undefined), false, 'a strong score with no action is no decision');
  assert.equal(goes('Apply automatically, Series A too.', 'send'), true);
});

test('a yes sends the form as it is, in every mode and with nobody in the chat; a warning found after it asks again', async () => {
  for (const mode of ['attended', 'auto_no_new']) {
    const { key, goes } = await filledForm(mode);
    say('Show me every application before you send it.');
    assert.equal(answer(key, show(key), { action: 'prepare' }).code, 0);
    assert.equal(goes(), false, mode);
    J('ask', 'approval', '--key', key);
    assert.equal(J('approve', key).code, 0);
    assert.equal(goes(), true, mode);
    assert.equal(J('ops', JSON.stringify([{ op: 'warn', key, warning: 'asks for a fee', hold: true }])).code, 0);
    assert.equal(goes(), false, mode);
    assert.match(J('report').stdout, /asks for a fee/);
    assert.match(J('ask', 'approval', '--key', key).json.questions[0].question, /asks for a fee/);
    assert.equal(J('approve', key).code, 0);
    assert.equal(goes(), true, mode);
  }
});

test('a new scam sign in a read stops the yes, also on a job that had another warning; the same one read again after a note change does not', async () => {
  const { key, goes } = await filledForm();
  const read = (note, ...warnings) => { say(note); assert.equal(J('ops', JSON.stringify([{ op: 'rank', key, rev: show(key), fit: 88, line: 'matches', action: 'send' }, ...warnings.map((warning) => ({ op: 'warn', key, warning, hold: true }))])).code, 0); };
  const yes = () => { J('ask', 'approval', '--key', key); assert.equal(J('approve', key).code, 0); assert.equal(goes(), true); };
  read('Toronto.', 'posting not read');
  assert.equal(goes(), false);
  yes();
  read('Toronto and Ottawa.', 'posting not read');
  assert.equal(goes(), true);
  read('Toronto, Ottawa and Montreal.', 'asks for a fee');
  assert.equal(goes(), false);
  yes();
});

test('a scam sign that comes with a second answer of one read still stops the form, until the next answer', async () => {
  const { key, goes } = await filledForm();
  const rank = (rev, over = {}) => ({ op: 'rank', key, rev, fit: 88, line: 'matches', action: 'send', ...over });
  const scam = { op: 'warn', key, warning: 'asks for a fee', hold: true };
  say('Toronto.');
  const rev = show(key);
  assert.equal(J('ops', JSON.stringify([rank(rev)])).code, 0);
  assert.equal(goes(), true);
  assert.deepEqual(J('ops', JSON.stringify([rank(rev, { action: 'skip' }), scam])).json.ignored, [key]);
  assert.equal(goes(), false);
  say('Toronto and Ottawa.');
  assert.equal(J('ops', JSON.stringify([rank(show(key))])).code, 0);
  assert.equal(goes(), true, 'the next answer has no such sign');
});

test('a job with a warning is never in "Send all": it has its own page', async () => {
  const { key } = await filledForm('attended');
  const other = (n, over = {}) => mkJob({ ...job(key), key: `https://boards.greenhouse.io/beta/jobs/${n}`, company: `Beta ${n}`, ...over });
  const jobs = [...Array.from({ length: 5 }, (_, i) => other(i)), other(9, { warnings: ['asks for a fee'], holdWarnings: ['asks for a fee'] })];
  store.updateState((s) => { s.jobs = Object.fromEntries(jobs.map((j) => [j.key, j])); });
  const card = J('ask', 'approve').json;
  assert.deepEqual([card.keys.length, card.others.map((o) => o.company)], [5, ['Beta 9']]);
  assert.equal(J('approve', '--all').code, 0);
  assert.equal(store.loadState().approvals[jobs[5].key], undefined);
});

test('a yes stands through newer words, whatever the next read says and with no wait for it, until they take it back', async () => {
  for (const mode of ['attended', 'auto_no_new']) {
    const { key, goes } = await filledForm(mode);
    const yes = () => { J('ask', 'approval', '--key', key); assert.equal(J('approve', key).code, 0); };
    say('Show me every application before you send it.');
    assert.equal(answer(key, show(key), { action: 'prepare' }).code, 0);
    yes();
    for (const [note, action] of [['Show me every application first. No agencies.', 'prepare'], ['Just show me Toronto.', 'show'], ['No Toronto.', 'skip']]) {
      say(note);
      assert.equal(goes(), true, `${mode}: "${note}" is saved and not read yet`);
      assert.match(J('report').stdout, /approved, applying next/);
      assert.equal(answer(key, show(key), { action, line: 'Toronto' }).code, 0);
      const report = J('report').stdout;
      assert.match(report, /Planned to apply to \(1\)\n.*approved, applying next/, `${mode}: ${action}`);
      assert.doesNotMatch(report, /For you to look at/);
      assert.equal(goes(), true, `${mode}: ${action}`);
    }
    assert.equal(J('keep', key, '--ask-first').code, 0);
    assert.equal(goes(), false, `${mode}: "let me see it first" takes the yes back`);
    yes();
    assert.equal(goes(), true, mode);
    assert.equal(J('approve', key, '--withdraw').code, 0);
    assert.equal(goes(), false, mode);
  }
});

test('a yes is for the form as it was: once an answer on it changes, the newest answer decides again', async () => {
  const { key, goes } = await filledForm();
  say('Show me every application before you send it.');
  assert.equal(answer(key, show(key), { action: 'prepare' }).code, 0);
  J('ask', 'approval', '--key', key);
  assert.equal(J('approve', key).code, 0);
  assert.equal(goes(), true);
  store.updateState((s) => { s.jobs[key].sheet.hash = 'another-answer'; });
  assert.equal(goes(), false);
  say('Apply automatically.');
  assert.equal(answer(key, show(key), { action: 'send' }).code, 0);
  assert.equal(goes(), true);
});

test('taking it back stops a form that would go out on its own, one or all, also one still being written and when it is read again; a new yes sends it', async () => {
  for (const which of ['one', 'all', 'all while it is written']) {
    const { key, goes } = await filledForm();
    say('Apply automatically in Toronto.');
    assert.equal(answer(key, show(key), { action: 'send' }).code, 0);
    assert.equal(goes(), true);
    const status = (to) => store.updateState((s) => { s.jobs[key].status = to; });
    if (which.endsWith('written')) status('shortlisted');
    assert.equal(J('approve', which === 'one' ? key : '--all', '--withdraw').code, 0);
    status('apply_ready');
    assert.equal(goes(), false, which);
    say('Apply automatically in Toronto and Ottawa.');
    assert.equal(answer(key, show(key), { action: 'send' }).code, 0);
    assert.equal(goes(), false, which);
    J('ask', 'approval', '--key', key);
    assert.equal(J('approve', key).code, 0);
    assert.equal(goes(), true, which);
  }
});

test('a yes taken back stays taken back, also when they only wanted to see the job and a later read of the posting says send', async () => {
  const { key, goes } = await filledForm();
  say('Just show me jobs in New York.');
  assert.equal(answer(key, show(key), { action: 'show', line: 'New York' }).code, 0);
  J('ask', 'approval', '--key', key);
  assert.equal(J('approve', key).code, 0);
  assert.equal(J('approve', key, '--withdraw').code, 0);
  store.updateState((s) => { s.jobs[key].hash = 'moved'; });
  assert.equal(answer(key, show(key), { action: 'send', line: 'now in Toronto' }).code, 0);
  assert.equal(goes(), false);
});

test('they turn on sending automatically: a yes from before goes out, a pick of a job they would look at first is asked about, and neither leaves the plan', async () => {
  for (const said of ['yes', 'pick']) {
    const { key, goes } = await filledForm('attended');
    say('Backend roles.');
    assert.equal(answer(key, show(key), { fit: 60, action: 'prepare' }).code, 0);
    // the yes as an older version saved it: with no `kept`
    if (said === 'yes') { J('ask', 'approval', '--key', key); assert.equal(J('approve', key).code, 0); store.updateState((s) => { delete s.jobs[key].kept; }); } else assert.equal(J('keep', key).code, 0);
    const file = path.join(dir, 'profile.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), applyMode: 'auto_no_new' }));
    assert.equal(goes(), said === 'yes', `${said}: not read again yet`);
    assert.equal(answer(key, show(key), { fit: 60, action: 'show', line: 'a small doubt' }).code, 0);
    assert.equal(goes(), said === 'yes', said);
    assert.match(J('report').stdout, said === 'yes' ? /approved, applying next/ : /waiting for your yes/);
    store.updateState((s) => { if (said === 'yes') delete s.jobs[key].kept; });
    say('Backend roles, remote first.');
    assert.equal(J('ops', JSON.stringify([{ op: 'warn', key, warning: 'asks for a fee', hold: true }, { op: 'rank', key, rev: show(key), fit: 60, line: 'a fee', action: 'skip' }])).code, 0);
    assert.match(J('report').stdout, /asks for a fee.*waiting for your yes/, 'a new hold asks again, and the job stays in the plan');
  }
});



test('a job they only want to see: the report names it once with its reason and link, and a form that was ready is not asked about; "go after this one" brings it back', async () => {
  const { key, goes } = await filledForm();
  say('Just show me jobs in New York.');
  assert.equal(answer(key, show(key), { action: 'show', line: 'New York: you only want to see it' }).code, 0);
  const first = J('report').stdout;
  assert.match(first, /For you to look at \(1\)\n- .*New York: you only want to see it \| https/);
  assert.doesNotMatch(first, /Need your yes|waiting for your yes|Planned to apply to \([1-9]/);
  assert.deepEqual(J('ask', 'approve').json.pages || [], []);
  assert.match(J('report').stdout, /1 more from earlier is still in your list/, 'named once');
  assert.match(J('report', '--all').stdout, /For you to look at \(1\)\n- .*New York/, 'the full report names it again');
  assert.equal(J('keep', key).code, 0);
  assert.equal(goes(), false);
  const kept = J('report').stdout;
  assert.match(kept, /Planned to apply to \(1\)\n.*waiting for your yes/);
  assert.doesNotMatch(kept, /For you to look at/);
});

test('a form they submit themselves is not filled for a job they only want to see, and one that is filled is not listed again', async () => {
  const batch = await import('../../skills/everjobs-start/scripts/lib/batch.mjs');
  const { key } = await filledForm('fill_only');
  const fills = (action) => {
    say(`${action} it`);
    assert.equal(answer(key, show(key), { action, line: 'Toronto' }).code, 0);
    batch.openBatch({ mode: 'attended', uploadPath: null });
    const { handout } = J('apply', 'next').json;
    batch.closeBatch();
    store.updateState((s) => { s.jobs[key].inFlight = null; });
    return Boolean(handout);
  };
  assert.deepEqual([fills('prepare'), fills('show')], [true, false]);
  assert.match(J('report').stdout, /For you to look at/);
  store.updateState((s) => { s.jobs[key].fillReady = { at: new Date().toISOString() }; });
  assert.doesNotMatch(J('report').stdout, /For you to look at|still in your list/);
});

test('a pick means "I want this job": it never drops off by itself, and goes out with no yes only while the newest answer is send', async () => {
  const { key, goes } = await filledForm();
  assert.equal(J('keep', key).code, 0);
  assert.equal(goes(), true);
  for (const action of ['prepare', 'show', 'skip', 'send']) {
    say(`Toronto. ${action}`);
    assert.equal(goes(), false, `${action}: read again first`);
    assert.equal(answer(key, show(key), { action, line: 'company: agency' }).code, 0);
    assert.equal(goes(), action === 'send', action);
    assert.match(J('report').stdout, action === 'send' ? /Planned to apply to \(1\)\n.*applying next/ : /Planned to apply to \(1\)\n.*waiting for your yes/, action);
    if (action !== 'send') assert.match(JSON.stringify(J('ask', 'approval', '--key', key).json), /company: agency/, 'the card gives the reason');
  }
});

test('"let me see it first" about one job holds it through every later answer, until their yes', async () => {
  const { key, goes } = await filledForm();
  assert.equal(J('keep', key, '--ask-first').code, 0);
  assert.equal(goes(), false);
  assert.equal(J('keep', key).code, 0);
  say('Apply automatically in Toronto.');
  assert.equal(answer(key, show(key), { action: 'send' }).code, 0);
  assert.equal(goes(), false);
  J('ask', 'approval', '--key', key);
  assert.equal(J('approve', key).code, 0);
  assert.equal(goes(), true);
});

test('a yes and a pick saved by an older version: the yes stands, the pick follows the first read', async () => {
  for (const [said, put] of [['yes', (s, j) => { s.approvals[j.key] = { sheetHash: 'h' }; }], ['pick', (s, j) => { j.kept = true; }]]) {
    const { key, goes } = await filledForm();
    store.updateState((s) => { Object.assign(s.jobs[key], { action: undefined, wantsFor: 'older' }); put(s, s.jobs[key]); });
    assert.equal(goes(), said === 'yes', `${said}: not read yet`);
    for (const action of ['prepare', 'send']) {
      say(`Toronto. ${action}`);
      assert.equal(answer(key, show(key), { action, line: 'Toronto' }).code, 0);
      assert.equal(goes(), said === 'yes' || action === 'send', `${said}: ${action}`);
    }
  }
});

test('new words name the jobs that have a yes and have not gone out, and take back none of them', async () => {
  const { key, goes } = await filledForm();
  const told = (note) => { const f = path.join(home, 'note.txt'); fs.writeFileSync(f, note); return (J('prefs', 'set', '--file', f, '--wants', 'changed').json.yes || []).map((j) => j.key); };
  assert.deepEqual(told('No startups.'), []);
  answer(key, show(key), { action: 'send' });
  J('ask', 'approval', '--key', key);
  assert.equal(J('approve', key).code, 0);
  assert.deepEqual([told('Remote only.'), goes()], [[key], true]);
  store.updateState((s) => { s.jobs[key].status = 'submitted'; });
  assert.deepEqual(told('Remote only, no startups.'), [], 'it went out');
});

test('a warning from the live page holds the form through every later read, also when a reader used the same words; a reader\'s own hold ends with its next answer', async () => {
  const warn = (key, warning) => ({ op: 'warn', key, warning, hold: true });
  const page = (key) => assert.equal(J('ops', JSON.stringify([warn(key, 'Application fee requested')])).code, 0);
  const reader = (key, warning) => { const rank = { op: 'rank', key, rev: show(key), fit: 92, line: 'matches', action: 'send' }; for (const w of [null, warning]) assert.equal(J('ops', JSON.stringify([warn(key, w || warning), rank])).code, 0); };
  const cases = [
    ['the page, then the reader in the same words', (k) => { page(k); reader(k, 'Application fee requested'); }, false],
    ['the reader, then the page in the same words', (k) => { reader(k, 'Application fee requested'); page(k); }, false],
    ['the page, then the reader in other words', (k) => { page(k); reader(k, 'Possible fee in posting'); }, false],
    ['the reader alone', (k) => reader(k, 'Series A: they want to see it'), true],
  ];
  for (const [name, arrive, goesAfter] of cases) {
    const { key, goes } = await filledForm();
    say('Apply automatically in Toronto. Show me Series A applications before you send them.');
    arrive(key);
    assert.equal(goes(), false, name);
    say('Apply automatically in Toronto and Ottawa.');
    assert.equal(answer(key, show(key), { fit: 92 }).code, 0);
    assert.equal(goes(), goesAfter, `${name}: after the next read`);
  }
});

test('an exception that is added and then taken back: each edit asks for a new answer, and the last one stands', () => {
  const j = start('Apply automatically in Toronto.');
  for (const [note, action] of [['Apply automatically in Toronto and Ottawa.', 'send'], ['Apply automatically in Toronto and Ottawa. Show me Series A applications before you send them.', 'prepare'], ['Apply automatically in Toronto and Ottawa.', 'send']]) {
    say(note);
    assert.equal(due(j.key), true, note);
    assert.equal(answer(j.key, show(j.key), { action }).code, 0);
    assert.deepEqual([due(j.key), job(j.key).action], [false, action], note);
  }
});

test('a hold ends with the words it was for: a fresh read replaces the holds of the read before it, and sees only the ones that are not a reader\'s', () => {
  const hold = (key, warning) => ({ op: 'warn', key, warning, hold: true });
  const read = (key, ...holds) => { const r = J('review', 'show', key).json; J('ops', JSON.stringify([...holds.slice(1).map((w) => hold(key, w)), { op: 'rank', key, rev: r.jobs[0].rev, fit: 88, line: 'matches', action: 'send' }, ...holds.slice(0, 1).map((w) => hold(key, w))])); return JSON.parse(fs.readFileSync(r.file, 'utf8')).jobs[0].warnings; };
  const j = start('Backend roles.', { warnings: ['not confirmed open'] });
  say('Show me Series A applications before you send them.');
  read(j.key, 'Series A: they want to see it', 'recruiter post');
  assert.deepEqual(store.holdsOf(job(j.key)).toSorted(), ['Series A: they want to see it', 'recruiter post']);
  J('ops', JSON.stringify([hold(j.key, 'the page asks for a fee')])); // the parent, from the live form page
  say('Apply automatically in Toronto.');
  assert.deepEqual(read(j.key, 'recruiter post'), ['not confirmed open', 'the page asks for a fee']);
  assert.deepEqual(store.holdsOf(job(j.key)).toSorted(), ['recruiter post', 'the page asks for a fee']);
  // the person sees each one once, in the report and with the question for their yes, also when the reader repeats the page's
  say('Apply automatically in Toronto and Ottawa.');
  read(j.key, 'the page asks for a fee', 'recruiter post');
  const times = (text, w) => text.split(w).length - 1;
  const { application } = questions.approvalQuestions(job(j.key));
  for (const w of ['not confirmed open', 'the page asks for a fee', 'recruiter post']) assert.deepEqual([times(J('report').stdout, w), application.filter((l) => l.includes(w)).length], [1, 1], w);
});

test('the jobs on hand for the number they asked for: one to see counts in the period that found it; one that is stopped, left alone or not for them does not', async () => {
  const ss = await import('../../skills/everjobs-start/scripts/lib/searchstate.mjs');
  const onHand = (over) => { const j = start('Backend roles.', { fit: 90, mark: 'fit', action: 'send', ...over }); return ss.fitWaiting({ ...store.loadState(), jobs: { [j.key]: job(j.key) } }, PROFILE); };
  for (const action of ['send', 'prepare', 'show']) assert.equal(onHand({ action }), 1, action);
  const before = { firstSeen: new Date(Date.now() - 40 * 86400000).toISOString() }; // found in an earlier period
  assert.deepEqual(['send', 'prepare', 'show'].map((action) => onHand({ action, ...before })), [1, 1, 0]);
  for (const over of [{ parked: { reasons: ['captcha'] } }, { left: { reason: 'nothing_new' } }, { action: 'skip' }]) assert.equal(onHand(over), 0, JSON.stringify(over));
});

test('20 jobs on hand meet a need of 20, whatever their answer, and the round is still offered', () => {
  const seed = (counts) => {
    start('Just show me 20 strong matches.', {}, { ...PROFILE, applyMode: 'attended' });
    const jobs = Object.entries(counts).flatMap(([action, n]) => Array.from({ length: n }, (_, i) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${action}${i}`, company: `${action}${i}`, status: 'reviewed', fit: 92, mark: 'fit', action })));
    store.updateState((s) => { s.jobs = Object.fromEntries(jobs.map((j) => [j.key, j])); });
    const { number, need } = J('search', 'facts').json.need;
    return { number, need, listed: J('work').json.items.some((i) => i.reason === 'search_due') };
  };
  assert.deepEqual(seed({ show: 20 }), { number: 20, need: 0, listed: true });
  assert.deepEqual(seed({ prepare: 20 }), { number: 20, need: 0, listed: true });
  assert.deepEqual(seed({ show: 8, prepare: 2, send: 6 }), { number: 20, need: 4, listed: true });
  assert.deepEqual(seed({ prepare: 14, send: 10 }), { number: 20, need: 0, listed: true });
});

test('a person who only wants to find jobs gets the list with links, and a picked job only opens its page: no form and no question', () => {
  const profile = { ...PROFILE, applyMode: 'open_only' };
  const url = 'https://boards.greenhouse.io/acme/jobs/7';
  const employerPosting = { url, system: 'greenhouse', token: 'acme', jobId: '7', source: 'apply_link', confidence: 'exact', checkedAt: new Date().toISOString() };
  // the form was written up before the update, with a question still open
  const sheet = { hash: 'h', passed: false, fields: [], unanswered: [{ id: 'q1', label: 'Do you have a security clearance?', ask: true, why: 'not known' }] };
  const j = start('Backend roles.', { key: url, url, employerPosting, status: 'prepared', fit: 92, mark: 'fit', sheet }, profile);
  say('Backend roles in Toronto.');
  const items = () => J('work').json.items.filter((i) => i.key === j.key).map((i) => i.reason);
  assert.deepEqual(items(), ['review_due'], 'after an update no page opens before the new read');
  const asked = () => /security clearance/.test(J('ask', 'facts').stdout);
  assert.equal(answer(j.key, show(j.key), { action: 'show', line: 'Go and Postgres, Toronto' }).code, 0);
  assert.deepEqual([items(), asked()], [[], false]);
  const report = J('report').stdout;
  assert.match(report, /For you to look at \(1\)\n- .*Go and Postgres, Toronto \| https/);
  assert.doesNotMatch(report, /go after|your yes|security clearance/);
  assert.equal(J('keep', j.key).code, 0);
  assert.deepEqual([items(), asked()], [['open_ready'], false], 'only its page to open, also with an old form that has a question open');
  // a job with no form yet: the pick opens its page, and nothing starts one
  const fresh = start('Backend roles.', { key: url, url, employerPosting, status: 'new', fit: undefined, mark: undefined }, profile);
  answer(fresh.key, show(fresh.key), { action: 'send' });
  assert.deepEqual(items(), [], 'a strong match too waits for the pick');
  assert.match(J('report').stdout, /For you to look at \(1\)/);
  J('keep', fresh.key);
  assert.deepEqual([items(), job(fresh.key).status, job(fresh.key).sheet], [['open_ready'], 'reviewed', undefined]);
});

test('the first search of a person who only wants to find jobs ends with the whole list, not with a pick, and a job they applied to themselves is recorded', () => {
  const j = start('Backend roles.', {}, { search: PROFILE.search, places: PROFILE.places });
  assert.match(J('start', 'record', '--mode', 'open_only').json.next, /There is no pick/);
  say('Backend roles in Toronto.');
  assert.equal(answer(j.key, show(j.key), { action: 'show', line: 'Go, Toronto' }).code, 0);
  assert.match(J('report').stdout, /For you to look at \(1\)\n- .*Go, Toronto \| https/);
  assert.equal(J('submitted', j.key).code, 0);
  assert.equal(job(j.key).status, 'submitted');
  for (const full of [[], ['--all']]) assert.doesNotMatch(J('report', ...full).stdout, /still in your list|Go, Toronto \| https/);
});

test('a job their words now refuse is in no pick, and brings no paid contact search and no email; a job that is only shown takes no place of a form', async () => {
  const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
  const sets = await import('../../skills/everjobs-start/scripts/lib/sets.mjs');
  const { candidates } = await import('../../skills/everjobs-start/scripts/lib/email.mjs');
  const picked = (action) => {
    const j = mkJob({ status: 'shortlisted', fit: 92, mark: 'fit', action });
    const s = { ...store.emptyState(), jobs: { [j.key]: j }, contactsPlan: { on: true }, money: { answer: 'pick', features: ['contacts'] } };
    const [slot, found] = [sets.holdsSlot(s, j, PROFILE), work.weeklyContacts(s, { rules: [], lessons: [] }).length];
    s.contacts[j.key] = [{ name: 'Lee', channel: 'email', email: 'lee@acme.test', emailFromPost: true, intro: { channel: 'email', subject: 's', text: 't' } }];
    j.status = 'reviewed';
    return [slot, found, candidates(s).length, work.pickList(s).length];
  };
  assert.deepEqual([picked('send'), picked('show'), picked('skip')], [[true, 1, 1, 1], [false, 1, 1, 1], [false, 0, 0, 0]]);
});

test('the reader is told how the person applies, and only a change that matters to its answer has the jobs read again', () => {
  const j = start('Backend roles.', {}, { ...PROFILE, applyMode: 'attended' });
  say('Backend roles in Toronto.');
  assert.equal(answer(j.key, show(j.key), { action: 'prepare' }).code, 0);
  for (const [mode, again] of [['fill_only', false], ['open_only', true]]) {
    assert.equal(J('start', 'record', '--mode', mode).code, 0);
    assert.equal(due(j.key), again, mode);
  }
});

test('a round that the parent ends with no search is over for its period only, and leaves the last search where it was', async () => {
  const { buildWorkList } = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
  const profile = { ...PROFILE, applyMode: 'attended' };
  const day = 86400000;
  const last = new Date(Date.now() - 9 * day).toISOString();
  for (const tenjin of [true, false]) {
    start('Just show me 20 strong matches.', {}, profile);
    const jobs = Array.from({ length: 20 }, (_, i) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i}`, company: `Co${i}`, status: 'reviewed', fit: 92, mark: 'fit', action: 'show' }));
    store.updateState((s) => {
      s.jobs = Object.fromEntries(jobs.map((j) => [j.key, j]));
      s.routed = { ...s.routed, lastSearchAt: last };
      if (tenjin) s.money = { answer: 'pick', features: ['sources'] };
      else s.held = [{ reason: 'tenjin_missing', detail: 'missing' }];
    });
    const offered = (now) => buildWorkList(store.loadState(), { rules: [], lessons: [] }, now, profile).items.find((i) => i.reason === 'search_due')?.title;
    const noon = (days) => new Date(Date.now() + days * day).setHours(12, 0, 0, 0);
    const title = tenjin ? 'Plan the search round' : 'Daily free search';
    assert.equal(offered(noon(0)), title);
    assert.equal(J('search', 'round', '--done').code, 0);
    assert.deepEqual([offered(noon(0)), offered(noon(1))], [undefined, title]);
    assert.equal(store.loadState().routed.lastSearchAt, last, 'a later search still looks at the days nobody searched');
    J('hn', '--words', 'go');
    J('search', 'round', '--done');
    assert.notEqual(store.loadState().routed.lastSearchAt, last, 'a round that searched moves it');
  }
});
