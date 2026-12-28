import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { JOBS, idOf, mkJob, noReferrals, partId, runJobs, tmpHome, writerReads } from './helpers/env.mjs';

// Better writing: with the feature on and Tenjin ready, the round's writer call goes through the Tenjin subagent tool's paid-writer door;
// otherwise, and on any failure, Opus writes it. The parent makes the calls; code prints them, takes the results and keeps the ledger.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const money = await import(`${S}money.mjs`);
const prices = await import(`${S}prices.mjs`);
const writing = await import(`${S}writing.mjs`);
const prep = await import(`${S}prepare.mjs`);
const J = (...a) => runJobs(home, a);
const profile = { facts: { first_name: 'Ada', email: 'ada@example.test' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', frequency: 'daily', search: { role: 'engineer', place: 'Berlin' } };
const text = (label, extra = {}) => ({ label, required: true, type: 'input_text', ...extra });
const QS = [text('First name'), text('Why this team?', { type: 'textarea', maxLength: 300 })];

// A round with one sheet that needs writing: the writer maps and writes in one call.
async function round(i = 1, over = {}) {
  const j = mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${700 + i}`, status: 'shortlisted', questions: QS, fieldMap: { 'first name': { source: 'first_name' } }, ...over });
  store.updateState((s) => { s.jobs[j.key] = j; });
  await prep.prepareInCode({ fetch: null, profile });
  return j;
}
const fresh = async (status, features, overrides = {}) => {
  store.updateState((s) => { for (const k of ['money', 'contactsPlan', 'writing', 'roundParts']) delete s[k]; Object.assign(s, store.emptyState(), { tenjin: { status, balanceCents: 500 }, ...(features ? { money: { answer: 'pick', features } } : {}) }); });
  noReferrals();
  J('profile', 'set', JSON.stringify(profile));
  return round(1, overrides);
};
const result = (j, name = 'round.json') => {
  const file = path.join(home, name);
  fs.writeFileSync(file, JSON.stringify({ map: { [j.key]: { 'Why this team?': 'none' } }, answers: { [j.key]: { 'Why this team?': 'I like compilers.' } } }));
  return file;
};

// The file breaks long lines, so the two routes are compared on their words.
const squeeze = (t) => t.replace(/\s+/g, '');

test('approved examples and profile facts reach both routes unchanged, and neither receives unapproved examples', async () => {
  const j = await fresh('ready', ['writing']);
  const fact = 'I owned the importer and added a preview before the final write.';
  const sample = 'Why spend a morning untangling something that could take five minutes?';
  J('fact', 'set', 'importer', fact);
  const review = J('writing', 'sample', 'add', '--text', sample).json;
  try {
    const before = J('write-prompt', '--round').json;
    assert.ok(!before.parts[0].prompt.includes(sample));
    assert.match(before.askWritingSample, /sample preview/);
    assert.equal(J('writing', 'sample', 'approve', '--hash', review.hash).code, 0);
    const neon = J('write-prompt', '--round').json;
    assert.equal(neon.writer, 'neon');
    assert.ok(neon.parts[0].prompt.includes(sample));
    assert.ok(neon.parts[0].prompt.includes(fact));
    assert.ok(neon.parts[0].prompt.includes(j.key));
    store.updateState((s) => { s.money.features = []; });
    const opus = J('write-prompt', '--round').json;
    assert.equal(opus.writer, 'opus');
    assert.equal(squeeze(writerReads(opus)), squeeze(neon.parts[0].prompt));
    assert.equal(opus.askWritingSample, undefined);
    assert.equal(opus.styleSummaryDue, undefined);
    assert.equal(J('writing', 'sample', 'skip').code, 0);
    assert.ok(!writerReads(J('write-prompt', '--round').json).includes(sample));
  } finally { J('writing', 'sample', 'remove'); }
});

test('a fabricated metric goes back to the person on both routes without losing a valid answer or hiding paid spend', async () => {
  for (const writer of ['opus', 'neon']) {
    const first = await fresh('ready', writer === 'neon' ? ['writing'] : []);
    const second = await round(2);
    const prompt = J('write-prompt', '--round').json;
    const field = 'Why this team?';
    const file = path.join(home, 'two-results.json');
    const map = { [first.key]: { [field]: 'none' }, [second.key]: { [field]: 'none' } };
    const answers = { [first.key]: { [field]: 'I cut processing costs by 83%.' }, [second.key]: { [field]: 'I built an import preview.' } };
    fs.writeFileSync(file, JSON.stringify({ map, answers }));
    const flags = ['--part-id', writer === 'neon' ? prompt.parts[0].id : prompt.id, ...(writer === 'neon' ? ['--spent', '180000'] : [])];
    const result = J('write-result', '--round', '--result', file, '--writer', writer, ...flags);
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.json.rejectedDrafts[0].job, first.key);
    assert.match(result.json.rejectedDrafts[0].problems[0], /number or unit/);
    const state = store.loadState();
    assert.equal(state.jobs[first.key].drafts[idOf(state.jobs[first.key], field)], null);
    assert.equal(state.jobs[first.key].sheet.passed, false);
    assert.equal(state.jobs[second.key].drafts[idOf(state.jobs[second.key], field)], answers[second.key][field]);
    assert.equal(state.writing.rounds[0].answers, 1);
    if (writer === 'neon') assert.equal(state.writing.rounds[0].cents, 18);
  }
});

test('a round that is too large splits by job into parts that each fit the limit, with no work lost or doubled', () => {
  const sheets = Array.from({ length: 130 }, (_, i) => ({ job: mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i}` }), fields: [], map: [] }));
  const leads = Array.from({ length: 9 }, (_, i) => ({ url: `https://x.test/${i}` }));
  const intros = Array.from({ length: 4 }, (_, i) => ({ job: mkJob({ key: `https://boards.greenhouse.io/acme/jobs/i${i}` }), contacts: [{ name: 'A' }, { name: 'B' }] }));
  const parts = writing.splitRound({ sheets, leads, intros });
  assert.ok(parts.length >= 3, 'about 40 applications fit one part');
  for (const p of parts) assert.ok(p.estimateCents <= writing.roundLimitCents(), `${p.estimateCents}`);
  assert.equal(parts.flatMap((p) => p.sheets).length, 130);
  assert.equal(parts.flatMap((p) => p.leads).length, 9);
  assert.equal(parts.flatMap((p) => p.intros).length, 4);
  assert.equal(new Set(parts.flatMap((p) => p.sheets.map((s) => s.job.key))).size, 130);
  // Three applications and an intro. Count the extra posting once per contact job.
  const job = mkJob({ desc: 'Ship the import tool. '.repeat(300) });
  const one = writing.splitRound({ sheets: sheets.slice(0, 3), intros: [{ job, contacts: [{ name: 'A' }] }] });
  assert.equal(one.length, 1);
  const extra = writing.promptExtraTokens();
  const context = Math.ceil(writing.posting(job).length / 4);
  assert.equal(one[0].estimateCents, prices.writerJobCents({ applications: 3, intros: 1, extraInTokens: extra + context }));
  assert.ok(one[0].estimateCents < 28 && one[0].estimateCents > 27);
  // Keep the old live measurements as a check on the historical fit, separately from the new prompt estimate.
  for (const [applications, intros, measured, spread] of [[5, 13, 50.6, 2], [2, 1, 26.5, 1]]) {
    const previous = prices.writerJobCents({ applications, intros, extraInTokens: 8400 });
    assert.ok(Math.abs(previous - measured) < spread);
    assert.ok(prices.writerJobCents({ applications, intros, extraInTokens: extra }) < previous);
  }
});

