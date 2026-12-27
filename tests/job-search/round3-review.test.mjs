import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkJob, runJobs, tmpHome, testFormSeen, handOut, byLabelSheet } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const sheet = byLabelSheet(await import(`${S}sheet.mjs`));
const work = await import(`${S}work.mjs`);
const up = await import(`${S}uploads.mjs`);
const verify = await import(`${S}verify.mjs`);
const wants = await import(`${S}wants.mjs`);
const approval = await import(`${S}approval.mjs`);
const report = await import(`${S}report.mjs`);
const router = await import(`${S}router.mjs`);
const J = (...a) => runJobs(home, a);
const EEO = 'Decline every voluntary demographic question (test placeholder).';

// What the person said for sending automatically; the places are the search's.
const U = { minScore: 50 };
const NOW = Date.parse('2026-11-25T12:00:00Z');
const empty = { rules: [], lessons: [] };
const stateDir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const profileFile = () => JSON.parse(fs.readFileSync(path.join(stateDir(), 'profile.json'), 'utf8'));
function reset(jobs = [], profile = { eeoText: EEO, applyMode: 'auto_no_new', places: ['Berlin'], unattended: U }) {
  fs.rmSync(path.join(stateDir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(stateDir(), 'profile.json'), { force: true });
  store.updateState((s) => {
    Object.assign(s, store.emptyState(), { money: { answer: 'pick', features: ['sources'] } });
    for (const j of jobs) s.jobs[j.key] = j;
  });
  J('profile', 'set', JSON.stringify(profile));
  store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.wantsFor !== undefined) j.wantsFor = wants.wantsVersion(JSON.parse(fs.readFileSync(path.join(stateDir(), 'profile.json'), 'utf8'))); });
}
const mkReadyJob = (n, company, over = {}) => mkJob({
  key: `https://jobs.site${n}.test/${encodeURIComponent(company)}/jobs/${n}`,
  status: 'apply_ready',
  company,
  title: 'Software Engineer',
  city: 'Berlin',
  fit: 90,
  placeFit: 'yes',
  placeFitFor: ['Berlin'],
  verifiedAt: new Date().toISOString(),
  employerPosting: { url: `https://jobs.site${n}.test/${encodeURIComponent(company)}/jobs/${n}`, system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed' },
  sheet: { hash: `h${n}`, passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [] },
  ...over,
});
function setupAuto(jobs, extraProf = {}) {
  reset(jobs, { eeoText: EEO, applyMode: 'auto_no_new', places: ['Berlin'], unattended: U, ...extraProf });
  J('rules', 'add', '--effect', 'period_max', '--value', '5', '--words', 'five');
  J('consent', 'record', 'unattended');
  testFormSeen(store);
}

// ---- Finding 1: job held for referral_pending unparks when resolved ----------------------------------------------
test('R3 #1: job parked for referral_pending unparks automatically on referral in, without, remove and list set', () => {
  for (const [label, resolve] of [
    ['in', () => J('referral', 'in', 'Acme Placeholder')],
    ['without', () => J('referral', 'without', 'Acme Placeholder')],
    ['remove', () => J('referral', 'remove', 'Acme Placeholder', '--words', 'drop Acme Placeholder')],
    ['list set', () => J('referral', 'list', 'set', '--words', 'none', '--json', '[]')],
  ]) {
    const a = mkReadyJob(1, 'Acme Placeholder');
    setupAuto([a]);
    J('referral', 'list', 'set', '--words', 'Acme Placeholder (Alice)', '--json', '[{"company": "Acme Placeholder", "referrer": "Alice"}]');
    J('batch', 'open', '--unattended');
    const held = J('apply', 'next', '--unattended');
    assert.deepEqual(held.json.queue, [{ key: a.key, reason: 'referral_pending' }], label);
    assert.deepEqual(store.loadState().jobs[a.key].parked.reasons, ['referral_pending'], `${label}: parked on hold`);
    J('batch', 'close');

    // Resolve WITHOUT manually clearing job.parked.
    const res = resolve();
    assert.equal(res.code, 0, `${label}: ${res.stdout}`);
    assert.equal(store.loadState().jobs[a.key].parked, null, `${label}: unparked`);

    J('batch', 'open', '--unattended');
    const next = J('apply', 'next', '--unattended');
    assert.equal(next.code, 0, `${label}: ${next.stdout}`);
    assert.equal(next.json.handout.key, a.key, `${label}: handed out after unpark`);
    J('batch', 'close');
  }

  // Other park reasons stay intact when referral_pending is stripped.
  const b = mkReadyJob(2, 'Acme Placeholder');
  setupAuto([b]);
  J('referral', 'list', 'set', '--words', 'Acme Placeholder', '--json', '[{"company": "Acme Placeholder"}]');
  store.updateState((s) => { s.jobs[b.key].parked = { key: `${b.key}@${b.hash}`, reasons: ['captcha', 'referral_pending'] }; });
  assert.equal(J('referral', 'in', 'Acme Placeholder').code, 0);
  assert.deepEqual(store.loadState().jobs[b.key].parked.reasons, ['captcha']);
});

// ---- Finding 2: stale referral never stays baked into sheet ------------------------------------------------------
test('R3 #2: referral without, remove and name rebuild sheets and drop stale approvals and submitNow', () => {
  const qs = [
    { label: 'First Name', required: true, type: 'input_text' },
    { label: 'Referred by', required: false, type: 'input_text' },
    { label: 'How did you hear about this job?', required: true, type: 'multi_value_single_select', options: ['Job board', 'Employee referral', 'Other'] },
  ];
  // the writer picked "Employee referral" while a referrer was on file
  const fieldMap = { 'first name': { source: 'first_name' }, 'referred by': { source: 'referral' }, 'how did you hear about this job': { source: 'heard_about', option: 'Employee referral', by: { heard: 'Job board', referrer: 'Alice' } } };
  const a = mkReadyJob(3, 'Acme Placeholder', { status: 'prepared', questions: qs, via: 'routed', fieldMap });
  reset([a], { eeoText: EEO, applyMode: 'attended', facts: { first_name: 'Ada' } });
  J('referral', 'list', 'set', '--words', 'Acme Placeholder (Alice)', '--json', '[{"company": "Acme Placeholder", "referrer": "Alice"}]');
  J('referral', 'in', 'Acme Placeholder'); // a pending referral holds the job from any yes
  const qFile = path.join(home, 'q-r3-2.json');
  fs.writeFileSync(qFile, JSON.stringify(qs));
  assert.equal(J('sheet', 'build', a.key, '--questions', qFile).code, 0);
  assert.equal(J('sheet', 'check', a.key).code, 0);

  let st = store.loadState();
  const hAlice = st.jobs[a.key].sheet.hash;
  assert.equal(st.jobs[a.key].sheet.fields.find((f) => f.label === 'Referred by').value, 'Alice');
  assert.equal(st.jobs[a.key].sheet.fields.find((f) => /hear/i.test(f.label)).value, 'Employee referral');
  J('ask', 'approval', '--key', a.key);
  assert.equal(J('approve', a.key).code, 0);
  store.updateState((s) => { s.jobs[a.key].submitNow = { sheetHash: hAlice, at: new Date().toISOString() }; handOut(s, a.key); });

  // Rename Alice -> Bob: sheet updates, hash changes, old approval/submitNow cleared.
  assert.equal(J('referral', 'name', 'Acme Placeholder', 'Bob').code, 0);
  st = store.loadState();
  const hBob = st.jobs[a.key].sheet.hash;
  assert.notEqual(hBob, hAlice);
  assert.equal(st.jobs[a.key].sheet.fields.find((f) => f.label === 'Referred by').value, 'Bob');
  assert.equal(st.approvals[a.key], undefined, 'stale approval dropped on rename');
  assert.equal(st.jobs[a.key].submitNow, null, 'stale submitNow dropped on rename');
  assert.equal(approval.maySubmit(st, profileFile(), empty, a.key, hAlice, true).ok, false);

  assert.equal(st.jobs[a.key].sheet.fields.find((f) => /hear/i.test(f.label)).value, 'Employee referral', 'a referrer is still on file');

  // Approve Bob's sheet, then switch to referral without: Bob disappears, the pick made with a referrer is asked again, approval cleared.
  assert.equal(J('approve', a.key).json.why, 'not_shown', 'the card showed the sheet with Alice');
  J('ask', 'approval', '--key', a.key);
  assert.equal(J('approve', a.key).code, 0);
  // filled and left for the person after a bot check, or past its last check: it may be out, so it is not built again
  for (const [k, v] of [['fillReady', { at: new Date().toISOString(), captcha: true }], ['mayAt', new Date().toISOString()]]) {
    store.updateState((s) => { s.jobs[a.key][k] = v; });
    J('referral', 'name', 'Acme Placeholder', 'Cleo');
    assert.equal(store.loadState().jobs[a.key].sheet.hash, hBob, k);
    store.updateState((s) => { s.jobs[a.key][k] = null; });
    J('referral', 'name', 'Acme Placeholder', 'Bob');
  }
  assert.equal(J('referral', 'without', 'Acme Placeholder').code, 0);
  st = store.loadState();
  const hWithout = st.jobs[a.key].sheet.hash;
  assert.notEqual(hWithout, hBob);
  assert.equal(st.jobs[a.key].sheet.fields.find((f) => f.label === 'Referred by'), undefined, 'referrer removed from sheet');
  assert.equal(st.jobs[a.key].sheet.fields.find((f) => /hear/i.test(f.label)), undefined, 'never a guess');
  assert.deepEqual(st.jobs[a.key].sheet.unanswered.map((u) => [u.label, u.ask]), [['How did you hear about this job?', true]]);
  assert.equal(st.approvals[a.key], undefined, 'stale approval dropped on without');
  assert.equal(st.jobs[a.key].sheet.passed, false);

  // Required Referred by field becomes failing/prepared when referral is removed.
  const reqQs = [
    { label: 'First Name', required: true, type: 'input_text' },
    { label: 'Referred by', required: true, type: 'input_text' },
  ];
  const b = mkReadyJob(4, 'Beta Placeholder', { status: 'prepared', questions: reqQs });
  reset([b], { eeoText: EEO, applyMode: 'auto_no_new', places: ['Berlin'], unattended: U, facts: { first_name: 'Ada' } });
  J('referral', 'list', 'set', '--words', 'Beta Placeholder (Pat)', '--json', '[{"company": "Beta Placeholder", "referrer": "Pat"}]');
  fs.writeFileSync(qFile, JSON.stringify(reqQs));
  J('sheet', 'build', b.key, '--questions', qFile);
  J('sheet', 'check', b.key);
  assert.equal(store.loadState().jobs[b.key].status, 'apply_ready');
  assert.equal(J('referral', 'remove', 'Beta Placeholder', '--words', 'remove Beta Placeholder').code, 0);
  st = store.loadState();
  assert.equal(st.jobs[b.key].sheet.passed, false);
  assert.equal(st.jobs[b.key].status, 'prepared');
  assert.deepEqual(st.jobs[b.key].sheet.unanswered.map((u) => u.label), ['Referred by']);
});

// ---- Finding 4: staged resume inside git working tree is gitignored ----------------------------------------------
test('R3 #4: stageUpload writes .gitignore inside .job-search-upload so git status stays clean', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'git-stage-'));
  const cv = path.join(os.tmpdir(), `cv-${Date.now()}.pdf`);
  fs.writeFileSync(cv, '%PDF-1.4 resume');
  try {
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: repo }).status, 0);
    fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n');
    spawnSync('git', ['add', 'README.md'], { cwd: repo });
    spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'init'], { cwd: repo });

    const staged = up.stageUpload(cv, { folder: repo });
    assert.equal(staged.ok, true);
    assert.equal(fs.readFileSync(path.join(repo, '.job-search-upload', '.gitignore'), 'utf8'), '*\n');
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' });
    assert.equal(status.stdout.trim(), '', 'staged resume folder must not show as untracked in git');

    up.removeStage({ folder: repo });
    assert.equal(fs.existsSync(path.join(repo, '.job-search-upload')), false);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(cv, { force: true });
  }
});

