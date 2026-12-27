import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkJob, runJobs, tmpHome, lastCheck } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const dedupe = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
const wantsOf = await import('../../skills/everjobs-start/scripts/lib/wants.mjs');
const { graph } = await import('../../skills/everjobs-start/scripts/lib/graph.mjs');
const { fit: FIT, possible: POSSIBLE } = graph().judge;

// numbers that are a clear fit, a doubt and a skip under any two lines
const MID = FIT - 1;
const LOW = POSSIBLE - 1;
const NOW = Date.parse('2026-12-01T10:00:00Z');
const reset = (...jobs) => store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
const prof = () => { try { return JSON.parse(fs.readFileSync(`${home}/.tenjin-skills/job-search/profile.json`, 'utf8')); } catch { return {}; } };
const ops = (list) => runJobs(home, ['ops', JSON.stringify(list)]);
const job = (n, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, company: `Co${n}`, title: `Engineer ${n}`, status: 'new', hash: `h${n}`, ...over });

// The mark is made in code from the number (markOf): the lines are in graph.json, and the person's own line takes the place of the upper one.
const read = (...keys) => store.updateState((s) => { const wants = wantsOf.wantsVersion(prof()); for (const k of keys) s.jobs[k].reviewRead = { wants, at: '2026-12-01T00:00:00Z' }; });

test('rank makes the mark and the move from the number: fit and possible are reviewed, under 50 is skipped with the line as its reason', () => {
  reset(job(1), job(2), job(3));
  const [a, b, c] = Object.keys(store.loadState().jobs);
  const unread = ops([{ op: 'rank', key: a, fit: 100, line: 'ok' }]);
  assert.deepEqual([unread.json.applied, unread.json.needsFullRead], [0, [a]], 'no J review show before it: nothing lands and the job is named');
  assert.throws(() => store.applyOp(store.loadState(), { op: 'rank', key: a, fit: 100, line: 'ok' }), /needs a full read/, 'the guard in the rank itself stays');
  read(a, b, c);
  assert.match(ops([{ op: 'rank', key: b, fit: FIT - 1, line: '  ' }]).json.error, /names its doubts/);
  assert.equal(ops([{ op: 'rank', key: a, fit: 100, work: 'same', level: 'same' }, { op: 'rank', key: b, fit: MID, line: 'pay range crosses the floor' }, { op: 'rank', key: c, fit: LOW, line: 'level: intern role, the person asks for senior' }]).code, 0, 'a fit job needs no line');
  const s = store.loadState();
  assert.deepEqual([s.jobs[a].mark, s.jobs[a].fit, s.jobs[a].status], ['fit', 100, 'reviewed']);
  assert.deepEqual([s.jobs[b].mark, s.jobs[b].fit, s.jobs[b].fitLine, s.jobs[b].status], ['possible', MID, 'pay range crosses the floor', 'reviewed']);
  assert.deepEqual([s.jobs[c].mark, s.jobs[c].status, s.jobs[c].skipReason], [null, 'skipped', 'level: intern role, the person asks for senior']);
  assert.equal(s.jobs[a].reviewRead, undefined, 'one read, one rank');
  assert.equal(s.jobs[a].work === undefined && s.jobs[a].level === undefined, true, 'the work and level a slice writes are not stored: code does not read them');
});