test('a paid writer result goes through J write-result as the Opus result does, and its spend is recorded', async () => {
  const j = await fresh('ready', ['writing']);
  J('write-prompt', '--round');
  const r = J('write-result', '--round', '--result', result(j), ...partId(home), '--writer', 'neon', '--spent', '240000');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.writer, 'neon');
  const s = store.loadState();
  assert.ok(s.jobs[j.key].drafts && s.jobs[j.key].drafts['Why this team?'] === 'I like compilers.' || s.jobs[j.key].sheet, 'the answer enters the sheet as an Opus answer does');
  assert.equal(s.jobs[j.key].needsWriting, false);
  const [entry] = s.writing.rounds;
  assert.deepEqual([entry.writer, entry.answers, entry.applications, entry.cents, entry.fallback], ['neon', 1, 1, 24, null]);
  assert.deepEqual(s.paidCalls.map((c) => [c.need, c.cents]), [['writing', 24]], 'the measured month reads it');
  // the same result as an Opus call goes through the same path
  const j2 = await round(2);
  const o = J('write-result', '--round', '--result', result(j2, 'o.json'), ...partId(home, { prompt: true }));
  assert.equal(o.json.writer, 'opus');
  assert.equal(store.loadState().writing.rounds[1].writer, 'opus');
});

