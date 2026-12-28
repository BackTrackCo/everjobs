import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fieldMapOf, mkJob, runJobs, tmpHome, byLabelSheet, oldJob } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const dedupe = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
const { noteOf, setNote } = await import('../../skills/everjobs-start/scripts/lib/prefs.mjs');
const { verdictStale, wantsVersion } = await import('../../skills/everjobs-start/scripts/lib/wants.mjs');
const J = (...a) => runJobs(home, a);
const dir = path.join(home, '.tenjin-skills', 'job-search');
const profileFile = path.join(dir, 'profile.json');
const writeProfile = (p) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(profileFile, JSON.stringify(p)); };
const readProfile = () => JSON.parse(fs.readFileSync(profileFile, 'utf8'));
const reset = () => { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); store.updateState((s) => { Object.assign(s, store.emptyState()); }); };
const patchState = (fn) => { const f = path.join(dir, 'state.json'); const s = JSON.parse(fs.readFileSync(f, 'utf8')); fn(s); fs.writeFileSync(f, JSON.stringify(s)); };

test('with nothing needed, start status prints no upkeep', () => {
  reset();
  writeProfile({ resumeText: 'Ana Rivera\nPM', facts: { first_name: 'Ana', last_name: 'Rivera' } });
  const r = J('start', 'status');
  assert.equal(r.code, 0);
  assert.equal(r.json.upkeep, undefined);
});

test('an email in the resume is saved as a fact by code, once', () => {
  reset();
  writeProfile({ resumeText: 'Ana Rivera\nana@example.com', facts: { first_name: 'Ana', last_name: 'Rivera' } });
  assert.match(J('start', 'status').json.upkeep.notes, /ana@example\.com/);
  assert.equal(readProfile().facts.email, 'ana@example.com');
  assert.match(J('start', 'status').json.upkeep.notes, /ana@example\.com/, 'the line stays until it is said');
  J('notes', 'seen');
  assert.equal(J('start', 'status').json.upkeep, undefined);
});

test('an old state field no longer stops the skill: code removes it and says so once, then it is gone', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana' } });
  patchState((s) => { s.found = ['x']; s.uploads = true; s.jobs = { a: { key: 'a', linkedinShownAt: 5, applyVia: 'linkedin' } }; });
  const r = J('start', 'status');
  assert.equal(r.code, 0);
  assert.match(r.json.upkeep.notes, /moved saved job records/);
  const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  assert.equal(st.found, undefined);
  assert.equal(st.jobs.a.siteShownAt, 5);
  assert.equal(st.jobs.a.applyVia, 'site');
  J('notes', 'seen');
  assert.equal(J('start', 'status').json.upkeep, undefined, 'a finished item is not listed again');
});

