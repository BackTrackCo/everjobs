import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const imp = await import('../../skills/everjobs-start/scripts/lib/import.mjs');
const approval = await import('../../skills/everjobs-start/scripts/lib/approval.mjs');
const uploads = await import('../../skills/everjobs-start/scripts/lib/uploads.mjs');
const empty = { rules: [], lessons: [] };
const J = (...a) => runJobs(home, a);
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

// Fixtures built from a generic table: companies and titles that belong to no person.
const ROWS = [
  { company: 'Acme', title: 'Software Engineer', url: 'https://boards.greenhouse.io/acme/jobs/111', appliedAt: '2026-10-01' },
  { company: 'Globex', title: 'Backend Engineer', appliedAt: '2026-06-15' },
  { company: 'Initech', title: 'Platform Engineer' },
];
const write = (rows) => { const f = path.join(tmp('imp-'), 'applied.json'); fs.writeFileSync(f, JSON.stringify(rows)); return f; };

test('import applied adds the jobs with an import id, and a repeat adds nothing', () => {
  reset();
  const r = J('import', 'applied', '--file', write(ROWS));
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.json.id, /^imp-[0-9a-f]{8}$/);
  assert.equal(r.json.added, 3);
  assert.equal(r.json.undo, `J import undo ${r.json.id}`);
  const apps = store.loadState().applications;
  assert.deepEqual(apps.map((a) => a.source), ['import', 'import', 'import']);
  assert.equal(apps[0].key, 'https://boards.greenhouse.io/acme/jobs/111');
  assert.equal(apps[0].at, '2026-10-01T00:00:00.000Z');
  const again = J('import', 'applied', '--file', write(ROWS));
  assert.equal(again.json.added, 0);
  assert.equal(again.json.skipped.length, 3);
  assert.equal(store.loadState().applications.length, 3);
  assert.equal(J('import', 'list').json.imports.length, 2);
});

test('dedupe: an imported applied job is never applied to again, by link or by company and title at any age', () => {
  reset();
  J('import', 'applied', '--file', write(ROWS));
  // the same job comes back from a search under its own link
  const same = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/111', status: 'apply_ready', company: 'Acme', title: 'Software Engineer' });
  // the same company and title under another link, applied to eight months ago (outside the 90-day window of a normal application)
  const other = mkJob({ key: 'https://jobs.lever.co/globex/zzz', status: 'apply_ready', company: 'GLOBEX', title: 'Backend  Engineer' });
  const fresh = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/222', status: 'apply_ready', company: 'Acme', title: 'Staff Engineer' });
  for (const j of [same, other, fresh]) j.sheet = { hash: 'h', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [] };
  store.updateState((s) => { for (const j of [same, other, fresh]) s.jobs[j.key] = j; });
  const may = (j) => approval.maySubmit(store.loadState(), {}, empty, j.key, 'h', true);
  assert.equal(may(same).why, 'already_applied');
  assert.equal(may(other).why, 'already_applied');
  assert.notEqual(may(fresh).why, 'already_applied', 'a different title at the same company is a different job');
});

test('import undo removes exactly that import, and only that', () => {
  reset();
  const first = J('import', 'applied', '--file', write(ROWS)).json;
  const second = J('import', 'applied', '--file', write([{ company: 'Umbrella', title: 'Engineer' }])).json;
  assert.equal(store.loadState().applications.length, 4);
  const u = J('import', 'undo', first.id);
  assert.deepEqual([u.json.undone, u.json.removed], [first.id, 3]);
  assert.deepEqual(store.loadState().applications.map((a) => a.importId), [second.id]);
  assert.equal(J('import', 'undo', first.id).code, 2, 'a second undo has nothing to undo');
  assert.equal(J('import', 'undo').code, 2);
  const mine = store.loadState();
  assert.equal(imp.listImports(mine).length, 1);
});

// ---- a resume file for each job ---------------------------------------------------------------
test('a resume file made for one job is the one that job\'s form takes; every other job keeps the profile resume', () => {
  reset();
  const proj = tmp('cc-proj-');
  process.env.CLAUDE_PROJECT_DIR = proj;
  const base = path.join(tmp('cv-'), 'Base Resume.pdf');
  fs.writeFileSync(base, '%PDF base');
  J('resume', 'set', '--file', base);
  const field = { label: 'Resume/CV', tag: 'upload' };
  const mk = (n) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'apply_ready', company: 'Acme', sheet: { hash: 'h', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [field] } });
  const a = mk(1);
  const b = mk(2);
  store.updateState((s) => { s.jobs[a.key] = a; s.jobs[b.key] = b; });
  const tailored = path.join(tmp('cv-'), 'Tailored for Acme.pdf');
  fs.writeFileSync(tailored, '%PDF tailored');
  const set = J('resume', 'job', a.key, '--file', tailored);
  assert.equal(set.code, 0, set.stdout);
  assert.equal(fs.readFileSync(set.json.resumeFile, 'utf8'), '%PDF tailored');
  assert.equal(fs.statSync(set.json.resumeFile).mode & 0o777, 0o600);
  const sa = J('uploads', 'stage', a.key);
  assert.equal(sa.json.name, 'Tailored for Acme.pdf');
  assert.equal(fs.readFileSync(sa.json.staged, 'utf8'), '%PDF tailored');
  J('uploads', 'unstage', a.key);
  const sb = J('uploads', 'stage', b.key);
  assert.equal(sb.json.name, 'Base Resume.pdf', 'the other job keeps the profile resume');
  J('uploads', 'unstage', b.key);
  assert.equal(uploads.resumeSourceFor(store.loadState().jobs[a.key], { resumePath: base }), set.json.resumeFile);
  assert.equal(uploads.resumeSourceFor({}, { resumePath: base }), base);
  assert.equal(fs.existsSync(path.join(proj, '.job-search-upload')), false, 'nothing is left in the working folder');
  process.env.CLAUDE_PROJECT_DIR = home;
});

