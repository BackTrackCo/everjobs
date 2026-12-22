import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const report = await import('../../skills/everjobs-start/scripts/lib/report.mjs');
const writing = await import('../../skills/everjobs-start/scripts/lib/writing.mjs');
const q = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
const lease = await import('../../skills/everjobs-start/scripts/lib/lease.mjs');

const NOW = Date.parse('2026-11-23T12:00:00Z');
const empty = { rules: [], lessons: [] };
const reset = () => { fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'run'), { recursive: true, force: true }); store.updateState((s) => { Object.assign(s, store.emptyState()); }); };
const GH = 'https://boards-api.greenhouse.io/v1/boards';
const ghBoard = (name, jobs) => ({ jobs: jobs.map((j) => ({ id: j.id, title: j.title, company_name: name, location: { name: 'Berlin, Germany' }, first_published: '2026-11-20T00:00:00Z', content: '' })) });

// ---- the search item and the setup card -------------------------------------------------
test('the search item runs free until a pick with Tenjin ready; it carries the setup card flag and only the outdated line; nothing stops', () => {
  const s = store.emptyState();
  s.start = { moneyEligible: true }; // a new install: the money choice is due
  const profile = { search: { role: 'engineer', place: 'Berlin' } };
  const search = () => work.buildWorkList(s, empty, NOW, profile).items.find((i) => i.reason === 'search_due');
  for (const status of ['missing', 'unfunded', 'outdated']) {
    s.tenjin.status = status;
    const i = search();
    assert.equal(i.routed, false);
    assert.equal(i.hint, null, `${status}: no Tenjin line before a pick`);
    assert.equal(i.askTenjin, true);
  }
  s.money = { answer: 'pick', features: ['sources'] };
  assert.match(search().hint.line, /out of date/, 'outdated, with a picked feature it stops: the update line');
  s.tenjin.status = 'ready';
  s.money = null;
  assert.equal(search().routed, false, 'a ready Tenjin with no pick yet runs the free path, and asks');
  s.money = { answer: 'pick', features: ['sources'] };
  const ready = search();
  assert.equal(ready.hint, null);
  assert.equal(ready.routed, true);
  assert.equal(ready.askTenjin, false);
});

test('the money choice is asked once for a new install, never in an unattended run, and a recorded answer ends it', () => {
  reset();
  store.updateState((s) => { s.tenjin.status = 'missing'; s.start = { moneyEligible: true }; });
  lease.claimLease({ holder: 'sess1' });
  const due = (o, st = store.loadState()) => work.askFirst(st, 'daily_search', o) !== null;
  assert.equal(due({}), true);
  assert.equal(due({ unattended: true }), false, 'nobody can answer in an unattended run');
  assert.equal(runJobs(home, ['money', 'pick', 'none']).code, 0);
  assert.equal(due({}), false, 'no second setup choice after an answer');
  assert.match(store.loadState().money.noDay, /^\d{4}-\d{2}-\d{2}$/);
  lease.releaseLease('sess1');
  lease.claimLease({ holder: 'sess2' });
  assert.equal(due({}), false, 'a new watcher lease is not a new session');
  assert.equal(due({}, { tenjin: { status: 'ready' }, start: { moneyEligible: true } }), true, 'a ready Tenjin is asked too');
  assert.equal(due({}, { tenjin: { status: 'missing' }, start: {} }), true, 'an older state with no pick is asked');
});

test('the start never stops for Tenjin: with none installed, the work-list still runs', () => {
  reset();
  runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'engineer', place: 'Berlin' } })]);
  const t = runJobs(home, ['tenjin']);
  assert.equal(t.code, 0);
  assert.equal(t.json.status, 'missing');
  const w = runJobs(home, ['work']);
  assert.ok(w.json.items.some((i) => i.reason === 'search_due' && i.routed === false));
  assert.equal(w.json.notify, null, 'a missing Tenjin is not something that waits on the person');
});

test('the report names no Tenjin line for a job with no employer posting', () => {
  const s = store.emptyState();
  s.tenjin.status = 'missing';
  const j = mkJob({ employerPosting: null, openConfirmed: false, unresolved: 'no_board', applyLinks: ['https://x.test/1'] });
  s.jobs[j.key] = j;
  assert.doesNotMatch(report.renderReport(s, empty, { now: NOW }), /With Tenjin/);
});

// ---- the first report says what was searched ---------------------------
test('the first report line says what was searched, with its source', () => {
  const profile = { search: { role: 'software engineer', roleWords: ['backend', 'platform'], place: 'New York', remote: false, sources: { role: 'resume', place: 'resume' } } };
  const text = report.renderReport(store.emptyState(), empty, { now: NOW, profile });
  assert.match(text, /Searched for software engineer \(backend, platform\) in New York, from your resume; tell me to change it\./);
  const noRemote = report.renderReport(store.emptyState(), empty, { now: NOW, profile: { search: { ...profile.search, remote: true, sources: { role: 'person' } } } });
  assert.match(noRemote, /in New York and remote, from what you told me/);
  assert.equal(runJobs(home, ['profile', 'set', JSON.stringify({ search: { role: 'x', sources: { role: 7 } } })]).code, 2);
});