test('a job stopped for the old writing consent is no stop any more: the report asks for the yes with its answer', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana' } });
  const j = mkJob({ key: 'a', status: 'apply_ready', company: 'Initech', title: 'Eng', parked: { key: 'a@h', reasons: ['writing_needs_yes'] }, sheet: { hash: 'h', passed: true, fields: [{ label: 'Why us?', value: 'Because we both like small tools.', tag: 'new_writing', required: true }] } });
  patchState((s) => { s.jobs = { a: j }; });
  J('start', 'status');
  assert.equal(store.loadState().jobs.a.parked, null);
  assert.match(J('report').stdout, /Need your yes \(1\)[^#]*Because we both like small tools\./);
});

test('an old profile field no longer stops the skill; a write that saves one is still refused', () => {
  reset();
  writeProfile({ careerOps: true, apply: { where: 'linkedin', source: 'person' }, facts: { first_name: 'Ana' } });
  const r = J('start', 'status');
  assert.equal(r.code, 0);
  assert.match(r.json.upkeep.notes, /profile fields/);
  const p = readProfile();
  assert.equal(p.careerOps, undefined);
  assert.equal(p.apply.where, 'site');
  const again = J('profile', 'set', JSON.stringify({ careerOps: true }));
  assert.equal(again.code, 2);
  assert.match(again.json.error, /old field/);
});

test('an old copy of the search in the unattended rules is deleted: a copy that matched keeps sending automatically and its consent, one that differed turns it off with a line in the notes until J notes seen', async () => {
  const { consentStatus, recordConsent } = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const { loadOverlay } = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
  const base = { applyMode: 'auto_no_new', places: ['Berlin', 'Munich'], search: { role: 'Software Engineer' }, facts: { first_name: 'Ana' } };
  const saved = (copy) => {
    reset();
    const p = { ...base, unattended: { ...copy, hosts: ['*'] } };
    writeProfile(p);
    store.updateState((s) => { recordConsent(s, p); }); // the yes on file, given under the copy
    assert.deepEqual(consentStatus(store.loadState(), readProfile(), loadOverlay()), { ok: true });
    patchState((s) => { delete s.upkeepStamp; }); // as after an update
  };
  // as main's setup wrote it: the same places, remote and role as the search
  saved({ roles: ['software engineer', 'backend'], places: ['Munich', 'Berlin'], remote: false });
  assert.equal(J('start', 'status').json.upkeep, undefined, 'no line');
  assert.deepEqual([readProfile().applyMode, readProfile().unattended], ['auto_no_new', undefined]);
  assert.deepEqual(consentStatus(store.loadState(), readProfile(), loadOverlay()), { ok: true }, 'the consent stays');
  // narrower than the search ("only Berlin"): jobs in Munich would now go out with no yes
  saved({ roles: ['software engineer'], places: ['Berlin'], remote: false });
  const notes = `What changed in this update:\n- Sending automatically now follows your search: Berlin and Munich. Before, it only sent jobs in Berlin, so I turned it off. Say "send automatically" to turn it back on for Berlin and Munich, or tell me to search only Berlin.`;
  assert.equal(J('start', 'status').json.upkeep.notes, notes);
  assert.deepEqual([readProfile().applyMode, readProfile().unattended], ['attended', undefined]);
  assert.equal(J('work').json.notes, notes, 'a later command still shows it');
  assert.equal(J('notes', 'seen').code, 0);
  assert.equal(J('work').json.notes, undefined, 'said, then gone');
  // other roles than the search's: the line names them
  saved({ roles: ['backend'], places: ['Munich', 'Berlin'], remote: false });
  assert.equal(J('start', 'status').json.upkeep.notes, `What changed in this update:\n- Sending automatically now follows your search: Berlin and Munich. Before, it only sent backend jobs. Your search is Software Engineer, so I turned it off. Say "send automatically" to turn it back on for Berlin and Munich, or tell me what to change.`);
  assert.equal(readProfile().applyMode, 'attended');
});

test('a woken round that reads the update first turns sending automatically off but leaves the line for the person\'s turn', async () => {
  const { recordConsent } = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const { loadOverlay } = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
  const watcher = await import('../../skills/everjobs-start/scripts/lib/watcher.mjs');
  reset();
  const p = { applyMode: 'auto_no_new', places: ['Berlin', 'Munich'], search: { role: 'Software Engineer' }, facts: { first_name: 'Ana' }, unattended: { roles: ['software engineer'], places: ['Berlin'], remote: false } };
  writeProfile(p);
  store.updateState((s) => { recordConsent(s, p); });
  patchState((s) => { delete s.upkeepStamp; }); // as after an update
  const woken = J('batch', 'open', '--unattended');
  assert.equal(woken.code, 0, woken.stdout);
  assert.equal((woken.json.upkeep || {}).notes, undefined, 'nobody reads a woken turn');
  assert.equal(readProfile().applyMode, 'attended');
  J('batch', 'close');
  const w = await watcher.runWatcher({ holder: 'h1', write: () => {}, maxTicks: 1, sleep: async () => {}, tickImpl: async () => ({ lines: [], stop: false }) });
  assert.notEqual(w.reason, 'notes_unseen');
  assert.equal(J('work').json.notes, `What changed in this update:\n- Sending automatically now follows your search: Berlin and Munich. Before, it only sent jobs in Berlin, so I turned it off. Say "send automatically" to turn it back on for Berlin and Munich, or tell me to search only Berlin.`, 'the person\'s next turn says it');
  J('notes', 'seen');
  assert.equal(J('work').json.notes, undefined);
});

test('a saved Berlin-only limit turns automatic sending off on the first status even in an open batch', async () => {
  reset();
  const { recordConsent } = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const p = { applyMode: 'auto_write', places: ['Berlin', 'Munich'], unattended: { places: ['Berlin'] } };
  writeProfile(p);
  store.updateState((s) => {
    recordConsent(s, p);
    s.batch = { mode: 'unattended', touchedAt: new Date().toISOString() };
  });
  assert.equal(J('start', 'status').code, 0);
  assert.equal(readProfile().applyMode, 'attended', 'the update cannot start sending in Munich');
  assert.equal(J('batch', 'close').code, 0);
});

test('an update moves a fully auto (auto_write) profile to Send automatically with both permissions, so it does what fully auto did; the mode cannot be set again', async () => {
  reset();
  writeProfile({ applyMode: 'auto_no_new', places: ['Berlin'], facts: { first_name: 'Ana' } });
  J('consent', 'record', 'unattended');
  const consentBefore = store.loadState().consent.unattended;
  writeProfile({ ...readProfile(), applyMode: 'auto_write' }); // a profile saved by the version that had fully auto
  patchState((s) => { delete s.upkeepStamp; }); // as after an update
  const r = J('start', 'status');
  assert.equal(r.code, 0);
  assert.match(r.json.upkeep.notes, /profile fields/);
  const p = readProfile();
  assert.deepEqual([p.applyMode, [...p.autoAllow].sort()], ['auto_no_new', ['answers', 'terms']]);
  assert.deepEqual(store.loadState().consent.unattended, consentBefore, 'the consent stays');
  // as fully auto did: it agrees to a legal term on the form, and a new answer goes with no yes
  const { buildSheet } = byLabelSheet(await import('../../skills/everjobs-start/scripts/lib/sheet.mjs'));
  const { needsYes } = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const TERMS = 'I have read and agree to the Privacy Notice';
  const job = mkJob({ status: 'prepared', fieldMap: { ...fieldMapOf(), [store.normLabel(TERMS)]: { source: 'legal' } } });
  const sheet = buildSheet({ job, questions: [{ label: TERMS, required: true, type: 'multi_value_single_select', options: ['I agree'] }], profile: p });
  assert.deepEqual([sheet.unanswered, sheet.fields.map((f) => [f.label, f.tag])], [[], [[TERMS, 'ack']]]);
  const answer = mkJob({ action: 'send', sheet: { fields: [{ label: 'Why us?', value: 'text', tag: 'new_writing', required: true }] } });
  assert.equal(needsYes(answer, p, { rules: [] }), null);
  for (const args of [['profile', 'set', JSON.stringify({ applyMode: 'auto_write' })], ['start', 'record', '--mode', 'auto_write']]) assert.equal(J(...args).code, 2, args.join(' '));
});

test('old limits for sending automatically stay saved, and the main session is told to put them in the note; what an older setup wrote for everyone says nothing; the lowest score stays for emails', async () => {
  const { aloneFailure, recordConsent, consentStatus, dryRunDone } = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const goes = () => { const profile = readProfile(); return aloneFailure({ job: mkJob({ status: 'apply_ready', fit: 80, mark: 'fit', action: 'send', wantsFor: wantsVersion(profile) }), state: store.loadState(), profile, overlay: { rules: [] }, now: Date.now(), taken: 0 }); };
  const update = (unattended, note = 'Backend roles.') => {
    reset();
    const p = { applyMode: 'auto_no_new', places: ['Berlin'], facts: { first_name: 'Ana' }, unattended };
    writeProfile(p);
    setNote(note);
    const read = mkJob({ status: 'reviewed', fit: 80, mark: 'fit', action: 'send', wantsFor: wantsVersion(p) });
    store.updateState((s) => { s.jobs[read.key] = read; recordConsent(s, p); s.consent.dryRun = { records: [{ key: 'd' }], confirmedAt: 'x' }; });
    patchState((s) => { delete s.upkeepStamp; });
    const { upkeep } = J('start', 'status').json;
    assert.deepEqual([noteOf(), consentStatus(store.loadState()).ok, dryRunDone(store.loadState())], [note, true, true], 'code writes nothing into the note, and the yes and the test form stay');
    return { todo: ((upkeep || {}).todo || []).find((t) => t.id === 'old_limits'), kept: readProfile().unattended, emails: readProfile().emailMinScore, readAgain: verdictStale(read, readProfile()) };
  };
  const own = update({ minScore: 85, excludeLevels: ['intern', 'junior'], hosts: ['greenhouse', 'lever'] });
  assert.match(own.todo.do, /score under 85[^]*intern[^]*junior[^]*other than greenhouse or lever/);
  assert.deepEqual([own.kept.minScore, own.emails], [85, 85]);
  assert.equal(goes(), 'review_due', 'nothing goes out on its own before the limits are in the note');
  store.updateState((s) => { for (const j of Object.values(s.jobs)) Object.assign(j, { status: 'apply_ready', sheet: { hash: 'h', passed: true, fields: [] } }); });
  assert.match(J('report').stdout, /being read again/, 'and the report does not say it goes next');
  assert.equal(J('profile', 'set', '{"unattended": null}').code, 0);
  assert.equal(goes(), null);
  patchState((s) => { delete s.upkeepStamp; });
  assert.equal(((J('start', 'status').json.upkeep || {}).todo || []).some((t) => t.id === 'old_limits'), false, 'removed: not asked again');
  assert.deepEqual(update({ minScore: 0, hosts: ['*'], excludeLevels: [] }), { todo: undefined, kept: undefined, emails: undefined, readAgain: false });
  assert.equal(J('profile', 'set', JSON.stringify({ unattended: { minScore: 60 } })).code, 2, 'nothing writes them back');
});

test('the stops of deleted checks are cleared, and a stop that still counts stays', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana' } });
  const held = (key, reasons) => mkJob({ key, status: 'prepared', parked: { key: `${key}@h`, reasons } });
  patchState((s) => { s.jobs = { a: held('a', ['score_below_rule']), b: held('b', ['host_not_in_rules', 'captcha']), c: held('c', ['needs_facts']) }; });
  J('start', 'status');
  assert.deepEqual(['a', 'b', 'c'].map((k) => (store.loadState().jobs[k].parked || {}).reasons), [undefined, ['captcha'], ['needs_facts']]);
});