// ---- Finding 11: state compaction & results pruning --------------------------------------------------------------
test('compaction keeps the whole posting of a live job and a short text for an ended one, with its hash, so a new read is no change', async () => {
  const dedupe = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
  const s = store.emptyState();
  const text = `START ${'posting words '.repeat(1000)}END`;
  const recent = new Date(NOW - 5 * 86400000).toISOString();
  s.jobs.ended = mkReadyJob(30, 'EndCo', { key: 'ended', status: 'skipped', statusAt: recent, desc: text });
  s.jobs.live = mkReadyJob(31, 'LiveCo', { key: 'live', status: 'reviewed', statusAt: recent, desc: text });
  for (const j of Object.values(s.jobs)) j.hash = dedupe.contentHash(j);
  const hash = s.jobs.ended.hash;
  store.compactState(s, NOW);
  assert.equal(s.jobs.live.desc, text);
  assert.ok(s.jobs.ended.desc.length <= 2000 && s.jobs.ended.desc.startsWith('START') && s.jobs.ended.desc.endsWith('END'));
  const once = s.jobs.ended.desc;
  store.compactState(s, NOW);
  assert.equal(s.jobs.ended.desc, once, 'a second compaction leaves the short text alone');
  assert.equal(s.jobs.ended.hash, hash);
  const v = s.jobs.ended.v;
  dedupe.mergeJobs(s, [{ ...s.jobs.ended, desc: text, url: 'ended' }], new Date(NOW).toISOString());
  assert.equal(s.jobs.ended.v, v, 'the same posting read again is not a change');
  // A job an import skipped can be live again after an undo: it keeps its whole posting.
  s.jobs.imported = mkReadyJob(32, 'ImportCo', { key: 'imported', status: 'skipped', statusAt: recent, desc: text, appliedImport: { importId: 'i1', prevStatus: 'new' } });
  store.compactState(s, NOW);
  assert.equal(s.jobs.imported.desc, text);
});