test('a job resume must be a document of the job, never a key, an env file or a password file', () => {
  reset();
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/9', status: 'apply_ready' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const dir = tmp('cv-');
  for (const name of ['.env', 'id_rsa', 'server.pem', 'passwords.txt', 'notes.md', 'api-token.pdf']) {
    const f = path.join(dir, name);
    fs.writeFileSync(f, 'x');
    assert.equal(J('resume', 'job', j.key, '--file', f).code, 2, name);
  }
  assert.equal(J('resume', 'job', j.key, '--file', path.join(dir, 'missing.pdf')).code, 2);
  assert.equal(J('resume', 'job', 'no-such-job', '--file', path.join(dir, 'x')).code, 2);
  assert.equal(J('resume', 'job', j.key).code, 2);
  assert.equal(store.loadState().jobs[j.key].resumeFile, undefined);
});

test('two roles at one generic application URL: importing one of them skips only that role, and a specific posting still matches by its link', () => {
  reset();
  const url = 'https://jobs.acme.test/apply';
  const backend = mkJob({ key: url, status: 'reviewed', company: 'Acme', title: 'Backend Engineer', fit: 90, mark: 'fit' });
  store.updateState((s) => { s.jobs[backend.key] = backend; });
  // the store gives the later role its own key, as a real merge does
  const dd = require_dedupe();
  return dd.then((d) => {
    store.updateState((s) => { d.mergeJobs(s, [{ ...mkJob({ key: url, company: 'Acme', title: 'Frontend Engineer', status: 'new' }), url }], new Date().toISOString()); });
    const st = store.loadState();
    assert.equal(Object.keys(st.jobs).length, 2, 'two roles, two keys');
    const r = J('import', 'applied', '--file', write([{ company: 'Acme', title: 'Frontend Engineer', url }]));
    assert.equal(r.code, 0, r.stdout);
    const after = Object.values(store.loadState().jobs);
    const by = (t) => after.find((j) => j.title === t);
    assert.equal(by('Frontend Engineer').status, 'skipped');
    assert.equal(by('Backend Engineer').status, 'reviewed', 'the other role at the same link is untouched');
    // two rows of one file at the same link, with different titles, both import
    reset();
    const two = J('import', 'applied', '--file', write([{ company: 'Acme', title: 'Backend Engineer', url }, { company: 'Acme', title: 'Frontend Engineer', url }]));
    assert.equal(two.json.added, 2, two.stdout);
    // a specific posting still matches by its link with a reworded title
    reset();
    const specific = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/777', status: 'reviewed', company: 'Acme', title: 'Software Engineer II', fit: 90, mark: 'fit' });
    store.updateState((s) => { s.jobs[specific.key] = specific; });
    J('import', 'applied', '--file', write([{ company: 'Acme', title: 'Software Engineer 2', url: 'https://boards.greenhouse.io/acme/jobs/777' }]));
    assert.equal(store.loadState().jobs[specific.key].status, 'skipped');
  });
});

const require_dedupe = () => import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');

test('a proven posting keeps its match whatever the title wording: two imports of one Greenhouse job, then a search finds it as another title', async () => {
  const d = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
  reset();
  const url = 'https://boards.greenhouse.io/acme/jobs/777';
  J('import', 'applied', '--file', write([{ company: 'Acme', title: 'Software Engineer II', url }]));
  J('import', 'applied', '--file', write([{ company: 'Acme', title: 'Software Engineer 2', url }]));
  store.updateState((s) => { d.mergeJobs(s, [mkJob({ key: url, company: 'Acme', title: 'Software Engineer L2', status: 'new', board: 'greenhouse:acme', sourceId: '777', ats: 'greenhouse' })], new Date().toISOString()); });
  const j = Object.values(store.loadState().jobs)[0];
  assert.equal(j.status, 'skipped');
  assert.ok(j.appliedImport);
});