test('the missing name is an agent item that names the command, and it leaves when the name is saved', () => {
  reset();
  writeProfile({ resumeText: 'Ana Rivera\nProduct manager' });
  const r = J('start', 'status');
  const item = r.json.upkeep.todo.find((t) => t.id === 'name');
  assert.match(item.do, /J resume show/);
  writeProfile({ resumeText: 'Ana Rivera\nProduct manager', facts: { first_name: 'Ana', last_name: 'Rivera' } });
  assert.equal(J('start', 'status').json.upkeep, undefined);
});

test('old rules are an agent item, not a notice in the report', () => {
  reset();
  writeProfile({ resumeText: 'x', facts: { first_name: 'Ana', last_name: 'Rivera' } });
  fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify({ rules: [{ id: 'r1', effect: 'exclude_term', value: 'clearance', words: 'no clearance jobs', date: '2026-01-01' }] }));
  const r = J('start', 'status');
  const item = r.json.upkeep.todo.find((t) => t.id === 'old_rules');
  assert.match(item.do, /"no clearance jobs" \(r1\)/);
  assert.match(item.do, /J prefs set --file <file>.*J rules remove <id>/);
  const rep = J('report');
  assert.doesNotMatch(rep.stdout, /Old rules/);
});

test('saved work answers reused across jobs are removed by code', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana', last_name: 'Rivera' } });
  fs.writeFileSync(path.join(dir, 'answers.json'), JSON.stringify({ entries: [
    { q: 'are you legally authorized to work in the united states', answer: 'Yes', how: 'typed', type: 'input_text' },
    { q: 'are you legally authorized to work in the united states', answer: 'No', how: 'approved', type: 'input_text', perJob: true, source: 'k1' },
    { q: 'favourite colour', answer: 'Blue', how: 'typed', type: 'input_text' },
  ] }));
  J('start', 'status');
  const kept = JSON.parse(fs.readFileSync(path.join(dir, 'answers.json'), 'utf8')).entries;
  assert.deepEqual(kept.map((e) => e.answer).sort(), ['Blue', 'No']);
});

test('an install from before answers were kept per job: the main session is told the saved pay was typed on one form, and a ready form filled from another job is built again', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana', last_name: 'Rivera', salary_expectation: '90000' } });
  const PAY = 'Expected salary in euros';
  const WHY = 'Why us?';
  const acme = oldJob({ key: 'https://boards.greenhouse.io/acme/jobs/1', status: 'applied', questions: [{ label: PAY, required: true, type: 'input_text' }] });
  const beta = oldJob({ key: 'https://boards.greenhouse.io/beta/jobs/2', company: 'Beta', status: 'apply_ready', questions: [{ label: WHY, required: true, type: 'textarea' }],
    sheet: { hash: 'old', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label: WHY, value: 'For Acme.', tag: 'answer', required: true }] } });
  fs.writeFileSync(path.join(dir, 'answers.json'), JSON.stringify({ entries: [
    { q: 'expected salary in euros', answer: '90000', how: 'typed', type: 'input_text', source: acme.key },
    { q: 'why us', answer: 'For Acme.', how: 'approved', type: 'textarea', source: acme.key },
  ] }));
  store.updateState((s) => { s.jobs = { [acme.key]: acme, [beta.key]: beta }; s.approvals = { [beta.key]: { sheetHash: 'old' } }; });
  const r = J('start', 'status');
  assert.match(r.json.upkeep.todo.find((t) => t.id === 'old_pay').do, /90000, by the year, typed on one form/);
  const st = store.loadState();
  assert.equal(st.jobs[beta.key].sheet.fields.some((f) => f.value === 'For Acme.'), false, 'Acme\'s answer is gone from Beta\'s form');
  assert.equal(st.approvals[beta.key], undefined, 'the yes was for the old form');
});