// ---- an auto mode asks for the yes of a job that the unattended gate will not take --------------------------------------
test('in an auto mode two possible jobs need the person\'s yes: the report asks, the gate does not park, the attended path applies it', async () => {
  const apply = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const batch = await import('../../skills/everjobs-start/scripts/lib/batch.mjs');
  const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
  const profile = { applyMode: 'auto_no_new', eeoText: 'Decline every voluntary demographic question (test placeholder).', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, places: ['Berlin'], unattended: { minScore: 50 } };
  runJobs(home, ['profile', 'set', JSON.stringify(profile)]);
  const ready = (n, over) => job(n, { status: 'apply_ready', placeFit: 'yes', placeFitFor: ['Berlin'], openConfirmed: true, verifiedAt: new Date().toISOString(), sheet: { hash: `sh${n}`, passed: true, eeoMissing: false, fields: [] }, ...over });
  const poss = ready(70, { mark: 'possible', fit: 95, fitLine: 'doubt' });
  const low = ready(71, { mark: 'possible', fit: 79, fitLine: 'doubt' });
  const good = ready(72, { mark: 'fit', fit: 76 });
  reset(poss, low, good);
  store.updateState((s) => { apply.recordConsent(s, profile, Date.now()); s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date().toISOString() }; });
  // the report asks for a yes for the two, and not for the job that the gate takes
  const text = report.renderReport(store.loadState(), ov.loadOverlay(), { now: Date.now(), profile, short: true });
  const need = text.split('## Need your yes')[1] || '';
  assert.match(need, /Co70/); assert.match(need, /Co71/); assert.doesNotMatch(need, /Co72/);
  assert.match(text, /Co72[^\n]*applying next/);
  assert.doesNotMatch(text, /Co70[^\n]*applying next/);
  // the work list waits for the person for those two
  const items = work.buildWorkList(store.loadState(), { rules: [], lessons: [] }, Date.now(), profile).items.filter((i) => i.reason === 'apply_ready');
  assert.deepEqual(items.map((i) => [i.key.split('/').pop(), i.waitsForPerson]).sort(), [['70', true], ['71', true], ['72', false]]);
  // the unattended gate refuses them and does not park them
  batch.openBatch({ mode: 'unattended', uploadPath: null });
  const un = runJobs(home, ['apply', 'next', '--unattended', '--all']);
  const reasons = Object.fromEntries(un.json.queue.map((q) => [q.key.split('/').pop(), q.reason]));
  assert.deepEqual([reasons['70'], reasons['71']], ['possible_job', 'possible_job']);
  assert.deepEqual(un.json.handouts.map((h) => h.key.split('/').pop()), ['72']);
  assert.deepEqual([poss, low].map((j) => store.loadState().jobs[j.key].parked), [null, null], 'not parked');
  batch.closeBatch();
  // after the person's yes the same jobs go through the attended path
  store.updateState((s) => { delete s.jobs[good.key]; for (const j of [poss, low]) s.approvals[j.key] = { sheetHash: s.jobs[j.key].sheet.hash, at: new Date().toISOString() }; });
  batch.openBatch({ mode: 'attended', uploadPath: null });
  const att = runJobs(home, ['apply', 'next']);
  assert.equal(att.json.handout.key, poss.key, 'the job with the person\'s yes is handed out by the attended path, not parked');
  assert.equal(store.loadState().jobs[low.key].parked, null);
  batch.closeBatch();
});

// ---- a job ranked before the marks existed ------------------------------------------------------------------------

test('an automatic round never hands out or holds a job whose posting changed after its review: it waits for the review, then goes', async () => {
  const apply = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const batch = await import('../../skills/everjobs-start/scripts/lib/batch.mjs');
  const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
  const profile = { applyMode: 'auto_no_new', eeoText: 'Decline every voluntary demographic question (test placeholder).', referralList: { answeredAt: '2026-11-25T00:00:00.000Z', words: 'none' }, places: ['Berlin'], unattended: { minScore: 50 } };
  runJobs(home, ['profile', 'set', JSON.stringify(profile)]);
  const j = job(96, { status: 'apply_ready', fit: 95, mark: 'fit', fitLine: 'ok', placeFit: 'yes', placeFitFor: ['Berlin'], openConfirmed: true, verifiedAt: new Date().toISOString(), sheet: { hash: 'sh96', passed: true, eeoMissing: false, fields: [] }, desc: 'Build the editor.' });
  j.reviewedHash = j.hash = dedupe.contentHash(j);
  reset(j);
  store.updateState((s) => { apply.recordConsent(s, profile, Date.now()); s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: new Date().toISOString() }; });
  store.updateState((s) => { dedupe.mergeJobs(s, [{ ...s.jobs[j.key], url: j.key, desc: 'Build the editor. Pay: $180,000 - $210,000.' }], new Date().toISOString()); });
  batch.openBatch({ mode: 'unattended', uploadPath: null });
  const before = runJobs(home, ['apply', 'next', '--unattended']);
  assert.deepEqual([before.json.handout, before.json.queue.map((q) => q.reason)], [null, ['review_due']]);
  assert.equal(store.loadState().jobs[j.key].parked || null, null, 'no hold that would outlive the review');
  assert.equal(ops([{ op: 'rank', key: j.key, rev: runJobs(home, ['review', 'show', j.key]).json.jobs[0].rev, fit: 100, line: 'pay shown', placeFit: 'yes', placeFitFor: ['Berlin'] }]).code, 0);
  // nothing went out, so the round closed its batch; the next round opens a new one
  assert.equal(before.json.batchClosed, true);
  batch.openBatch({ mode: 'unattended', uploadPath: null });
  const after = runJobs(home, ['apply', 'next', '--unattended']);
  assert.equal(after.json.handout && after.json.handout.key, j.key, JSON.stringify(after.json));
  // the posting changes while the form is filled: the last check before the automatic submit refuses the job
  store.updateState((s) => { dedupe.mergeJobs(s, [{ ...s.jobs[j.key], url: j.key, desc: 'Build the editor. Pay: $120,000 - $140,000.' }], new Date().toISOString()); });
  const may = lastCheck(home, j.key, 'sh96');
  assert.deepEqual([may.code, may.json.why], [4, 'review_due']);
  // the new review finds a doubt before the submit: the last check reads the new mark, as the handout would
  const rev = runJobs(home, ['review', 'show', j.key]).json.jobs[0].rev;
  assert.equal(ops([{ op: 'rank', key: j.key, rev, fit: FIT - 1, line: 'pay now under the floor', placeFit: 'yes', placeFitFor: ['Berlin'] }]).code, 0);
  assert.deepEqual(lastCheck(home, j.key, 'sh96').json.why, 'possible_job');
  batch.closeBatch();
});