test('R3 #11: compactState prunes old terminal jobs, old processed posts and caps hn.seen; pruneResults preserves referenced files', () => {
  const s = store.emptyState();
  const old100 = new Date(NOW - 100 * 86400000).toISOString();
  const old40 = new Date(NOW - 40 * 86400000).toISOString();
  const recent = new Date(NOW - 5 * 86400000).toISOString();

  s.jobs.oldSkipped = mkReadyJob(20, 'OldCo', { key: 'oldSkipped', status: 'skipped', statusAt: old100 });
  s.jobs.oldClosed = mkReadyJob(21, 'ClosedCo', { key: 'oldClosed', status: 'closed', statusAt: old100 });
  s.jobs.oldSubmitted = mkReadyJob(23, 'SubCo', { key: 'oldSubmitted', status: 'submitted', statusAt: old100 });
  s.jobs.recentSkipped = mkReadyJob(24, 'RecCo', { key: 'recentSkipped', status: 'skipped', statusAt: recent });
  s.jobs.live = mkReadyJob(25, 'LiveCo', { key: 'live', status: 'reviewed', statusAt: old100 });
  s.approvals.oldSkipped = { sheetHash: 'x' };
  s.contacts.oldSkipped = [{ name: 'A' }];
  s.contactsRequested = ['oldSkipped', 'live'];
  s.applications.push({ key: 'oldSubmitted', companyKey: 'subco|eng', at: old100 });
  s.posts = [
    { url: 'p1', status: 'done', seenAt: old40 },
    { url: 'p2', status: 'done', seenAt: recent },
    { url: 'p3', status: 'new', seenAt: old40 },
  ];
  s.hn = { seen: Array.from({ length: 2500 }, (_, i) => i + 1), thread: 't1', lastRead: 2500, lastAt: recent, remaining: 0 };

  const c = store.compactState(s, NOW);
  assert.equal(c.jobsPruned, 2);
  assert.equal(s.jobs.oldSkipped, undefined);
  assert.equal(s.jobs.oldClosed, undefined);
  assert.ok(s.jobs.oldSubmitted, 'submitted preserved');
  assert.ok(s.jobs.recentSkipped, 'recent terminal job preserved');
  assert.ok(s.jobs.live, 'live job preserved');
  assert.equal(s.approvals.oldSkipped, undefined);
  assert.equal(s.contacts.oldSkipped, undefined);
  assert.deepEqual(s.contactsRequested, ['live']);
  assert.equal(s.applications.length, 1, 'applications ledger untouched');
  assert.equal(c.postsPruned, 1);
  assert.deepEqual(s.posts.map((p) => p.url), ['p2', 'p3']);
  assert.equal(c.hnTrimmed, 500);
  assert.equal(s.hn.seen.length, 2000);
  assert.equal(s.hn.seen[0], 501, 'newest IDs kept');
  assert.equal(s.hn.thread, 't1');

  // pruneResults
  const rdir = fs.mkdtempSync(path.join(os.tmpdir(), 'results-prune-'));
  try {
    const fOld = path.join(rdir, 'old.json');
    const fFresh = path.join(rdir, 'fresh.json');
    const fPending = path.join(rdir, 'pending.json');
    for (const f of [fOld, fFresh, fPending]) fs.writeFileSync(f, '{}');
    const oldDate = new Date(NOW - 20 * 86400000);
    const freshDate = new Date(NOW - 2 * 86400000);
    for (const f of [fOld, fPending]) fs.utimesSync(f, oldDate, oldDate);
    fs.utimesSync(fFresh, freshDate, freshDate);

    s.routed.pendingIngest = [{ kind: 'job_postings', ingest: { fullResultPath: fPending } }];
    const pr = router.pruneResults(s, NOW, { dir: rdir });
    assert.equal(pr.removed, 1);
    assert.equal(fs.existsSync(fOld), false, 'old unreferenced result deleted');
    assert.equal(fs.existsSync(fFresh), true, 'fresh result kept');
    assert.equal(fs.existsSync(fPending), true, 'pendingIngest fullResultPath kept');
  } finally {
    fs.rmSync(rdir, { recursive: true, force: true });
  }
});