test('an install from before: the old pay stays saved until the main session put it in the note, and each form that sent it goes back to the writer; what a form did not need stays blank', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana', last_name: 'Rivera', email: 'ana@example.test', salary_expectation: '180000 USD' } });
  setNote('Backend roles.');
  const form = (n, label, required) => oldJob({ key: `https://boards.greenhouse.io/beta/jobs/${n}`, company: `Beta ${n}`, status: 'apply_ready', questions: [{ label, required, type: 'input_text' }], fieldMap: fieldMapOf({ [label]: 'salary_expectation' }), mappedAt: 'x',
    sheet: { hash: 'old', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label, value: '180000 USD', tag: 'fact', required }] } });
  // the old code put the target on pay they want, on pay they earn now and in optional fields
  const [want, now, optional, tab] = [form(4, 'Desired salary', true), form(5, 'Current base salary', true), form(6, 'Desired salary', false), form(7, 'Desired salary', true)];
  // filled in an open tab that a bot check stopped: the person may have finished it
  tab.fillReady = { at: new Date().toISOString(), hash: 'old', captcha: true };
  // a pay typed for one job, with the same number, is that job's own
  fs.writeFileSync(path.join(dir, 'answers.json'), JSON.stringify({ entries: [{ q: 'expected salary', answer: '180000 USD', how: 'typed', type: 'input_text', source: 'k1', perJob: true }] }));
  store.updateState((s) => { s.jobs = Object.fromEntries([want, now, optional, tab].map((j) => [j.key, j])); s.approvals = { [want.key]: { sheetHash: 'old' } }; });
  const r = J('start', 'status');
  assert.match(r.json.upkeep.todo.find((t) => t.id === 'old_pay').do, /180000 USD, by the year\. Put/);
  assert.deepEqual([noteOf(), readProfile().facts.salary_expectation], ['Backend roles.', '180000 USD'], 'code writes nothing into the note');
  assert.equal(J('fact', 'unset', 'salary_expectation').code, 0);
  assert.deepEqual(readProfile().facts, { first_name: 'Ana', last_name: 'Rivera', email: 'ana@example.test' }, 'the other facts stay');
  const st = store.loadState();
  for (const k of [want.key, now.key]) assert.deepEqual([st.jobs[k].status, st.jobs[k].needsWriting, st.jobs[k].sheet.fields], ['shortlisted', true, []]);
  assert.deepEqual([st.jobs[optional.key].status, st.jobs[optional.key].sheet.fields, st.jobs[optional.key].sheet.unanswered], ['apply_ready', [], []]);
  assert.equal(st.approvals[want.key], undefined, 'the yes was for the old form');
  assert.equal(((J('start', 'status').json.upkeep || {}).todo || []).some((t) => t.id === 'old_pay'), false, 'done once');
  // the filled one is not filled and sent a second time: the person says what became of it
  const waits = store.loadState().jobs[tab.key];
  assert.deepEqual([Boolean(waits.unknownSend), waits.parked.reasons, Boolean(waits.needsWriting)], [true, ['sent_unknown'], false]);
  assert.equal(J('unpark', tab.key).code, 0);
  J('start', 'status');
  const again = store.loadState().jobs[tab.key];
  assert.deepEqual([again.unknownSend, again.fillReady, again.status, again.needsWriting], [undefined, null, 'shortlisted', true]);
});


test('an install from before: a form that was half filled or had a yes is filled again after a new yes, under field ids; what was sent, and facts and answers, stay', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana', last_name: 'Rivera', email: 'ana@example.test' }, eeoText: 'Decline.' });
  const WHY = 'Why us?';
  const at = new Date().toISOString();
  const beta = oldJob({ key: 'https://boards.greenhouse.io/beta/jobs/8', company: 'Beta', status: 'apply_ready', fit: 90, questions: [{ label: 'Email', required: true, type: 'input_text' }, { label: WHY, required: true, type: 'textarea' }], drafts: { [WHY]: 'Small teams.' }, mappedAt: at, fieldMap: fieldMapOf({ Email: 'email', [WHY]: 'none' }),
    inFlight: { at, host: 'boards.greenhouse.io', mode: 'attended', submit: true, sheetHash: 'old' }, sheet: { hash: 'old', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label: 'Email', value: 'ana@example.test', tag: 'fact', required: true }, { label: WHY, value: 'Small teams.', tag: 'new_writing', required: true }] } });
  const gone = oldJob({ key: 'https://boards.greenhouse.io/gone/jobs/9', company: 'Gone', status: 'submitted', sheet: { ...beta.sheet } });
  store.updateState((s) => { s.jobs = { [beta.key]: beta, [gone.key]: gone }; s.approvals = { [beta.key]: { sheetHash: 'old' }, [gone.key]: { sheetHash: 'old' } }; s.applications = [{ key: gone.key, at }]; s.batch = { mode: 'attended', openedAt: at, touchedAt: at, denied: [] }; });
  // the browser that filled it under the old version reports back
  assert.equal(J('may-submit', beta.key, 'old').code, 4, 'nothing goes out');
  const st = store.loadState();
  const j = st.jobs[beta.key];
  assert.deepEqual([j.status, j.inFlight, st.approvals[beta.key]], ['apply_ready', null, undefined]);
  assert.deepEqual(j.sheet.fields.map((f) => [Boolean(f.id), f.label, f.value]), [[true, 'Email', 'ana@example.test'], [true, WHY, 'Small teams.']], 'the answers moved with their fields');
  assert.deepEqual([st.jobs[gone.key].status, st.applications.length, st.approvals[gone.key].sheetHash], ['submitted', 1, 'old'], 'what went out is untouched');
  assert.equal(readProfile().facts.email, 'ana@example.test');
  assert.match(J('start', 'status').json.upkeep.notes, /yes/, 'the person hears that it waits for a new yes');
  assert.equal(J('apply', 'next').json.handout, null);
  J('ask', 'approval', '--key', beta.key);
  assert.equal(J('approve', beta.key).code, 0);
  const h = J('apply', 'next').json.handout;
  assert.ok(h.step && h.fields.every((f) => f.id));
});

