import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { JOBS, idOf, mkJob, noReferrals, partId, runJobs, tmpHome, writerReads, writerSays } from './helpers/env.mjs';

// The writer call: code prints one prompt for the session's writer, takes its result once and checks it against what that prompt asked. A person
// who had the removed paid writer on keeps everything but the outside model.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const money = await import(`${S}money.mjs`);
const notes = await import(`${S}notes.mjs`);
const prep = await import(`${S}prepare.mjs`);
const J = (...a) => runJobs(home, a);
const profile = { facts: { first_name: 'Ada', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', frequency: 'daily', search: { role: 'engineer', place: 'Berlin' } };
const text = (label, extra = {}) => ({ label, required: true, type: 'input_text', ...extra });
const QS = [text('First name'), text('Why this team?', { type: 'textarea', maxLength: 300 })];
const GONE = 'Better writing is no longer a paid extra';

// A round with one sheet that needs writing: the writer maps and writes in one call.
async function round(i = 1, over = {}) {
  const j = mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${700 + i}`, status: 'shortlisted', questions: QS, form: { 'first name': { is: 'first_name', from: 'ask' } }, ...over });
  store.updateState((s) => { s.jobs[j.key] = j; });
  await prep.prepareInCode({ fetch: null, profile });
  return j;
}
const fresh = async (extra = {}) => {
  store.updateState((s) => { for (const k of ['money', 'contactsPlan', 'writing', 'roundParts', 'upkeepStamp', 'upkeepSaid', 'tenjinSetup']) delete s[k]; Object.assign(s, store.emptyState(), { tenjin: { status: 'ready', balanceCents: 500 }, notesSeen: notes.LATEST_NOTE }, extra); });
  noReferrals();
  J('profile', 'set', JSON.stringify(profile));
  return round(1);
};
// The state an older version left for a person who had the paid writer on.
const hadWriter = (features, extra = {}) => ({ money: { answer: 'pick', features }, writing: { rounds: [{ at: new Date().toISOString(), writer: 'neon', cents: 24, fallback: 'parse', reported: false }] }, paidCalls: [{ need: 'writing', cents: 24, n: 1, at: new Date().toISOString() }], ...extra });
const result = (j, name = 'round.json') => {
  const file = path.join(home, name);
  fs.writeFileSync(file, JSON.stringify(writerSays({ [j.key]: { 'Why this team?': [null, 'I like compilers.'] } })));
  return file;
};

test('approved examples and profile facts reach the writer, and unapproved examples do not', async () => {
  const j = await fresh();
  const fact = 'I owned the importer and added a preview before the final write.';
  const sample = 'Why spend a morning untangling something that could take five minutes?';
  J('fact', 'set', 'importer', fact);
  const review = J('writing', 'sample', 'add', '--text', sample).json;
  try {
    const before = J('write-prompt', '--round').json;
    assert.ok(!writerReads(before).includes(sample));
    assert.match(before.askWritingSample, /sample preview/);
    assert.equal(J('writing', 'sample', 'approve', '--hash', review.hash).code, 0);
    const after = J('write-prompt', '--round').json;
    assert.equal(after.writer, 'opus');
    for (const t of [sample, fact, j.key]) assert.ok(writerReads(after).replace(/\s+/g, '').includes(t.replace(/\s+/g, '')), t);
    assert.equal(after.askWritingSample, undefined);
    assert.equal(J('writing', 'sample', 'skip').code, 0);
    assert.ok(!writerReads(J('write-prompt', '--round').json).includes(sample));
  } finally { J('writing', 'sample', 'remove'); }
});

test('a text longer than the form takes goes back to the person without losing a valid answer', async () => {
  const first = await fresh();
  const second = await round(2);
  const prompt = J('write-prompt', '--round').json;
  const field = 'Why this team?';
  const file = path.join(home, 'two-results.json');
  fs.writeFileSync(file, JSON.stringify(writerSays({ [first.key]: { [field]: [null, 'x'.repeat(5000)] }, [second.key]: { [field]: [null, 'I built an import preview.'] } })));
  const r = J('write-result', '--round', '--result', file, '--part-id', prompt.id);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.rejectedDrafts[0].job, first.key);
  assert.match(r.json.rejectedDrafts[0].takes, /at most \d+ characters/);
  const state = store.loadState();
  assert.deepEqual(state.jobs[first.key].form[idOf(state.jobs[first.key], field)], { from: 'ask' });
  assert.equal(state.jobs[first.key].sheet.passed, false);
  assert.deepEqual(state.jobs[second.key].form[idOf(state.jobs[second.key], field)], { from: 'wrote', answer: 'I built an import preview.' });
  assert.deepEqual(state.paidCalls, [], 'the session\'s writer costs nothing here');
});

test('a refused answer saves nothing, the same command with an answer that reads saves the part once, and a replay changes nothing', async () => {
  const job = await fresh();
  const first = J('write-prompt', '--round').json.id;
  const second = J('write-prompt', '--round').json.id;
  const bad = path.join(home, 'unread.txt');
  fs.writeFileSync(bad, 'I cannot answer this.');
  assert.notEqual(J('write-result', '--round', '--result', bad, '--part-id', first).code, 0);
  assert.deepEqual([store.loadState().jobs[job.key].needsWriting, store.loadState().held], [true, []]);
  const good = result(job);
  assert.equal(J('write-result', '--round', '--result', good, '--part-id', first).code, 0);
  assert.equal(J('write-result', '--round', '--result', good, '--part-id', first).json.alreadySaved, true);
  assert.equal(J('write-result', '--round', '--result', bad, '--part-id', first).json.alreadySaved, true);
  assert.equal(store.loadState().roundParts.issued.find((p) => p.id === second).done, false, 'the other prompt stays open');
});

test('simultaneous hand-ins of the same part record the result and a late spend once', async (t) => {
  const job = await fresh();
  const { id } = J('write-prompt', '--round').json;
  const file = result(job, 'simultaneous.json');
  const barrier = fs.mkdtempSync(path.join(home, 'hand-in-'));
  t.after(() => fs.rmSync(barrier, { recursive: true, force: true }));
  const preload = path.join(barrier, 'barrier.mjs');
  // Both CLI processes read the result before either saves. This forces the old race without timing guesses.
  fs.writeFileSync(preload, `
    import fs from 'node:fs';
    import path from 'node:path';
    const read = fs.readFileSync;
    const pause = new Int32Array(new SharedArrayBuffer(4));
    fs.readFileSync = (file, ...args) => {
      if (file === ${JSON.stringify(file)}) {
        const barrier = ${JSON.stringify(barrier)};
        fs.writeFileSync(path.join(barrier, String(process.pid) + '.ready'), '');
        const by = Date.now() + 5000;
        while (fs.readdirSync(barrier).filter((entry) => entry.endsWith('.ready')).length < 2) {
          if (Date.now() > by) throw new Error('both results did not reach the barrier');
          Atomics.wait(pause, 0, 0, 5);
        }
      }
      return read(file, ...args);
    };
  `);
  const run = promisify(execFile);
  const args = ['--import', preload, JOBS, 'write-result', '--round', '--result', file, '--part-id', id, '--writer', 'neon', '--spent', '212000'];
  const results = await Promise.all([
    run(process.execPath, args, { timeout: 10000 }),
    run(process.execPath, args, { timeout: 10000 }),
  ]);
  const replies = results.map(({ stdout }) => JSON.parse(stdout));
  assert.equal(replies.filter(({ alreadySaved }) => alreadySaved).length, 1);
  const state = store.loadState();
  assert.equal(state.roundParts.issued.find((part) => part.id === id).done, true);
  assert.deepEqual(state.paidCalls.map(({ cents, n }) => [cents, n]), [[21.2, 1]]);
});

// ---- a person who had the paid writer on ------------------------------------------------------------------------------------------------
test('the saved pick is read with no error, the session writes, the person is told once, and what waits stays', async () => {
  const j = await fresh(hadWriter(['sources', 'writing']));
  const written = await round(2);
  J('write-result', '--round', '--result', result(written, 'w.json'), ...partId(home, { prompt: true }));
  store.updateState((s) => { s.money.features = ['sources', 'writing']; delete s.upkeepStamp; delete s.upkeepSaid; });
  const before = store.loadState().jobs[written.key];
  const first = J('write-prompt', '--round');
  assert.equal(first.code, 0, first.stdout);
  assert.equal(first.json.writer, 'opus');
  assert.ok(writerReads(first.json).includes(j.key));
  assert.equal(first.json.upkeep.notes.split(GONE).length, 2, 'the line is in the update notes');
  const s = store.loadState();
  assert.deepEqual(s.money.features, ['sources']);
  assert.deepEqual([s.jobs[written.key].form, s.jobs[written.key].sheet], [before.form, before.sheet], 'the written answers are untouched');
  assert.equal(J('notes', 'seen').code, 0);
  store.updateState((st) => { delete st.upkeepStamp; });
  assert.ok(!J('start', 'status').stdout.includes(GONE), 'told once');
  assert.ok(!J('report', '--all').stdout.includes('Opus wrote this round'), 'no line about the paid writer');
});

test('a payment that was under way for the paid writer alone is dropped with no line about it; one for another extra stays', async () => {
  const at = new Date(Date.now() - money.PAYMENT_WAIT_MS - 1000).toISOString();
  await fresh(hadWriter(['writing'], { tenjin: { status: 'unfunded', balanceCents: 0 }, tenjinSetup: { at } }));
  assert.equal(money.paymentUnfinished(store.loadState()), false);
  J('start', 'status');
  const s = store.loadState();
  assert.deepEqual([s.money.features, s.tenjinSetup], [[], null]);
  await fresh(hadWriter(['contacts', 'writing'], { tenjin: { status: 'unfunded', balanceCents: 0 }, tenjinSetup: { at } }));
  J('start', 'status');
  assert.deepEqual(store.loadState().tenjinSetup, { at });
});

test('a person who never had it on is told nothing', async () => {
  await fresh({ money: { answer: 'pick', features: ['sources'] } });
  assert.ok(!J('start', 'status').stdout.includes(GONE));
});

test('past writer spend stays in the 30-day sum, and an old limit record of one call prints no line', async () => {
  await fresh(hadWriter(['sources', 'writing'], { tenjin: { status: 'ready', balanceCents: 500 } }));
  J('start', 'status');
  store.updateState((s) => { s.money.limited = { budget: null, perCall: { from: 1, usd: 2 } }; });
  const s = store.loadState();
  assert.equal(money.spendCents(s, Date.now()).cents, 24);
  const lines = money.moneyLines(s, profile, { rules: [] }).lines;
  assert.match(lines.join('\n'), /Job Search used 24¢ in the last 30 days/);
  assert.doesNotMatch(lines.join('\n'), /limit held/);
  assert.equal(J('report', '--all').code, 0);
});

test('a paid call that was out at the update still saves its text and records what it cost, on every path', async () => {
  const j = await fresh(hadWriter(['writing'], { paidCalls: [] }));
  const flags = ['--writer', 'neon', '--spent', '240000'];
  const round1 = J('write-result', '--round', '--result', result(j), ...partId(home, { prompt: true }), ...flags);
  assert.equal(round1.code, 0, round1.stdout);
  assert.equal(store.loadState().jobs[j.key].needsWriting, false);
  const two = await round(2);
  const qf = path.join(home, 'qs.json');
  fs.writeFileSync(qf, JSON.stringify(QS));
  const one = J('write-result', two.key, '--questions', qf, '--result', result(two, 'one.json'), ...partId(home, { prompt: [two.key, '--questions', qf] }), ...flags);
  assert.equal(one.code, 0, one.stdout);
  store.updateState((s) => { s.contacts[j.key] = [{ name: 'Person A', title: 'CTO', sourceUrl: 'https://example.test/a', how: 'DM', cares: 'speed', channel: 'x' }]; s.leads = [{ key: 'https://example.test/post', url: 'https://example.test/post', status: 'new', company: 'Birch Labs' }]; });
  const intros = path.join(home, 'intros.json');
  fs.writeFileSync(intros, JSON.stringify({ 'Person A': { text: 'Hi, I built an import preview. Ada' } }));
  assert.equal(J('intros', 'save', j.key, '--result', intros, ...flags).code, 0);
  const leads = path.join(home, 'leads.json');
  fs.writeFileSync(leads, JSON.stringify({ 'https://example.test/post': { text: 'Hi, I built an import preview. Ada' } }));
  assert.equal(J('leads', 'save', '--result', leads, '--writer', 'opus', '--fallback', 'stopped', '--spent', '60000').code, 0);
  assert.deepEqual(store.loadState().paidCalls.map(({ need, cents, n }) => [need, cents, n]), [['writing', 78, 4]]);
});