test('each fallback cause gives the Opus round, one report line with its cause, no waiting job, and the spend of a stopped job', async () => {
  const causes = { not_ready: /Tenjin is not set up and funded yet/, refused: /Tenjin could not start the writer/, needs_approval: /a limit stopped the writer call/, stopped: /the writer stopped before it finished/, payment: /the Tenjin balance ran out/, parse: /the writer's answer could not be read/ };
  for (const [cause, re] of Object.entries(causes)) {
    const j = await fresh('ready', ['writing']);
    const r = J('write-result', '--round', '--result', result(j), ...partId(home, { prompt: true }), '--writer', 'opus', '--fallback', cause, ...(cause === 'stopped' ? ['--spent', '50000'] : []));
    assert.equal(r.code, 0, r.stdout);
    assert.deepEqual([r.json.writer, r.json.fallback], ['opus', cause]);
    const s = store.loadState();
    assert.equal(s.jobs[j.key].needsWriting, false, `${cause}: no job waits`);
    assert.equal(s.writing.rounds[0].fallback, cause);
    assert.equal(s.writing.rounds[0].cents, cause === 'stopped' ? 5 : null, 'money spent on a stopped job stays in the ledger');
    assert.deepEqual((s.paidCalls || []).map((c) => c.cents), cause === 'stopped' ? [5] : []);
    const lines = money.writingLines(s);
    assert.equal(lines.length, 1);
    assert.match(lines[0], re);
    // the report says it once
    const rep = J('report', '--all').stdout;
    assert.ok(rep.includes(lines[0]), `${cause}: the report line`);
    assert.equal(J('report', '--all').stdout.includes(lines[0]), false, 'once');
  }
  // a limit is named only when a limit stopped the call
  for (const cause of Object.keys(causes).filter((c) => c !== 'needs_approval')) assert.doesNotMatch(money.fallbackLine(cause), /limit/i, cause);
  assert.match(money.fallbackLine('needs_approval'), /limit/);
  assert.match(money.fallbackLine('weird'), /did not finish/);
});

// ---- review findings: a failed paid result, the live per-call limit, and no top-up with no paid feature on ---------------------------------
const limitStubCall = (call, balanceCents = 50000) => {
  const dir = path.join(home, '.local', 'bin');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tenjin'), `#!/bin/sh\ncase "$1" in --version) echo "9.9.9";; balance) echo '{"ok":true,"data":{"balance":{"atomic":"${balanceCents * 10000}","usd":"${balanceCents / 100}"}}}';; config) echo '{"ok":true,"data":{"value":{"atomic":"0","usd":"${call}"},"source":"file"}}';; install) echo '--fund <usd>';; *) exit 1;; esac\n`, { mode: 0o755 });
};
const dropLimitStub = () => fs.rmSync(path.join(home, '.local', 'bin', 'tenjin'), { force: true });

test('a paid result that is not JSON, or has no usable work, goes to Opus before any job changes state, on every path', async () => {
  const j = await fresh('ready', ['writing']);
  const qf = path.join(home, 'qs.json');
  fs.writeFileSync(qf, JSON.stringify(QS));
  const bad = path.join(home, 'bad2.json');
  for (const body of ['this is not json', '{"error":"the call failed"}', '{}']) {
    fs.writeFileSync(bad, body);
    // the single-job path: the job is not stopped and nothing is recorded
    const one = J('write-result', j.key, '--questions', qf, '--result', bad, '--writer', 'neon', '--spent', '244059');
    assert.equal(one.code, 4, body);
    assert.equal(one.json.fallback, 'parse');
    assert.match(one.json.next, /--writer opus --fallback parse --spent 244059/, 'the settled spend is carried into the Opus retry');
    const st = store.loadState();
    assert.equal(st.jobs[j.key].status, 'shortlisted', `${body}: the job is not stopped`);
    assert.equal(st.jobs[j.key].needsWriting, true);
    assert.deepEqual(st.held.filter((h) => h.reason === 'stopped'), []);
    // the round path: an error object or an empty result is not a success with zero work
    const round = J('write-result', '--round', '--result', bad, ...partId(home, { prompt: true }), '--writer', 'neon', '--spent', '244059');
    assert.equal(round.code, 4, body);
    assert.equal(round.json.fallback, 'parse');
    assert.equal((store.loadState().writing || { rounds: [] }).rounds.length, 0, 'not counted as a success');
    // intros and leads
    assert.equal(J('intros', 'save', j.key, '--result', bad, '--writer', 'neon', '--spent', '244059').code, 4);
    assert.equal(J('leads', 'save', '--result', bad, '--writer', 'neon', '--spent', '244059').code, 4);
  }
  // the Opus retry records the carried spend once, and the job then moves on
  const good = result(j, 'good2.json');
  const retry = J('write-result', '--round', '--result', good, ...partId(home), '--writer', 'opus', '--fallback', 'parse', '--spent', '244059');
  assert.equal(retry.code, 0, retry.stdout);
  const s = store.loadState();
  assert.deepEqual([s.writing.rounds[0].writer, s.writing.rounds[0].fallback, s.writing.rounds[0].cents], ['opus', 'parse', 24.4059]);
  assert.deepEqual(s.paidCalls.map((c) => c.cents), [24.4059], 'the spend is in the record exactly once');
});

test('parts are sized from the live per-call limit: work that cannot fit one part goes straight to Opus, and a limit the person kept is never changed', async () => {
  await fresh('ready', ['writing']);
  limitStubCall(1);
  assert.equal(J('write-prompt', '--round').json.writer, 'neon', 'a $1 limit takes the part');
  limitStubCall(0.2);
  const r = J('write-prompt', '--round').json;
  assert.deepEqual([r.writer, r.fallback], ['opus', 'needs_approval'], 'the smallest part is over 80% of $0.20');
  assert.match(r.next, /--writer opus --fallback needs_approval/);
  assert.ok(r.prompt, 'the Opus call is printed');
  // the single-prompt paths use the same live limit
  const j = Object.values(store.loadState().jobs)[0];
  store.updateState((s) => { s.contacts[j.key] = [{ name: 'Person A', title: 'CTO', sourceUrl: 'https://example.test/a', how: 'DM', cares: 'speed', channel: 'x' }]; });
  const intros = J('write-prompt', '--intros', j.key).json;
  assert.deepEqual([intros.writer, intros.fallback], ['opus', 'needs_approval']);
  // a larger limit is read live too
  limitStubCall(0.3);
  assert.equal(J('write-prompt', '--round').json.writer, 'neon', 'a $0.30 limit holds a single sheet');
  // splitRound takes the limit it is given
  const sheets = Array.from({ length: 30 }, (_, i) => ({ job: mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i}` }), fields: [], map: [] }));
  assert.ok(writing.splitRound({ sheets }, writing.roundLimitCents(0.3)).length > writing.splitRound({ sheets }, writing.roundLimitCents(1)).length);
  assert.equal(writing.roundLimitCents(0.2), 16);
  assert.equal(writing.roundLimitCents(undefined), 80, 'unreadable: the default limit');
  dropLimitStub();
});

// ---- review round 2: results checked against the requested work, and one source of truth for the features ---------------------------------
test('a paid round result is checked against the work asked: an empty answer object or a missing required field goes to Opus whole, an optional field may be empty', async () => {
  const j = await fresh('ready', ['writing']);
  const bad = path.join(home, 'gap.json');
  // an empty answer object for a requested job: not a success, the job is not stopped, nothing is recorded
  fs.writeFileSync(bad, JSON.stringify({ map: { [j.key]: {} }, answers: { [j.key]: {} } }));
  const r = J('write-result', '--round', '--result', bad, ...partId(home, { prompt: true }), '--writer', 'neon', '--spent', '244059');
  assert.equal(r.code, 4, r.stdout);
  assert.equal(r.json.fallback, 'parse');
  assert.ok(r.json.incomplete.length > 0, 'the gaps are named');
  assert.match(r.json.next, /--writer opus --fallback parse --spent 244059/, 'the settled spend is carried into the retry');
  let s = store.loadState();
  assert.equal(s.jobs[j.key].status, 'shortlisted', 'the job is not stopped');
  assert.equal((s.writing || { rounds: [] }).rounds.length, 0);
  assert.deepEqual(s.paidCalls || [], []);
  // a required answer that is missing from an otherwise written job
  fs.writeFileSync(bad, JSON.stringify({ map: { [j.key]: { 'Why this team?': 'none' } }, answers: { [j.key]: { 'Something else': 'x' } } }));
  assert.equal(J('write-result', '--round', '--result', bad, ...partId(home), '--writer', 'neon', '--spent', '244059').code, 4);
  // the complete result goes through; an explicit null for a field the writer cannot answer is its answer, not a gap
  assert.equal(J('write-result', '--round', '--result', result(j, 'full.json'), ...partId(home), '--writer', 'neon', '--spent', '244059').code, 0);
  assert.equal(store.loadState().writing.rounds.length, 1);
  // an optional field left empty is not a failure
  const opt = await round(5, { questions: [text('First name'), text('Why this team?', { type: 'textarea', maxLength: 300 }), text('Anything else?', { type: 'textarea', required: false })] });
  const okFile = path.join(home, 'opt.json');
  fs.writeFileSync(okFile, JSON.stringify({ map: { [opt.key]: { 'Why this team?': 'none', 'Anything else?': 'none' } }, answers: { [opt.key]: { 'Why this team?': 'I like compilers.' } } }));
  const o = J('write-result', '--round', '--result', okFile, ...partId(home, { prompt: true }), '--writer', 'neon', '--spent', '244059');
  assert.equal(o.code, 0, o.stdout);
});

// ---- review round 3: a part is checked against its own saved work; a dropdown left for the person needs no answer ----------------------------
async function roundWorkOf() {
  const st = store.loadState();
  const sheets = Object.values(st.jobs).filter((j) => j.status === 'shortlisted' && j.needsWriting && j.sheet && j.questions).map((j) => ({ job: j, fields: j.questions.filter((q) => (j.sheet.unanswered || []).some((u) => u.label === q.label)), map: [] }));
  return { sheets, leads: [], intros: [] };
}

// ---- review round 4: issued parts keep their id and their work across a refresh and a replay ----------------------------------------------
async function threeParts() {
  const j1 = await fresh('ready', ['writing']);
  const j2 = await round(2);
  const j3 = await round(3);
  let call = null;
  for (let c = 0.24; c < 1; c += 0.005) {
    const w = writing.splitRound(await roundWorkOf(), writing.roundLimitCents(c));
    if (w.length === 3 && w.every((x) => x.sheets.length === 1 && x.estimateCents <= writing.roundLimitCents(c))) { call = c; break; }
  }
  limitStubCall(call);
  const p = J('write-prompt', '--round').json;
  const byKey = { [j1.key]: j1, [j2.key]: j2, [j3.key]: j3 };
  const issued = store.loadState().roundParts.issued.map((x) => ({ id: x.id, job: byKey[x.work.sheets[0].key] }));
  return { p, issued };
}
const save = (job, id, extra = []) => J('write-result', '--round', '--result', result(job, `r-${id}.json`), '--writer', 'neon', '--part-id', id, '--spent', '80000', ...extra);

test('a replay of a saved part changes nothing and adds no spend, and says it was already saved', async () => {
  const { issued } = await threeParts();
  assert.equal(save(issued[0].job, issued[0].id).code, 0);
  const before = store.loadState();
  const again = save(issued[0].job, issued[0].id);
  assert.equal(again.code, 0, again.stdout);
  assert.equal(again.json.alreadySaved, true);
  assert.match(again.json.next, /already saved/);
  const after = store.loadState();
  assert.deepEqual(after.paidCalls.map((c) => c.cents), before.paidCalls.map((c) => c.cents), 'the spend is recorded once');
  assert.equal(after.writing.rounds.length, before.writing.rounds.length);
  assert.equal(after.roundParts.issued.find((x) => x.id === issued[0].id).done, true);
  dropLimitStub();
});

test('simultaneous hand-ins of the same part record the result and settled spend once', async (t) => {
  const job = await fresh('ready', ['writing']);
  const { id } = J('write-prompt', '--round').json.parts[0];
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
  assert.equal(state.writing.rounds.length, 1);
  assert.deepEqual(state.paidCalls.map(({ cents, n }) => [cents, n]), [[21.2, 1]]);
});

test('a paid writer\'s settled spend is recorded once: refused Opus answers record nothing, the same command with an answer that reads saves the part and its spend, and a replay adds nothing', async () => {
  const job = await fresh('ready', ['writing']);
  const { id } = J('write-prompt', '--round').json.parts[0];
  const bad = path.join(home, 'opus-unread.txt');
  fs.writeFileSync(bad, 'I cannot answer this.');
  // the paid writer's answer does not read: the Opus call it prints carries the part id and the settled spend
  const neon = J('write-result', '--round', '--result', bad, '--part-id', id, '--writer', 'neon', '--spent', '212000');
  assert.equal(neon.code, 4, neon.stdout);
  const opusFlags = neon.json.next.split(' --result <file> ')[1].split(' ');
  const handIn = (file) => J('write-result', '--round', '--result', file, ...opusFlags);
  for (let n = 0; n < 2; n++) assert.notEqual(handIn(bad).code, 0, 'an Opus answer that is not JSON is refused');
  let st = store.loadState();
  assert.deepEqual([st.paidCalls, st.writing, st.held], [[], undefined, []], 'nothing recorded');
  assert.deepEqual([st.jobs[job.key].status, st.jobs[job.key].needsWriting], ['shortlisted', true]);
  // the same command with an answer that reads saves the part and its spend once
  const good = result(job, 'opus-after-refusal.json');
  const saved = handIn(good);
  assert.equal(saved.code, 0, saved.stdout);
  assert.equal(saved.json.alreadySaved, undefined);
  assert.notEqual(store.loadState().jobs[job.key].status, 'shortlisted', 'the job is written');
  assert.equal(handIn(good).json.alreadySaved, true);
  assert.equal(handIn(bad).json.alreadySaved, true, 'a late unreadable copy changes nothing either');
  st = store.loadState();
  assert.deepEqual(st.writing.rounds.map(({ writer, fallback, cents }) => [writer, fallback, cents]), [['opus', 'parse', 21.2]]);
  assert.deepEqual(st.paidCalls.map(({ cents, n }) => [cents, n]), [[21.2, 1]]);
  // one job's answers: a refused Opus answer records nothing, so the spend comes in once with the answer that reads
  const two = await round(2);
  const qf = path.join(home, 'one-qs.json');
  fs.writeFileSync(qf, JSON.stringify(QS));
  const one = (file) => J('write-result', two.key, '--questions', qf, '--result', file, '--writer', 'opus', '--fallback', 'parse', '--spent', '100000');
  assert.notEqual(one(bad).code, 0);
  const answer = path.join(home, 'one-good.json');
  fs.writeFileSync(answer, JSON.stringify({ 'First name': 'Ada', 'Why this team?': 'I like compilers.' }));
  assert.equal(one(answer).code, 0);
  st = store.loadState();
  assert.deepEqual([st.writing.rounds.length, st.paidCalls.map(({ n }) => n)], [2, [2]]);
});