test('an install from before: a form past its last check with no result is told as unknown; when the person says it did not go out, it needs a new yes', () => {
  reset();
  writeProfile({ facts: { email: 'ana@example.test' }, eeoText: 'Decline.' });
  const at = new Date(Date.now() - 3600000).toISOString();
  const beta = oldJob({ key: 'https://boards.greenhouse.io/beta/jobs/10', company: 'Beta', status: 'apply_ready', fit: 90, mayAt: at, inFlight: { at, host: 'boards.greenhouse.io', mode: 'attended', submit: true, sheetHash: 'old' }, questions: [{ label: 'Email', required: true, type: 'input_text' }],
    sheet: { hash: 'old', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label: 'Email', value: 'ana@example.test', tag: 'fact', required: true }] } });
  store.updateState((s) => { s.jobs = { [beta.key]: beta }; s.approvals = { [beta.key]: { sheetHash: 'old' } }; });
  J('start', 'status');
  assert.deepEqual(store.loadState().jobs[beta.key].parked.reasons, ['sent_unknown']);
  J('batch', 'open');
  assert.equal(J('apply', 'next', '--all').json.handout, null);
  assert.match(J('report').stdout, /Beta, Software Engineer: I can't tell if this application went out/);
  J('batch', 'close');
  assert.equal(J('unpark', beta.key).code, 0);
  J('batch', 'open');
  assert.equal(J('apply', 'next', '--all').json.handout, null, 'the old yes covers nothing');
  const { approvals, jobs } = store.loadState();
  assert.deepEqual([approvals, jobs[beta.key].sheet.fields.map((f) => [Boolean(f.id), f.value])], [{}, [[true, 'ana@example.test']]]);
  J('batch', 'close');
});

test('an install from before: a form whose two fields shared one answer is read again from its board', () => {
  reset();
  writeProfile({ facts: { email: 'ana@example.test' } });
  const SAME = 'If yes, please explain';
  const beta = oldJob({ key: 'https://boards.greenhouse.io/beta/jobs/11', company: 'Beta', status: 'apply_ready', fit: 90, questions: [{ label: SAME, required: true, type: 'textarea' }, { label: SAME, required: true, type: 'textarea' }], drafts: { [SAME]: 'One answer.' },
    sheet: { hash: 'old', passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [{ label: SAME, value: 'One answer.', tag: 'new_writing', required: true }] } });
  store.updateState((s) => { s.jobs = { [beta.key]: beta }; });
  J('start', 'status');
  const j = store.loadState().jobs[beta.key];
  assert.deepEqual([j.status, j.questions, j.sheet, j.drafts], ['shortlisted', null, null, {}]);
});

test('an update (a changed stamp) puts the unseen notes and the needed items in one command output', () => {
  reset();
  writeProfile({ resumeText: 'Ana Rivera', facts: {} });
  patchState((s) => { s.notesSeen = 3; s.upkeepStamp = 'old'; });
  const r = J('tenjin');
  assert.ok(r.json.upkeep, 'upkeep rides on a non-start command after an update');
  assert.match(r.json.upkeep.notes, /your balance/);
  assert.match(r.json.upkeep.notesNext, /J notes seen/);
  assert.ok(r.json.upkeep.todo.some((t) => t.id === 'name'));
});

test('the update stamp is the watcher code hash, and a finished upkeep saves it so a quiet command prints none', () => {
  reset();
  writeProfile({ resumeText: 'x', facts: { first_name: 'Ana', last_name: 'Rivera' } });
  const { codeHash } = awaitPaths;
  J('start', 'status');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).upkeepStamp, codeHash());
});
const awaitPaths = await import('../../skills/everjobs-start/scripts/lib/paths.mjs');
const watcher = await import('../../skills/everjobs-start/scripts/lib/watcher.mjs');
test('one hash: the watcher and upkeep share it', () => {
  assert.equal(watcher.watcherCodeHash(), awaitPaths.codeHash());
});

test('note 4 says what #28 changed in plain statements, and note 1 no longer asks the person to start a repair', async () => {
  const { NOTES } = await import('../../skills/everjobs-start/scripts/lib/notes.mjs');
  assert.equal(NOTES.find((n) => n.id === 4).lines.length > 3, true);
  for (const n of NOTES) for (const l of n.lines) assert.doesNotMatch(l, /ask me to (check|fix)/i, l);
});

test('a stored job with the mark of the removed layoff check is cleared by upkeep', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana' } });
  patchState((s) => { s.jobs = { a: { key: 'a', status: 'shortlisted', layoffDue: true, layoffCheckedAt: '2026-11-01T00:00:00Z' } }; });
  const r = J('start', 'status');
  assert.equal(r.code, 0);
  assert.match(r.json.upkeep.notes, /moved saved job records/);
  const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  assert.equal(st.jobs.a.layoffDue, undefined, 'nothing waits for a layoff search');
  assert.equal(st.jobs.a.status, 'shortlisted', 'upkeep changes no status');
  J('notes', 'seen');
  assert.equal(J('start', 'status').json.upkeep, undefined, 'said once');
});

// What the released code saved for a job after the submit: one of five statuses, the ledger entry that its submit made, and a follow-up mark.
const OLD_STATUSES = ['confirmed', 'interview', 'offer', 'rejected', 'withdrawn'];
const sentJob = (i, status) => mkJob({ key: `https://boards.greenhouse.io/sent${i}/jobs/${i}`, company: `Sent Co ${i}`, title: 'Engineer', status, employerPosting: null, unresolved: 'no_match', statusAt: new Date(Date.now() - 864e5).toISOString(), followUpAsked: '2026-11-01T00:00:00Z', sheet: { hash: `h${i}`, passed: true, eeoMissing: false, fields: [] } });
const seedReleased = () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana' }, search: { role: 'engineer', place: 'Berlin' } });
  const jobs = OLD_STATUSES.map((st, i) => sentJob(i + 1, st));
  store.updateState((st) => {
    st.signals = { counts: { interview: 2, 'rejected:ghosted': 1 }, observations: [] };
    for (const j of jobs) { st.jobs[j.key] = j; st.applications.push({ key: j.key, companyKey: store.companyTitleKey(j), at: j.statusAt }); }
  });
  return jobs;
};
const validStatuses = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'graph.json'), 'utf8')).statuses;