// ---- facts and EEO hold at their trigger ---------------------------------
test('a missing form fact, or a phone number with no country code, holds only its job as needs_facts, names what is missing, and resumes after the answer', () => {
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/60', status: 'prepared', company: 'Globex' });
  const other = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/61', status: 'prepared' });
  reset();
  store.updateState((s) => { s.jobs[j.key] = j; s.jobs[other.key] = other; });
  runJobs(home, ['profile', 'set', JSON.stringify({ places: ['New York'], facts: { first_name: 'Ada', phone: '(416) 555-0123' }, eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'auto_no_new' })]); // an auto mode holds the job; attended asks in the approval
  const qf = path.join(home, 'qf.json');
  fs.writeFileSync(qf, JSON.stringify([{ label: 'First Name', required: true, type: 'input_text' }, { label: 'Phone', required: false, type: 'input_text' }, { label: 'Are you legally authorized to work in the US?', required: true, type: 'input_text' }]));
  runJobs(home, ['sheet', 'build', j.key, '--questions', qf]);
  assert.equal(runJobs(home, ['sheet', 'check', j.key]).code, 4);
  const held = store.loadState().jobs[j.key];
  assert.deepEqual(held.parked.reasons, ['needs_facts']);
  assert.deepEqual(held.missingFacts.sort(), ['Are you legally authorized to work in the US?', 'phone'], 'the right to work is the writer\'s or the person\'s answer for this job, never a stored fact');
  assert.equal(store.loadState().jobs[other.key].parked, null, 'only its own job holds');
  const w = runJobs(home, ['work', '--commit']);
  assert.match(w.json.notify, /2 questions wait for your answers/, 'one push says how many questions wait');
  assert.equal(runJobs(home, ['work', '--commit']).json.notify, null, 'one notification');
  // the answer comes, and the job goes back in the queue by itself
  assert.equal(runJobs(home, ['answer', 'add', '--label', 'Are you legally authorized to work in the US?', '--value', 'Yes', '--key', j.key]).code, 0);
  // every way to give a number refuses one with no country code, and says so
  runJobs(home, ['ask', 'facts']);
  const field = store.loadState().jobs[j.key].questions.find((x) => x.label === 'Phone').id;
  for (const door of [['fact', 'set', 'phone', '1 416 555 0123'], ['facts', 'answer', 'fact:phone', '0014165550123'], ['approve', j.key, '--facts', '{"phone":"416-555-0123"}'], ['answer', 'add', '--key', j.key, '--label', field, '--value', '555-0123']]) {
    const no = runJobs(home, door);
    assert.deepEqual([no.code, /country code/.test(no.json.error)], [2, true], door.join(' '));
  }
  assert.equal(runJobs(home, ['fact', 'set', 'phone', '+1 416 555 0123']).json.resumed, 1);
  assert.equal(store.loadState().jobs[j.key].parked, null);
  // a form that waits takes a changed fact
  const phone = () => store.loadState().jobs[j.key].sheet.fields.find((f) => f.label === 'Phone').value;
  assert.equal(phone(), '+1 416 555 0123');
  runJobs(home, ['fact', 'set', 'phone', '+49 151 00000000']);
  assert.equal(phone(), '+49 151 00000000');
  runJobs(home, ['sheet', 'build', j.key, '--questions', qf]);
  assert.equal(runJobs(home, ['sheet', 'check', j.key]).code, 0);
});

test('the required voluntary demographic answers are asked at the first form that has them, and the held job resumes once its fields are answered from the person\'s text', () => {
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/62', status: 'prepared' });
  reset();
  store.updateState((s) => { s.jobs[j.key] = j; });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), { force: true });
  runJobs(home, ['profile', 'set', JSON.stringify({ facts: { first_name: 'Ada' } })]);
  const qf = path.join(home, 'qe.json');
  fs.writeFileSync(qf, JSON.stringify([{ label: 'First Name', required: true, type: 'input_text' }, { label: 'Gender', required: true, type: 'input_text' }]));
  runJobs(home, ['sheet', 'build', j.key, '--questions', qf]);
  assert.equal(runJobs(home, ['sheet', 'check', j.key]).code, 4);
  assert.deepEqual(store.loadState().jobs[j.key].parked.reasons, ['eeo_missing']);
  const r = runJobs(home, ['profile', 'set', JSON.stringify({ eeoText: 'Decline every voluntary demographic question (test placeholder).' })]);
  assert.equal(r.json.resumed, 0, 'the text alone does not answer the form: the job stays held and listed');
  assert.deepEqual(store.loadState().jobs[j.key].parked.reasons, ['eeo_missing']);
  assert.equal(runJobs(home, ['eeo', 'answer', j.key, 'Gender', 'Decline to self-identify']).code, 0);
  runJobs(home, ['sheet', 'build', j.key, '--questions', qf]);
  assert.equal(runJobs(home, ['sheet', 'check', j.key]).code, 0);
  assert.equal(store.loadState().jobs[j.key].parked, null, 'the answered sheet lifts the hold');
});

