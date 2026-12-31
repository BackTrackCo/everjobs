import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const up = await import(`${S}uploads.mjs`);
const { mkJob } = await import('./helpers/env.mjs');
const J = (...a) => runJobs(home, a);
const stateDir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const reset = () => {
  fs.rmSync(stateDir(), { recursive: true, force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
};
const pdf = () => { const d = tmp('cv-'); const f = path.join(d, 'cv.pdf'); fs.writeFileSync(f, '%PDF-1.4 original'); return f; };

test('J resume set --file keeps the original path, puts a 0600 copy in a 0700 uploads folder, and leaves the original and the state files alone', () => {
  reset();
  const f = pdf();
  const r = J('resume', 'set', '--file', f);
  assert.equal(r.code, 0, r.stdout);
  const prof = J('profile', 'get').json;
  assert.equal(prof.resumePath, f, 'the profile keeps the path');
  const copy = path.join(stateDir(), 'uploads', 'cv.pdf');
  assert.equal(prof.resumeUploadPath, copy);
  assert.equal(fs.readFileSync(copy, 'utf8'), '%PDF-1.4 original');
  assert.equal(fs.statSync(path.dirname(copy)).mode & 0o777, 0o700);
  assert.equal(fs.statSync(copy).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(f, 'utf8'), '%PDF-1.4 original', 'the original is not touched');
  assert.deepEqual(fs.readdirSync(path.join(stateDir(), 'uploads')), ['cv.pdf'], 'the copy keeps the original name; no state file lives in the uploads folder');
  assert.ok(fs.existsSync(path.join(stateDir(), 'profile.json')), 'the state files stay in the parent');
  J('batch', 'open');
  assert.equal(store.loadState().batch.uploadPath, copy, 'the browser task uploads the copy');
  J('batch', 'close');
});

// ---- staging in the working folder -------------------------------------------------------------------------
const proj = () => tmp('cc-proj-');
const snapshot = (d) => fs.readdirSync(d, { recursive: true }).sort();
function setup(dir) {
  reset();
  process.env.CLAUDE_PROJECT_DIR = dir;
  const f = path.join(tmp('cv-'), 'Ada Lovelace Resume.pdf');
  fs.writeFileSync(f, '%PDF-1.4 ada');
  J('resume', 'set', '--file', f);
  const job = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/1', status: 'apply_ready', company: 'Acme', sheet: { hash: 'h', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label: 'Resume/CV', value: '<resume>', tag: 'upload', required: true }] } });
  store.updateState((s) => { s.jobs[job.key] = job; });
  return job;
}

test('the staged copy keeps the original name, sits in a hidden folder of the working folder, and is deleted after the upload', () => {
  const dir = proj();
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine');
  const job = setup(dir);
  try {
    const before = snapshot(dir);
    const r = J('uploads', 'stage', job.key);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.json.staged, path.join(dir, '.job-search-upload', up.jobStageDirOf(job.key, dir).split(path.sep).pop(), 'Ada Lovelace Resume.pdf'));
    assert.equal(r.json.name, 'Ada Lovelace Resume.pdf');
    assert.equal(fs.readFileSync(r.json.staged, 'utf8'), '%PDF-1.4 ada');
    assert.equal(fs.statSync(r.json.staged).mode & 0o777, 0o600);
    assert.deepEqual(snapshot(dir), [...before, '.job-search-upload', '.job-search-upload/.gitignore', `.job-search-upload/${up.jobStageDirOf(job.key, dir).split(path.sep).pop()}`, `.job-search-upload/${up.jobStageDirOf(job.key, dir).split(path.sep).pop()}/Ada Lovelace Resume.pdf`].sort());
    assert.equal(fs.readFileSync(path.join(dir, '.job-search-upload', '.gitignore'), 'utf8'), '*\n');
    assert.equal(J('uploads', 'unstage', job.key).code, 0);
    assert.deepEqual(snapshot(dir), before, 'nothing else in the working folder changed');
    assert.equal(fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8'), 'mine');
  } finally { process.env.CLAUDE_PROJECT_DIR = home; }
});

test('the handout names the staged path and the steps; a stop, the last check and the outcome all remove the copy', () => {
  const dir = proj();
  const job = setup(dir);
  store.updateState((s) => { s.approvals[job.key] = { sheetHash: 'h' }; });
  try {
    J('batch', 'open');
    const h = J('apply', 'next').json.handout;
    assert.equal(h.resume, path.join(dir, '.job-search-upload', up.jobStageDirOf(job.key, dir).split(path.sep).pop(), 'Ada Lovelace Resume.pdf'), 'the handout path is the one J uploads stage writes');
    assert.equal(J('uploads', 'stage', job.key).json.staged, h.resume);
    J('uploads', 'unstage', job.key);
    assert.equal(h.stage, `J uploads stage ${job.key}`);
    assert.equal(h.unstage, `J uploads unstage ${job.key}`);
    for (const later of [['may-submit', h.step, 'h'], ['stop', job.key, '--step', h.step, '--kind', 'unknown_field'], ['submitted', job.key], ['ops', JSON.stringify([{ op: 'transition', key: job.key, to: 'submitted' }])]]) {
      store.updateState((s) => { s.applications = []; s.jobs[job.key].status = 'apply_ready'; });
      J('uploads', 'stage', job.key);
      assert.ok(fs.existsSync(path.join(dir, '.job-search-upload')));
      J(...later);
      assert.equal(fs.existsSync(path.join(dir, '.job-search-upload')), false, later.slice(0, 2).join(' '));
    }
  } finally { process.env.CLAUDE_PROJECT_DIR = home; }
});

test('a late result of an earlier step never removes the copy that the current step staged', () => {
  const dir = proj();
  const job = setup(dir);
  store.updateState((s) => { s.approvals[job.key] = { sheetHash: 'h' }; });
  try {
    J('batch', 'open');
    const old = J('apply', 'next').json.handout;
    store.updateState((s) => { s.jobs[job.key].inFlight.at = new Date(Date.now() - 3600000).toISOString(); });
    const h = J('apply', 'next').json.handout;
    const { staged } = J('uploads', 'stage', job.key).json;
    for (const [why, ...late] of [['step_over', 'stop', job.key, '--step', old.step, '--kind', 'captcha'], ['no_step', 'stop', job.key, '--kind', 'captcha'], ['step_over', 'may-submit', old.step, 'h']]) {
      assert.equal(J(...late).json.why, why, late.join(' '));
      assert.ok(fs.existsSync(staged), late.join(' '));
    }
    J('stop', job.key, '--step', h.step, '--kind', 'captcha');
    assert.equal(fs.existsSync(staged), false);
  } finally { process.env.CLAUDE_PROJECT_DIR = home; }
});

test('a link or a file by that name is refused and never followed; an unwritable folder says why and stages nothing', () => {
  const dir = proj();
  const job = setup(dir);
  const outside = tmp('outside-');
  try {
    fs.symlinkSync(outside, path.join(dir, '.job-search-upload'));
    const a = J('uploads', 'stage', job.key);
    assert.equal(a.json.staged, null);
    assert.deepEqual(fs.readdirSync(outside), [], 'the link was not followed');
    J('batch', 'open');
    J('apply', 'next');
    assert.ok(fs.lstatSync(path.join(dir, '.job-search-upload')).isSymbolicLink(), 'a link is left alone by the cleanup');
    fs.rmSync(path.join(dir, '.job-search-upload'));
    fs.writeFileSync(path.join(dir, '.job-search-upload'), 'a file');
    assert.match(J('uploads', 'stage', job.key).json.why, /is a file/);
    fs.rmSync(path.join(dir, '.job-search-upload'));
    // unwritable
    fs.chmodSync(dir, 0o500);
    if (process.getuid && process.getuid() !== 0) {
      const b = J('uploads', 'stage', job.key);
      assert.equal(b.json.staged, null);
      assert.match(b.json.why, /cannot be written/);
    }
  } finally { fs.chmodSync(dir, 0o700); process.env.CLAUDE_PROJECT_DIR = home; }
});

test('a resume the person attaches themselves: a form they submit is done without it, and one the skill submits is not sent', () => {
  for (const [fillOnly, why] of [[true, undefined], [false, 'left_blank']]) {
    const job = setup(proj());
    store.updateState((s) => { s.approvals[job.key] = { sheetHash: 'h' }; s.jobs[job.key].fillOnly = fillOnly; });
    try {
      J('batch', 'open');
      const h = J('apply', 'next').json.handout;
      const page = ['--tab', 't1', '--url', h.url, '--read', '[]'];
      assert.equal(J('sheet', 'check', job.key, '--live', '[]', '--step', h.step, '--tab', 't1').code, 0);
      const r = J(...(fillOnly ? ['fill', 'done', h.step] : ['may-submit', h.step, 'h']), ...page);
      assert.equal(r.json.why, why, r.stdout);
      if (fillOnly) assert.deepEqual(store.loadState().jobs[job.key].fillReady.blank, ['Resume/CV']);
    } finally { process.env.CLAUDE_PROJECT_DIR = home; }
  }
});

test('fields the person fills themselves: a named form they submit is filled without them, and one the skill submits never starts', () => {
  const open = [{ id: 'letter', label: 'Cover letter', file: true }, { id: 'policy', label: 'I have read the policy', ack: 'legal' }];
  for (const fillOnly of [true, false]) {
    const job = setup(proj());
    store.updateState((s) => {
      s.approvals[job.key] = { sheetHash: 'h' };
      const j = s.jobs[job.key];
      Object.assign(j, { fillOnly, status: 'prepared', parked: { key: job.key, reasons: ['needs_facts'] } });
      Object.assign(j.sheet, { passed: false, unanswered: open });
    });
    try {
      J('batch', 'open');
      assert.equal(J('apply', 'next', '--all').json.handout, null, 'nobody said to go on without them');
      const h = J('apply', 'next', job.key).json.handout;
      if (!fillOnly) { assert.equal(h, null); continue; }
      const page = ['--tab', 't1', '--url', h.url, '--read', '[]'];
      assert.equal(J('sheet', 'check', job.key, '--live', '[]', '--step', h.step, '--tab', 't1').code, 0);
      assert.equal(J('fill', 'done', h.step, ...page).code, 0);
      const now = store.loadState().jobs[job.key];
      assert.deepEqual([now.fillReady.blank, now.parked], [['Resume/CV', 'Cover letter', 'I have read the policy'], null]);
      assert.equal(J('ask', 'facts').json.count, 0, 'they are not asked for what they kept');
      const { questions, openFields } = J('ask', 'approval', '--key', job.key).json;
      assert.deepEqual([questions, openFields], [[], ['Cover letter', 'I have read the policy']], 'no offer to send what cannot be sent');
      assert.equal(J('submitted', job.key).code, 0, 'they finished it and submitted it');
      const { sent, filled } = J('report').json;
      assert.deepEqual([sent.map((x) => [x.key, x.confirmation]), filled], [[[job.key, 'the person said so']], undefined]);
      assert.equal(store.loadState().applications.filter((a) => a.key === job.key).length, 1, 'the duplicate check knows it');
    } finally { process.env.CLAUDE_PROJECT_DIR = home; }
  }
});