test('a state saved by the released code with a job in each status after submitted loads, passes the first commands and holds only valid statuses, and the note stops after J notes seen', async () => {
  const watcher = await import('../../skills/everjobs-start/scripts/lib/watcher.mjs');
  const first = {
    'J start status': () => J('start', 'status'),
    'J work': () => J('work'),
    'J report': () => J('report'),
    'one watcher tick': () => watcher.runWatcher({ holder: 'hs', write: () => {}, maxTicks: 1, sleep: async () => {}, tickImpl: async () => ({ lines: [], stop: false }) }),
  };
  for (const [name, run] of Object.entries(first)) {
    const jobs = seedReleased();
    const r = await run();
    if (r && r.code !== undefined) assert.equal(r.code, 0, `${name}: ${(r.stdout || '').slice(0, 200)}`);
    const LINE = /moved saved job records/g;
    const prints = (x) => (x.stdout || '').match(LINE)?.length || 0;
    for (const again of [['start', 'status'], ['work'], ['report']]) {
      const x = J(...again);
      assert.equal(x.code, 0, `${name}, then ${again.join(' ')}`);
      assert.equal(prints(x), 1, `${name}: ${again.join(' ')} prints the line until J notes seen`);
    }
    const st = store.loadState();
    assert.deepEqual(jobs.map((j) => st.jobs[j.key].status), jobs.map(() => 'submitted'), name);
    assert.ok(Object.values(st.jobs).every((j) => validStatuses.includes(j.status)), name);
    assert.equal(st.signals, undefined, `${name}: the counts are removed`);
    assert.ok(jobs.every((j) => st.jobs[j.key].followUpAsked === undefined), `${name}: the follow-up mark is removed`);
    assert.equal(st.applications.length, jobs.length, `${name}: the ledger is untouched`);
    assert.equal(J('notes', 'seen').code, 0);
    assert.equal(prints(J('start', 'status')), 0, `${name}: J start status does not say it again`);
    assert.equal(prints(J('report')), 0, `${name}: J report does not say it again`);
    assert.equal((store.loadState().upkeepSaid || []).filter((l) => /moved saved job records/.test(l)).length, 0, `${name}: none after J notes seen`);
  }
});

test('a job that was in one of the five statuses still counts as applied after upkeep, on each path that checks it', async () => {
  const ap = await import('../../skills/everjobs-start/scripts/lib/apply.mjs');
  const approval = await import('../../skills/everjobs-start/scripts/lib/approval.mjs');
  const fo = await import('../../skills/everjobs-start/scripts/lib/sends.mjs');
  const dedupe = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
  const jobs = seedReleased();
  assert.equal(J('start', 'status').code, 0);
  const st = store.loadState();
  const overlay = { rules: [], lessons: [] };
  const profile = { eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'attended', places: ['Berlin'] };
  for (const j of jobs) {
    const sent = st.jobs[j.key];
    assert.equal(sent.status, 'submitted', j.company);
    // the same company and title found again, with a form that passed its check
    const twin = mkJob({ key: `${j.key}-again`, company: j.company, title: j.title, status: 'apply_ready', fit: 90, sheet: { hash: 'twin', passed: true, eeoMissing: false, fields: [] } });
    st.jobs[twin.key] = twin;
    assert.equal(ap.jobFailure({ job: twin, state: st, profile, overlay, mode: 'attended', now: Date.now() }), 'applied_to_company_title_within_90_days', `the duplicate check: ${j.company}`);
    assert.equal(approval.maySubmit(st, profile, overlay, j.key, 'h1', true).why, 'already_applied', `the approval check: ${j.company}`);
    assert.equal(fo.alreadyApplied(st, sent), true, `fill-only: ${j.company}`);
    assert.equal(fo.markSubmitted(st, j.key, store.applyOp), 'already', `fill-only: ${j.company}`);
    assert.equal(dedupe.markAppliedBefore(sent, { importId: 'imp1' }), false, `an import does not skip it: ${j.company}`);
    assert.equal(sent.status, 'submitted');
    delete st.jobs[twin.key];
  }
  assert.equal(approval.sentToTell({ jobs: Object.fromEntries(jobs.map((j) => [j.key, { ...st.jobs[j.key], tellSent: true }])) }).length, jobs.length, 'the sent line');
  assert.match(J('report').stdout, /5 submitted/, 'the report counts them');
  const w = J('approve', jobs[1].key, '--withdraw');
  assert.deepEqual(w.json.alreadySent, [jobs[1].key], 'taking back a yes cannot take back the application');
  const skipped = J('approve', jobs[2].key, '--withdraw', '--skip', 'not for me');
  assert.equal(skipped.json.why, 'status', 'an applied job cannot be skipped');
});