test('no question can only be answered inside an open batch: every answer command works outside, and the batch closes first', () => {
  const b = awaitBatch();
  assert.equal(b, true);
});
function awaitBatch() {
  reset();
  runJobs(home, ['batch', 'open', '--unattended']);
  const refused = runJobs(home, ['fact', 'set', 'school', 'Example University']);
  runJobs(home, ['batch', 'close']);
  const ok = runJobs(home, ['fact', 'set', 'school', 'Example University']);
  return refused.code === 4 && ok.code === 0;
}

// ---- no board is added by itself ------------------------
const watchSrc = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'scripts', 'lib', 'store.mjs'), 'utf8');
const profileOf = () => JSON.parse(fs.readFileSync(path.join(process.env.HOME, '.tenjin-skills', 'job-search', 'profile.json'), 'utf8'));

test('a job passing review with an exact or confirmed posting adds no board', () => {
  reset();
  const ok = mkJob({ key: 'https://boards.greenhouse.io/figma/jobs/1', status: 'new', company: 'Figma', employerPosting: { url: 'https://boards.greenhouse.io/figma/jobs/1', system: 'greenhouse', token: 'figma', jobId: '1', confidence: 'exact' } });
  store.updateState((s) => { s.jobs[ok.key] = ok; });
  store.applyOps([{ op: 'transition', key: ok.key, to: 'reviewed' }]);
  const s = store.loadState();
  assert.equal(s.found, undefined);
  assert.doesNotMatch(watchSrc, /addFoundBoard/);
});

test('old automatic state is cleaned by upkeep and the skill runs; no tip, no question asks for watched companies', () => {
  reset();
  const file = path.join(process.env.HOME, '.tenjin-skills', 'job-search', 'state.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...st, found: [], removedBoards: ['x'] }));
  assert.equal(runJobs(home, ['report', '--all']).code, 0, 'the skill runs with the old fields in place');
  assert.equal(runJobs(home, ['start', 'status']).code, 0);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).found, undefined, 'the dead field is gone');
  fs.writeFileSync(file, JSON.stringify(st));
  assert.doesNotMatch(runJobs(home, ['report', '--all']).stdout, /Tip: you can paste/);
});

// ---- intros -------------------------------------------------------------------
test('intros: one writer call per job for the contacts with a channel, checked per channel, never sent, no consent gate', () => {
  reset();
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/70', company: 'Acme', status: 'reviewed' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const c = (over) => ({ op: 'contact', key: j.key, name: 'Bo', title: 'VP', sourceUrl: 'https://acme.test/team', how: 'X DM', cares: 'dev tools', channel: 'x', ...over });
  store.applyOps([c({}), c({ name: 'Cy', channel: 'email', how: 'cy@acme.test' }), c({ name: 'Di', channel: undefined, how: 'unknown' })]);
  const profile = { facts: { first_name: 'Ada', email: 'ada@example.com' }, resumeText: 'Ada builds compilers.' };
  const req = writing.buildIntroRequest({ job: j, profile, contacts: store.loadState().contacts[j.key], rulesText: '' });
  assert.equal(req.model, 'opus');
  const { contacts: recipients } = JSON.parse(req.prompt.split('<data>')[1].split('</data>')[0]);
  assert.deepEqual(recipients.map((r) => [r.name, r.channel]), [['Bo', 'x'], ['Cy', 'email']]);
  assert.ok(!req.prompt.includes('cy@acme.test'));
  assert.throws(() => writing.buildIntroRequest({ job: j, profile, contacts: [{ name: 'Di' }], rulesText: '' }), /no contact with a channel/);
  const r = writing.parseIntroResult('```json\n{"Bo": {"text": "Hi Bo, I like your dev tools work."}, "Cy": {"subject": "Dev tools", "text": "Hello Cy, a short note."}}\n```');
  const ops = Object.entries(r).map(([name, v]) => ({ op: 'intro', key: j.key, name, subject: v.subject, text: v.text }));
  store.applyOps(ops);
  const contacts = store.loadState().contacts[j.key];
  assert.deepEqual(contacts[0].intro.channel, 'x');
  assert.equal(contacts[1].intro.subject, 'Dev tools');
  assert.equal(contacts[2].intro, undefined);
  assert.ok(contacts[0].intro.writtenAt && contacts[0].intro.sources[0] === 'https://acme.test/team');
});