test('a rank counts for the text it read (its rev): a review of older text is dropped whole, and a newer review stays', () => {
  const base = job(97, { status: 'apply_ready', fit: 88, mark: 'fit', fitLine: 'ok', placeFit: 'yes', placeFitFor: ['Berlin'], desc: 'Build the editor.' });
  base.hash = base.reviewedHash = dedupe.contentHash(base);
  reset(base);
  const refresh = (desc) => store.updateState((s) => { dedupe.mergeJobs(s, [{ ...s.jobs[base.key], url: base.key, desc }], new Date(NOW).toISOString()); });
  const hand = (rev, fit, more = []) => { read(base.key, ...Object.keys(store.loadState().jobs).filter((k) => k !== base.key)); return ops([{ op: 'rank', key: base.key, ...(rev === undefined ? {} : { rev }), fit, line: 'ok', placeFit: 'yes', placeFitFor: ['Berlin'] }, ...more]); };
  const layoff = [{ op: 'warn', key: base.key, warning: 'layoff in October', hold: true }];
  const shown = () => runJobs(home, ['review', 'show', base.key]).json.jobs[0].rev;
  const now = () => { const j = store.loadState().jobs[base.key]; return [j.fit, dedupe.reviewStale(j), (j.holdWarnings || []).length]; };
  refresh('Build the editor. Pay: $180,000.');
  const first = shown();
  refresh('Build the editor. Pay: $120,000.');
  const second = shown();
  assert.notEqual(first, second);
  // the first reviewer read the older text: nothing of its hand-in for this job lands (score, verdict, warning hold, titles, a
  // transition), also on a retry; another job of the same hand-in lands
  const other = job(98, { status: 'new', desc: 'Build the sync engine.' });
  other.hash = dedupe.contentHash(other);
  store.updateState((s) => { s.jobs[other.key] = other; });
  const late = hand(first, 99, [...layoff, { op: 'titles', key: base.key, contactTitles: ['Old Title'] }, { op: 'transition', key: base.key, to: 'skipped', reason: 'pay: old text' }, { op: 'rank', key: other.key, rev: other.hash, fit: 100, line: 'ok', placeFit: 'yes', placeFitFor: ['Berlin'] }]);
  assert.deepEqual([late.code, late.json.superseded, late.json.applied], [0, [base.key], 1]);
  assert.deepEqual(now(), [88, true, 0], 'the job is still due, with no hold from the old review');
  assert.deepEqual([store.loadState().jobs[base.key].status, (store.loadState().jobs[base.key].contactTitles || []).includes('Old Title')], ['apply_ready', false]);
  assert.deepEqual([store.loadState().jobs[other.key].status, store.loadState().jobs[other.key].fit], ['reviewed', 100]);
  assert.deepEqual(hand(first, 99, layoff).json.superseded, [base.key]);
  // a due job takes no rank without its rev, and the contact lookup's titles leave the review due
  assert.match(hand(undefined, 100).json.error, /needs the rev that J review show gave/);
  assert.match(hand('', 100).json.error, /rank rev must be the rev that J review show gave/);
  assert.equal(ops([{ op: 'titles', key: base.key, contactTitles: ['Head of Design'] }]).code, 0);
  assert.deepEqual([now()[1], store.loadState().jobs[base.key].contactTitles], [true, ['Head of Design']]);
  // the second reviewer read the current text: its rank closes the review; the first one's hand-in, coming later, changes nothing
  assert.equal(hand(second, 100).json.superseded, undefined);
  assert.deepEqual(now(), [100, false, 0]);
  assert.deepEqual(hand(first, 99, layoff).json.superseded, [base.key]);
  assert.deepEqual(now(), [100, false, 0], 'the newer review stays');
});

test('a hand-in of three ranks with one job not read in full lands two and names one, which stays new with no number', () => {
  reset(job(140), job(141), job(142));
  const [a, b, c] = Object.keys(store.loadState().jobs);
  read(a, c);
  const r = ops([{ op: 'rank', key: a, fit: 100, line: 'ok' }, { op: 'rank', key: b, fit: 100, line: 'ok' }, { op: 'rank', key: c, fit: MID, line: 'a doubt' }]);
  assert.deepEqual([r.code, r.json.applied, r.json.ranked, r.json.needsFullRead], [0, 2, 2, [b]]);
  assert.match(r.json.readNext, /read them with J review show/);
  const jobs = store.loadState().jobs;
  assert.deepEqual([jobs[a].mark, jobs[c].mark], ['fit', 'possible']);
  assert.deepEqual([jobs[b].status, jobs[b].mark, jobs[b].fit], ['new', undefined, undefined]);
});