// The window before upkeep: the command body runs first and upkeep maps the old statuses after it (a text command, `J report`, never runs it).
// Every command that merges jobs (the sweep, a board read, an ingest, Hacker News, Y Combinator, freelance) reaches `reconcileImports`, as `J import` does.
test('before upkeep maps the old statuses, no command that reads or writes jobs turns an applied job into a skipped one or drops its ledger entry', async () => {
  const dedupe = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
  const approval = await import('../../skills/everjobs-start/scripts/lib/approval.mjs');
  const watcher = await import('../../skills/everjobs-start/scripts/lib/watcher.mjs');
  const rowsFor = (jobs) => jobs.map((j, i) => ({ company: `Elsewhere ${i}`, title: `Role ${i}`, url: j.key }));
  const importFile = (jobs) => { const f = path.join(dir, 'applied.json'); fs.writeFileSync(f, JSON.stringify(rowsFor(jobs))); return f; };
  const paths = {
    'J import applied (the links of the jobs are in the person\'s own list)': (jobs) => assert.equal(J('import', 'applied', '--file', importFile(jobs)).code, 0),
    'J import undo': (jobs) => { const r = J('import', 'applied', '--file', importFile(jobs)); assert.equal(J('import', 'undo', r.json.id).code, 0); },
    'a merge of the same postings (sweep, board read, ingest, hn, yc, freelance)': (jobs) => store.updateState((s) => {
      s.applications.push(...jobs.map((j, i) => ({ key: j.key, companyKey: `elsewhere ${i}|role ${i}`, at: j.statusAt, source: 'import', importId: 'imp-test0001' })));
      dedupe.mergeJobs(s, jobs.map((j) => ({ ...j, status: 'new' })), new Date().toISOString());
    }),
    'J report': () => { const r = J('report'); assert.equal(r.code, 0); assert.match(r.stdout, /0 for you to apply to yourself/, 'a job that went out is not listed for the person to apply to'); },
    'J work': () => assert.equal(J('work').code, 0),
    'J work --commit': () => assert.equal(J('work', '--commit').code, 0),
    'J start status': () => assert.equal(J('start', 'status').code, 0),
    'one watcher tick': () => watcher.runWatcher({ holder: 'hw', write: () => {}, maxTicks: 1, sleep: async () => {}, tickImpl: async () => ({ lines: [], stop: false }) }),
  };
  for (const [name, run] of Object.entries(paths)) {
    const jobs = seedReleased();
    const before = store.loadState().applications.length;
    await run(jobs);
    const st = store.loadState();
    assert.deepEqual(jobs.map((j) => (['submitted', ...OLD_STATUSES].includes(st.jobs[j.key].status) ? 'applied' : st.jobs[j.key].status)), jobs.map(() => 'applied'), `${name}: every job stays applied`);
    assert.ok(jobs.every((j) => st.jobs[j.key].appliedImport === undefined), `${name}: nothing is marked applied before by an import`);
    assert.ok(st.applications.length >= before, `${name}: the ledger keeps every entry`);
    const sentBefore = jobs.map((j) => approval.maySubmit(st, { applyMode: 'attended' }, { rules: [], lessons: [] }, j.key, 'h1', true).why);
    assert.deepEqual(sentBefore, jobs.map(() => 'already_applied'), `${name}: none can be sent again`);
    assert.equal(J('start', 'status').code, 0);
    assert.deepEqual(jobs.map((j) => store.loadState().jobs[j.key].status), jobs.map(() => 'submitted'), `${name}: then upkeep maps them`);
  }
});

test('a stored watch list passes J profile set, a write that saves one is refused, and upkeep removes the list once and names the companies', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana' }, watch: [{ name: 'Stripe', ats: 'greenhouse', token: 'stripe' }, { url: 'https://jobs.lever.co/figma', name: 'Figma' }] });
  const ok = J('profile', 'set', JSON.stringify({ remote: true }));
  assert.equal(ok.code, 0, ok.stdout.slice(0, 300));
  assert.equal(J('profile', 'set', JSON.stringify({ watch: [{ url: 'https://boards.greenhouse.io/acme' }] })).code, 2, 'a write that saves the old field again is refused');
  const r = J('start', 'status');
  assert.match(r.json.upkeep.notes, /I stopped watching Stripe and Figma for now\. Name a company when you want me to search its board\./);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8')).watch, undefined);
  J('notes', 'seen');
  assert.equal(J('start', 'status').json.upkeep, undefined, 'said once');
});

// A job left as no_match or no_careers_page before this change was marked with the hash of the released code, which held the watched boards of
// its company: `boards: []` for a person with no watch list. The hash still holds `boards: []`, so those marks stay valid with no upkeep step.
const { sha } = await import('../../skills/everjobs-start/scripts/lib/dedupe.mjs');
const workLib = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const { canonical } = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const releasedHash = (j, boards = []) => sha(canonical({ hash: j.hash, closed: j.status === 'closed', alsoAt: j.alsoAt || [], links: j.applyLinks || [], ep: j.employerPosting ? [j.employerPosting.url, j.employerPosting.confidence] : null, boards })).slice(0, 16);
const leftJob = (n, extra = {}) => mkJob({ key: `https://www.linkedin.com/jobs/view/${n}`, status: 'reviewed', employerPosting: null, unresolved: 'no_match', company: `Left Co ${n}`, title: `Engineer ${n}`, ...extra });
const seed = (jobs, boardsOf = () => []) => store.updateState((s) => { for (const [j, reason] of jobs) { s.jobs[j.key] = { ...j, left: { reason, at: '2026-12-01T00:00:00Z', inputs: releasedHash(j, boardsOf(j)) } }; } });
const leftOf = (jobs) => jobs.map((j) => store.loadState().jobs[j.key].left);
const noEmployerPageItem = (r) => assert.deepEqual(((r.json && r.json.items) || []).filter((i) => i.reason === 'employer_page'), []);

test('a job left under the released hash stays left on the first command after the update, on each path, with no upkeep step', async () => {
  const watcher = await import('../../skills/everjobs-start/scripts/lib/watcher.mjs');
  const paths = {
    'J work': () => { const r = J('work'); assert.equal(r.code, 0, r.stdout.slice(0, 200)); noEmployerPageItem(r); },
    'J work --commit': () => { const r = J('work', '--commit'); assert.equal(r.code, 0, r.stdout.slice(0, 200)); noEmployerPageItem(r); },
    'J report': () => { const r = J('report'); assert.equal(r.code, 0, r.stdout.slice(0, 200)); },
    'one watcher tick': async () => {
      const lines = [];
      const r = await watcher.runWatcher({ holder: 'hl', write: (l) => lines.push(l), maxTicks: 1, sleep: async () => {}, tickImpl: async () => ({ lines: [], stop: false }) });
      assert.deepEqual(r.open || [], ['search'], `only the search is due: ${JSON.stringify({ r, lines })}`);
    },
  };
  for (const [name, run] of Object.entries(paths)) {
    reset();
    writeProfile({ search: { role: 'engineer', place: 'Berlin' } });
    const a = leftJob(1);
    const b = leftJob(2, { employerWebsite: 'https://leftco2.example.test' });
    seed([[a, 'no_match'], [b, 'no_careers_page']]);
    assert.equal(store.loadState().upkeepStamp || null, null, 'an update: the stamp is not the installed one');
    const before = leftOf([a, b]);
    await run();
    assert.deepEqual(leftOf([a, b]), before, name);
    assert.equal(store.loadState().jobs[a.key].left.reason, 'no_match', name);
    assert.equal(store.loadState().jobs[b.key].left.reason, 'no_careers_page', name);
  }
});