test('intro length checks per channel; no consent gate and no hold', () => {
  reset();
  const j = mkJob({ key: 'https://boards.greenhouse.io/acme/jobs/71' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  store.applyOps([{ op: 'contact', key: j.key, name: 'Bo', sourceUrl: 'https://a.test/b', how: 'x', cares: 'y', channel: 'x' }, { op: 'contact', key: j.key, name: 'Cy', sourceUrl: 'https://a.test/c', how: 'x', cares: 'y', channel: 'email' }]);
  assert.throws(() => store.applyOps([{ op: 'intro', key: j.key, name: 'Bo', text: 'x'.repeat(301) }]), /under 300 characters/);
  assert.throws(() => store.applyOps([{ op: 'intro', key: j.key, name: 'Cy', text: 'short' }]), /subject line/);
  assert.throws(() => store.applyOps([{ op: 'intro', key: j.key, name: 'Cy', subject: 's', text: Array(121).fill('w').join(' ') }]), /120 words/);
  assert.throws(() => store.applyOps([{ op: 'intro', key: j.key, name: 'Nobody', text: 'x' }]), /no such contact/);
  store.applyOps([{ op: 'intro', key: j.key, name: 'Cy', subject: 's', text: Array(120).fill('w').join(' ') }, { op: 'intro', key: j.key, name: 'Bo', text: 'y'.repeat(300) }]);
  assert.ok(store.loadState().contacts[j.key].every((c) => c.intro));
  assert.equal(store.loadState().held.length, 0);
  assert.equal(JSON.stringify(store.loadState().parked || null), 'null');
  assert.throws(() => store.applyOps([{ op: 'contact', key: j.key, name: 'Z', sourceUrl: 'https://a.test/z', how: 'x', cares: 'y', channel: 'carrier pigeon' }]), /channel/);
});

// ---- consent changes are visible (safety without a hook) -----------------------------------
test('every consent change and writing approval gets a notification and a report line', () => {
  reset();
  runJobs(home, ['profile', 'set', JSON.stringify({ eeoText: 'Decline every voluntary demographic question (test placeholder).', places: ['Berlin'], unattended: { minScore: 70 } })]);
  runJobs(home, ['consent', 'record', 'unattended']);
  const w = runJobs(home, ['work', '--commit']);
  assert.match(w.json.notify, /consent changed: unattended consent recorded/);
  assert.equal(runJobs(home, ['work', '--commit']).json.notify, null, 'once');
  runJobs(home, ['consent', 'revoke', 'unattended']);
  assert.match(runJobs(home, ['work', '--commit']).json.notify, /unattended consent revoked/);
  const text = runJobs(home, ['report']).stdout;
  assert.match(text, /## Consent changes/);
  assert.match(text, /unattended consent recorded/);
  assert.match(text, /unattended consent revoked/);
  assert.doesNotMatch(runJobs(home, ['report']).stdout, /## Consent changes/, 'shown once, then acknowledged');
});

// ---- no DeepSeek, no guard, no model switch ------------------------------------
test('the skill asks nothing about DeepSeek, reads no Tenjin setting, and has no hook', () => {
  const root = path.join(import.meta.dirname, '..', '..');
  const files = ['README.md', 'skills/everjobs-start/SKILL.md', ...fs.readdirSync(path.join(root, 'skills/everjobs-start/references')).map((f) => `skills/everjobs-start/references/${f}`), ...fs.readdirSync(path.join(root, 'skills/everjobs-start/scripts/lib'), { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => `skills/everjobs-start/scripts/lib/${f}`), 'skills/everjobs-start/scripts/jobs.mjs'];
  for (const f of files) {
    const t = fs.readFileSync(path.join(root, f), 'utf8');
    assert.doesNotMatch(t, /deepseek_on|subagents off|config subagents|DeepSeek subagents/i, f);
    assert.doesNotMatch(t, /guard_missing|guard install|guard selftest|guard uninstall|settings hook|PreToolUse/i, f.endsWith('CHANGES.md') ? '' : f);
  }
  assert.equal(fs.existsSync(path.join(root, 'skills/everjobs-start/scripts/lib/guard.mjs')), false);
  assert.equal(fs.existsSync(path.join(root, 'skills/everjobs-start/scripts/lib/batch.mjs')), true);
});

test('SKILL.md: no model or effort in the frontmatter; no question in an unattended turn', () => {
  const skill = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'SKILL.md'), 'utf8');
  const fm = /^---\n([\s\S]*?)\n---/.exec(skill)[1];
  assert.doesNotMatch(fm, /^(model|effort):/m);
  assert.match(skill, /never in an unattended turn/i);
});