// ---- Finding 15: routeContacts serializes on router.lock and handles router_busy --------------------------------

test('R3 #4b: withRouterLock refreshes router.lock periodically during long rounds and unlinks on exit', async () => {
  const lockFile = path.join(process.env.TENJIN_SKILLS_DIR, 'refresh-test.lock');
  fs.rmSync(lockFile, { force: true });
  let firstAt = 0;
  let laterAt = 0;
  await router.withRouterLock(async () => {
    firstAt = JSON.parse(fs.readFileSync(lockFile, 'utf8')).at;
    await new Promise((r) => setTimeout(r, 550));
    laterAt = JSON.parse(fs.readFileSync(lockFile, 'utf8')).at;
    await assert.rejects(
      () => router.withRouterLock(async () => 'stolen', { lockFile, staleMs: 500, timeoutMs: 40, pollMs: 10 }),
      (e) => e instanceof router.RouterError && e.code === 'router_busy',
    );
  }, { lockFile, staleMs: 500, refreshMs: 30, timeoutMs: 200, pollMs: 10 });
  assert.ok(laterAt > firstAt, `lock timestamp refreshed (${firstAt} -> ${laterAt})`);
  assert.equal(fs.existsSync(lockFile), false, 'refreshed lock unlinked in finally');
});

test('should-keep fixture (PR #2 review): none of the real-world titles, places, HN posts, or older unconfirmed jobs is dropped before review', async () => {
  const hn = await import('../../skills/everjobs-start/scripts/lib/hn.mjs');
  const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
  const sfProf = { search: { role: 'Software Engineer', place: 'San Francisco, CA', remote: false }, places: ['San Francisco, CA'], includeOld: true };

  // 1. Watched-board titles: none dropped.
  for (const title of ['Backend Developer', 'Member of Technical Staff', 'SWE II', 'Full-Stack Developer', 'Software Engineer']) {
    const r = verify.screenJob(mkJob({ title, city: 'San Francisco, CA' }), sfProf, empty, NOW, { source: 'watched' });
    assert.deepEqual(r.drop, [], `watched board title "${title}" must not be dropped`);
  }

  // 2. Real-world places across SF Bay Area, US, Canada, and NYC: none dropped.
  const placeCases = [
    [sfProf, ['SF Bay Area', 'Bay Area', 'Hybrid - SF', 'Palo Alto, CA']],
    [{ search: { role: 'Software Engineer', place: 'United States' }, places: ['United States'], includeOld: true }, ['Vancouver, WA', 'Paris, TX', 'Hoboken', 'Cambridge']],
    [{ search: { role: 'Software Engineer', place: 'Canada' }, places: ['Canada'], includeOld: true }, ['London, Ontario', 'Kitchener']],
    [{ search: { role: 'Software Engineer', place: 'New York' }, places: ['New York'], includeOld: true }, ['NYC']],
  ];
  for (const [prof, cities] of placeCases) {
    for (const city of cities) {
      const r = verify.screenJob(mkJob({ title: 'Software Engineer', city, region: '', country: '', remote: false }), prof, empty, NOW, { source: 'watched' });
      assert.deepEqual(r.drop, [], `place "${city}" for ${prof.places[0]} must not be dropped`);
    }
  }

  // 3. Real-world Greenhouse, Lever, Ashby board postings and November 2026 HN "Who is hiring" thread shapes: 0 dropped.
  const realBoardShouldKeep = [
    { ats: 'greenhouse', company: 'Anthropic', title: 'Accounting Analytics & BI Engineer', city: 'San Francisco', region: 'CA', country: '', remote: false },
    { ats: 'greenhouse', company: 'Stripe', title: 'Member of Technical Staff, Payments', city: 'SF Bay Area', region: '', country: '', remote: false },
    { ats: 'lever', company: 'Palantir', title: 'Backend Software Engineer - Defense', city: 'Palo Alto', region: 'CA', country: 'US', remote: false },
    { ats: 'ashby', company: 'OpenAI', title: 'Research Engineer', city: 'San Francisco', region: '', country: 'United States', remote: false },
    { ats: 'ashby', company: 'OpenAI', title: 'Software Engineer, Data Infrastructure', city: 'San Francisco', region: '', country: 'United States', remote: false },
    { ats: 'ashby', company: 'Linear', title: 'Product Engineer', city: 'Remote', region: '', country: '', remote: true },
  ];
  for (const job of realBoardShouldKeep) {
    const r = verify.screenJob(mkJob(job), sfProf, empty, NOW, { source: 'watched' });
    assert.deepEqual(r.drop, [], `real board job "${job.company}: ${job.title}" must not be dropped`);
  }

  const hnShouldKeep = [
    'Acme | Backend Engineer | SF | Onsite | $180k',
    'Acme (YC W24) | Founding Engineer | Bay Area, hybrid',
    'Acme | SWE | SF Bay Area',
    'ControlPlane | OpenBao Consultant, Developer | Remote (UK or EU) | Full-Time',
    'UNICEF - REMOTE backend dev - Digital Inclusion Division',
    'Aloe | AI Research + AI Engineering roles | ONSITE Vancouver, BC, Canada | Full-time',
    'Rootly | engineering, GTM, product, sales | SF Bay, Toronto, APAC, Remote',
    'telli (YC F24) - customer-facing agents - is hiring in Berlin (Eng, GTM, Design)',
    'Vivral | ML, Systems (GPU), Hardware, and Embedded Engineers | Part-time',
    'LiveKit | VoiceAI | webRTC | Remote | Full Time',
  ];
  const hnFetch = async (url) => {
    if (url.includes('search_by_date')) return { ok: true, status: 200, json: async () => ({ hits: [{ objectID: '999', title: 'Ask HN: Who is hiring?', created_at_i: 1 }] }) };
    return { ok: true, status: 200, json: async () => ({ hits: hnShouldKeep.map((comment_text, i) => ({ objectID: String(1000 + i), parent_id: 999, author: `u${i}`, comment_text, created_at_i: 100 + i })) }) };
  };
  const threadRes = await hn.readThread({ fetch: hnFetch, words: ['engineer'] });
  assert.equal(threadRes.kept.length, hnShouldKeep.length, 'all real-world HN hiring posts reach review with zero drops');
  assert.equal(work.POST_BATCH, 100, 'post_review batches up to 100 posts per Haiku call');
});