test('a left job whose own input changed after it was left still comes back', () => {
  reset();
  writeProfile({ search: { role: 'engineer', place: 'Berlin' } });
  const a = leftJob(3);
  seed([[a, 'no_match']]);
  store.updateState((s) => { s.jobs[a.key].applyLinks = ['https://careers.example.test/new-link']; });
  const w = J('work', '--commit').json;
  assert.equal(store.loadState().jobs[a.key].left, null);
  assert.ok((w.items || []).every((i) => i.reason !== 'employer_page'), 'a link off the deny list needs no lookup');
  assert.ok(workLib.plannedJobs(store.loadState(), {}, { rules: [] }, Date.now()).some((j) => j.key === a.key), 'the new link plans the job');
});

// The accepted limit: a mark made while the company was on the person's watch list held its board, so it differs now and the job comes back once.
test('a person who had a watch list gets back, once, a left job at a watched company, and the list is removed', () => {
  reset();
  writeProfile({ search: { role: 'engineer', place: 'Berlin' }, watch: [{ name: 'Left Co 4', ats: 'greenhouse', token: 'leftco4' }] });
  const a = leftJob(4);
  const b = leftJob(7);
  seed([[a, 'no_match']], () => ['greenhouse:leftco4']);
  seed([[b, 'no_match']]);
  J('work', '--commit');
  assert.equal(store.loadState().jobs[a.key].left, null, 'the watched company: back once');
  assert.equal(store.loadState().jobs[b.key].left.reason, 'no_match', 'another company: stays left');
  assert.equal(readProfile().watch, undefined);
});

test('a stored need that waits for nothing, a careers_page need and a kept result with no search id are cleared by one upkeep item, and a kept result with a search id stays', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana' } });
  patchState((s) => {
    s.search = { ...(s.search || {}), needPending: [{ kind: 'careers_page', text: 't', query: {}, round: 0, at: '2026-12-01T00:00:00.000Z' }] };
    s.routed = { ...(s.routed || {}), pendingIngest: [{ at: 'a1', kind: 'posting_read', ingest: { need: 'posting_read' } }, { at: 'a2', kind: 'job_postings', searchId: 's1', ingest: { need: 'job_postings' } }] };
  });
  assert.equal(J('work').json.items.some((i) => String(i.key).startsWith('need:')), false, 'no work item for a need');
  const r = J('start', 'status');
  assert.equal(r.code, 0);
  assert.match(JSON.stringify(r.json.upkeep), /cleared searches/);
  const st = store.loadState();
  assert.deepEqual(st.search.needPending, []);
  assert.deepEqual(st.routed.pendingIngest.map((x) => x.at), ['a2']);
  J('notes', 'seen');
  assert.equal(J('start', 'status').json.upkeep, undefined, 'said once, then nothing is needed');
});

test('an update frees the jobs that an old hold on a site or a company stopped; a bot-check stop stays', () => {
  reset();
  writeProfile({ facts: { first_name: 'Ana' } });
  const a = mkJob({ key: 'a', status: 'apply_ready', parked: { key: 'a@h1', reasons: ['lesson_host_attended'] } });
  const b = mkJob({ key: 'b', status: 'apply_ready', parked: { key: 'b@h1', reasons: ['captcha', 'lesson_company_attended'] } });
  patchState((s) => { s.jobs = { a, b }; });
  assert.equal(J('start', 'status').code, 0);
  const st = store.loadState();
  assert.equal(st.jobs.a.parked, null);
  assert.deepEqual(st.jobs.b.parked.reasons, ['captcha']);
  J('notes', 'seen');
  assert.equal(J('start', 'status').json.upkeep, undefined, 'nothing is needed after that');
});

test('a hiring-manager search an older version held on an offer is due again; a mark that may stand for a paid try stays', async () => {
  const { jobNeeds } = await import('../../skills/everjobs-start/scripts/lib/routed.mjs');
  reset();
  writeProfile({ facts: { first_name: 'Ana' } });
  const marked = (key, reason) => mkJob({ key, status: 'shortlisted', contactTitles: ['Engineering Manager'], routedTried: { people_search: true, posting_read: true }, contactsStatus: { state: 'not_searched', reason } });
  const jobs = { offer: marked('offer', 'the search was held (offer)'), paid: marked('paid', 'the search was held (parse_failure)'), over: marked('over', 'tried once and held') };
  patchState((s) => { s.jobs = jobs; s.contactsRequested = Object.keys(jobs); });
  const due = () => jobNeeds(store.loadState(), {}, { rules: [] }).map((n) => n.jobKey);
  assert.equal(J('start', 'status').code, 0);
  assert.deepEqual(due(), ['offer']);
  assert.deepEqual(store.loadState().jobs.offer.routedTried, { posting_read: true });
  assert.equal(store.loadState().jobs.paid.routedTried.people_search, true);
  assert.equal(store.loadState().jobs.over.routedTried.people_search, true);
  // The reason stays on the record; with the mark gone the item has nothing left to do, so a later mark is not its to clear again.
  const item = (await import('../../skills/everjobs-start/scripts/lib/upkeep.mjs')).ITEMS.find((i) => i.id === 'offer_held_search');
  const raw = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  assert.equal(item.needed({ raw: raw() }), false);
  patchState((s) => { s.jobs = { paid: jobs.paid, over: jobs.over }; });
  const before = raw().jobs;
  assert.equal(item.needed({ raw: raw() }), false);
  assert.equal(J('start', 'status').code, 0);
  assert.deepEqual(raw().jobs, before);
});
