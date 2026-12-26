import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, noReferrals, runJobs, testFormSeen, tmpHome, writerReads } from './helpers/env.mjs';

// Each fact about the person is asked once, the writer reads a field before the person is asked, and "write it" gives a draft. Every answer
// here is invented, and the writer's replies are handed in as its results.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const J = (...a) => runJobs(home, a);
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const read = (name, none) => { try { return JSON.parse(fs.readFileSync(path.join(dir(), name), 'utf8')); } catch { return none; } };
const facts = () => read('profile.json', {}).facts;
const saved = () => read('answers.json', { entries: [] }).entries;
const save = (value) => { const f = path.join(fs.mkdtempSync(path.join(home, 'f-')), 'x.json'); fs.writeFileSync(f, JSON.stringify(value)); return f; };

const TORONTO = { city: 'Toronto', region: 'ON', country: 'CA' };
const NEW_YORK = { city: 'New York', region: 'NY', country: 'US' };
const PLACES = ['Toronto', 'New York', 'Berlin'];
const BASE = { eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'attended', places: PLACES, facts: { first_name: 'Pat', email: 'pat@example.test' } };
const reset = (profile = {}) => {
  fs.rmSync(dir(), { recursive: true, force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  assert.equal(J('profile', 'set', JSON.stringify({ ...BASE, ...profile })).code, 0);
  noReferrals();
};

const EMAIL = { id: 'email', label: 'Email', required: true, type: 'input_text' };
const text = (id, label, extra = {}) => ({ id, label, required: true, type: 'input_text', ...extra });
const choice = (id, label) => ({ id, label, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] });
const make = (n, company, place, over = {}) => mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'shortlisted', company, title: 'Backend Engineer', ...place, fit: 90, placeFit: 'yes', placeFitFor: PLACES, fieldMap: { email: { source: 'email' } }, ...over });
const put = (job) => { store.updateState((s) => { s.jobs[job.key] = job; }); return job; };
// A job whose form was read: its sheet built from these questions and checked.
const form = (n, company, place, questions, over = {}) => {
  const j = put(make(n, company, place, over));
  assert.equal(J('sheet', 'build', j.key, '--questions', save([EMAIL, ...questions])).code, 0);
  J('sheet', 'check', j.key);
  return j;
};
const now = (j) => store.loadState().jobs[j.key];
const filled = (j, id) => now(j).sheet.fields.find((f) => f.id === id)?.value;
// One writer round: the prompt it was sent, and its reply handed in.
const write = (answers = [], map = []) => {
  const p = J('write-prompt', '--round').json;
  assert.ok(p.prompt, JSON.stringify(p));
  const by = (list) => Object.fromEntries(list.map(([job, value]) => [job.key, value]));
  const r = J('write-result', '--round', '--result', save({ map: by(map), answers: by(answers) }), '--part-id', p.id);
  assert.equal(r.code, 0, r.stdout);
  return writerReads(p);
};
const work = (ask) => ({ source: 'work', ...(ask ? { ask } : {}) });
const pages = () => (J('ask', 'facts').json.cards || []).flatMap((c) => c.questions.map((q, i) => ({ id: c.ids[i], text: q.question, options: q.options.map((o) => o.label) })));

test('three employers, three wordings: one question, one kept answer, and each form gets the writer\'s answer for its own place', () => {
  reset();
  const a = form(1, 'Alpha Placeholder', TORONTO, [text('s', 'Will you need sponsorship?')]);
  const b = form(2, 'Beta Placeholder', NEW_YORK, [choice('s', 'Do you require a visa to work here?')]);
  const c = form(3, 'Gamma Placeholder', TORONTO, [choice('s', 'Can you work here without sponsorship?')]);
  write([a, b, c].map((j) => [j, { s: null }]), [a, b, c].map((j) => [j, { s: work() }]));
  const asked = pages();
  assert.deepEqual(asked.map((p) => p.id), ['fact:work_status']);
  for (const name of ['Alpha', 'Beta', 'Gamma']) assert.ok(asked[0].text.includes(`${name} Placeholder`), asked[0].text);
  const WORDS = 'Canadian citizen. I would need sponsorship in the US.';
  assert.deepEqual(J('facts', 'answer', 'fact:work_status', WORDS).json.needsMapping, [], 'no form takes the words as its answer');
  assert.equal(facts().work_status, WORDS);
  assert.deepEqual(saved(), [], 'the words are no answer for any form');
  const prompt = write([[a, { s: 'No' }], [b, { s: 'Yes' }], [c, { s: 'Yes' }]], [a, b, c].map((j) => [j, { s: work() }]));
  for (const j of [a, b, c]) assert.ok(prompt.includes(j.key), 'every job goes back to the writer');
  assert.ok(prompt.includes(WORDS));
  assert.deepEqual([a, b, c].map((j) => filled(j, 's')), ['No', 'Yes', 'Yes']);

  // a later job with a new wording: the writer reads it, nobody is asked
  const d = form(4, 'Delta Placeholder', NEW_YORK, [choice('v', 'Will an employer need to file for your visa?')]);
  assert.equal(now(d).needsWriting, true);
  assert.deepEqual(pages(), []);
  write([[d, { v: 'Yes' }]], [[d, { v: work() }]]);
  assert.equal(filled(d, 'v'), 'Yes');
});

test('words that do not settle a place: the general page once more with the place and the reason, then a page for that job alone', () => {
  reset({ facts: { ...BASE.facts, work_status: 'Canadian citizen.' } });
  const berlin = { city: 'Berlin', country: 'DE' };
  const e = form(5, 'Echo Placeholder', berlin, [choice('s', 'Are you allowed to work in Germany?')]);
  write([[e, { s: null }]], [[e, { s: work('a permit for Germany') }]]);
  const [general] = pages();
  assert.equal(general.id, 'fact:work_status');
  for (const part of ['Echo Placeholder', 'Berlin', 'A permit for Germany.']) assert.ok(general.text.includes(part), general.text);
  assert.equal(J('facts', 'answer', general.id, 'Ask me per job in Europe.').code, 0);
  write([[e, { s: null }]], [[e, { s: work() }]]);
  const one = pages();
  assert.equal(one.length, 1);
  assert.notEqual(one[0].id, 'fact:work_status');
  assert.ok(one[0].text.includes('Echo Placeholder asks, for its Backend Engineer job in Berlin.'), one[0].text);
  assert.deepEqual(one[0].options.slice(0, 2), ['Yes', 'No']);
  assert.equal(J('facts', 'answer', one[0].id, 'No').code, 0);
  assert.equal(filled(e, 's'), 'No');
  assert.deepEqual(saved().map((x) => [x.source, x.answer, x.perJob]), [[e.key, 'No', true]]);
  assert.match(facts().work_status, /\n.*\(Echo Placeholder, Berlin, DE\): No$/);
  const f = form(6, 'Foxtrot Placeholder', berlin, [choice('s', 'Are you allowed to work in Germany?')]);
  assert.equal(filled(f, 's'), undefined, 'the answer holds for its own job');
});

test('a map entry from an older version goes to the writer once; a field the writer leaves out is asked for that job only', () => {
  reset();
  // an answer saved by its wording for every form: it fills nothing that nobody has read
  fs.writeFileSync(path.join(dir(), 'answers.json'), JSON.stringify({ entries: [{ q: 'are you authorized to work in canada', answer: 'Yes', how: 'typed', type: 'input_text' }] }));
  const j = form(7, 'Golf Placeholder', TORONTO, [text('s', 'Are you authorized to work in Canada?')], { status: 'prepared', fieldMap: { email: { source: 'email' }, s: { source: 'authorized_to_work' } } });
  assert.equal(now(j).needsWriting, true);
  write([[j, {}]]);
  assert.equal(now(j).fieldMap.s, null);
  assert.deepEqual(now(j).sheet.unanswered.map((u) => [u.id, u.ask]), [['s', true]]);
  J('sheet', 'check', j.key);
  assert.deepEqual([now(j).needsWriting, now(j).sheet.unmapped], [false, []], 'never to the writer again');
});

test('a free-text field with no source goes to the writer, and so does the whole label of one an old read cut', () => {
  const LONG = `${'Tell us about a system you built and who used it. '.repeat(2)}What would you change?`;
  reset();
  const j = form(8, 'Hotel Placeholder', TORONTO, [text('why', 'Why this team?')], { status: 'prepared' });
  assert.equal(now(j).needsWriting, true);
  write([[j, { why: 'I like small tools.' }]], [[j, { why: 'none' }]]);
  assert.equal(filled(j, 'why'), 'I like small tools.');
  // the person answers a field themselves while its job waits for the writer: the job goes on without that call
  const mine = form(10, 'Uniform Placeholder', TORONTO, [text('why', 'Why this team?')]);
  assert.equal(J('answer', 'add', '--key', mine.key, '--label', 'Why this team?', '--value', 'The people.').code, 0);
  J('work');
  assert.deepEqual([now(mine).needsWriting, filled(mine, 'why')], [false, 'The people.']);

  const cut = put(make(9, 'India Placeholder', TORONTO, { status: 'prepared', questions: [EMAIL, text('long', LONG.slice(0, 100))], fieldMap: { email: { source: 'email' }, long: { source: 'none' } }, drafts: { long: 'A queue.' } }));
  assert.equal(J('sheet', 'build', cut.key, '--questions', save([EMAIL, text('long', LONG.slice(0, 100))])).code, 0);
  assert.equal(filled(cut, 'long'), 'A queue.');
  const { id, ...whole } = text('long', LONG);
  const r = J('sheet', 'check', cut.key, '--live', save([EMAIL, whole]));
  assert.equal(r.json.held, 'needs_writer', r.stdout);
  assert.deepEqual(now(cut).questions.map((q) => q.label), ['Email', LONG]);
  assert.deepEqual(now(cut).sheet.unmapped.map((u) => u.label), [LONG]);
  assert.deepEqual(pages(), []);
});

// An auto mode that sends without asking, with its consent and dry run on record.
const unattended = (over = {}) => {
  reset({ applyMode: 'auto_no_new', unattended: { minScore: 50 }, ...over });
  assert.equal(J('consent', 'record', 'unattended').code, 0);
  testFormSeen(store);
};
const ready = (n, company, over = {}) => put(make(n, company, TORONTO, { status: 'apply_ready', mark: 'fit', verifiedAt: new Date().toISOString(), questions: [EMAIL], sheet: { hash: `h${n}`, passed: true, eeoMissing: false, forbidden: [], fields: [{ id: 'email', label: 'Email', value: 'pat@example.test', tag: 'fact', required: true }] }, ...over }));
const handout = (flags) => { const r = J('apply', 'next', ...flags).json; return r.handout || (r.handouts || [])[0] || null; };

test('a required field that only the live form has goes to the writer: nothing is filled, nobody is asked, the place is free', () => {
  for (const mode of ['attended', 'unattended']) {
    if (mode === 'unattended') unattended();
    else reset();
    const j = ready(20, 'Juliett Placeholder');
    if (mode === 'attended') store.updateState((s) => { s.approvals[j.key] = { sheetHash: 'h20' }; });
    const flags = mode === 'unattended' ? ['--unattended'] : [];
    J('batch', 'open', ...flags);
    const h = handout(flags);
    assert.ok(h, mode);
    const live = [EMAIL, text('why', 'Why this team?')];
    const r = J('sheet', 'check', j.key, '--live', save(live), '--step', h.step, '--tab', 't1');
    assert.equal(r.json.held, 'needs_writer', r.stdout);
    assert.equal(r.json.ask, undefined);
    assert.deepEqual([now(j).inFlight, now(j).status, now(j).needsWriting, now(j).parked], [null, 'shortlisted', true, null], mode);
    // the writer's commands run while that batch is still open
    write([[j, { why: 'I like small tools.' }]], [[j, { why: 'none' }]]);
    assert.equal(filled(j, 'why'), 'I like small tools.');
    J('batch', 'close');
  }
  reset();
  const k = ready(11, 'Kilo Placeholder');
  const legal = { id: 'terms', label: 'I agree to the arbitration agreement', required: true, type: 'checkbox', kind: 'legal' };
  const r = J('sheet', 'check', k.key, '--live', save([EMAIL, legal]));
  assert.equal(r.json.held, 'needs_facts', 'a legal box stays the person\'s own yes');
});

test('"write it": the words are no saved answer, a gap waits for a yes also with new answers allowed, and another job gets nothing', () => {
  unattended({ autoAllow: ['answers'] });
  const q = [text('why', 'Why us?', { type: 'textarea' }), choice('city', 'Would you work from Toronto?')];
  const g = form(12, 'Lima Placeholder', TORONTO, q, { mark: 'fit', verifiedAt: new Date().toISOString() });
  const h = form(13, 'Mike Placeholder', TORONTO, q, { mark: 'fit', verifiedAt: new Date().toISOString() });
  write([[g, { why: null }], [h, { why: null }]], [g, h].map((j) => [j, { why: 'none', city: 'none' }]));
  assert.equal(J('facts', 'write', '--key', g.key, '--field', 'city', '--words', 'yes').code, 2, 'a choice is never written');
  const ask = () => J('facts', 'write', '--key', g.key, '--field', 'why', '--words', 'I ran 3 bakeries.');
  assert.equal(ask().code, 0);
  assert.deepEqual(saved(), []);
  assert.deepEqual([now(g).needsWriting, now(h).needsWriting], [true, false]);
  // a number the person never gave is refused; their own passes
  const prompt = write([[g, { why: { text: 'I ran 7 bakeries.', gap: 'why this company' } }]]);
  assert.ok(prompt.includes('I ran 3 bakeries.'));
  assert.equal(filled(g, 'why'), undefined);
  assert.equal(ask().code, 0);
  write([[g, { why: { text: 'I ran 3 bakeries and want to build tools like yours.', gap: 'why this company' } }]]);
  assert.equal(now(g).sheet.fields.find((f) => f.id === 'why').gap, 'why this company');
  assert.equal(filled(h, 'why'), undefined);
  J('answer', 'add', '--key', g.key, '--label', 'Would you work from Toronto?', '--value', 'Yes');
  J('sheet', 'check', g.key);
  assert.ok(J('ask', 'approval', '--key', g.key).stdout.includes('why this company'), 'the yes card shows the gap');
  J('batch', 'open', '--unattended');
  assert.equal(handout(['--unattended']), null);
  assert.ok(now(g).parked.reasons.includes('new_answer_needs_yes'));
  J('batch', 'close');
  assert.equal(J('writing', 'approve', g.key).code, 0);
  J('batch', 'open', '--unattended');
  assert.equal(handout(['--unattended'])?.key, g.key);
  J('batch', 'close');
});

test('a changed fact sends a ready form back: the same answer keeps the yes, another drops it; a form that may be out does not move', () => {
  reset({ facts: { ...BASE.facts, work_status: 'Green card holder.' } });
  const [a, out, tab] = ['November', 'Oscar', 'Papa'].map((name, i) => form(14 + i, `${name} Placeholder`, NEW_YORK, [choice('s', 'Do you need sponsorship?')], { status: 'prepared' }));
  write([a, out, tab].map((j) => [j, { s: 'No' }]), [a, out, tab].map((j) => [j, { s: work() }]));
  const hash = now(a).sheet.hash;
  store.updateState((s) => {
    s.approvals[a.key] = { sheetHash: hash };
    s.jobs[out.key].mayAt = new Date().toISOString();
    s.approvals[tab.key] = { sheetHash: s.jobs[tab.key].sheet.hash };
    s.jobs[tab.key].fillReady = { at: new Date().toISOString() };
  });
  const changeTo = (words, answer) => {
    assert.equal(J('fact', 'set', 'work_status', words).code, 0);
    assert.deepEqual([now(a).status, now(a).needsWriting], ['shortlisted', true]);
    assert.equal(store.loadState().approvals[a.key]?.sheetHash, hash, 'the yes waits for the new answer');
    write([[a, { s: answer }]], [[a, { s: work() }]]);
  };
  changeTo('Green card holder since May.', 'No');
  assert.equal(store.loadState().approvals[a.key]?.sheetHash, hash);
  changeTo('My status lapsed.', 'Yes');
  assert.equal(store.loadState().approvals[a.key], undefined);
  assert.deepEqual([out, tab].map((j) => [now(j).status, filled(j, 's')]), [['apply_ready', 'No'], ['apply_ready', 'No']], 'past its last check, or filled in an open tab');
  const r = J('approve', tab.key, '--submit-now');
  assert.deepEqual([r.code, r.json.why], [4, 'sheet_changed'], r.stdout);
  assert.equal(now(tab).status, 'shortlisted');
});

test('state from an older version: a kept answer about work joins the fact, a finished form is not written again, a blank one is read', () => {
  reset();
  const q = [EMAIL, choice('s', 'Are you authorized to work in the US?')];
  const sheet = (fields) => ({ hash: 'old', passed: true, eeoMissing: false, forbidden: [], fields });
  const done = put(make(17, 'Quebec Placeholder', NEW_YORK, { status: 'apply_ready', questions: q, fieldMap: { email: { source: 'email' }, s: { source: 'work' } }, drafts: { s: 'No' }, sheet: sheet([{ id: 's', label: q[1].label, value: 'No', tag: 'new_writing', required: true }]) }));
  const blank = put(make(18, 'Romeo Placeholder', NEW_YORK, { status: 'prepared', questions: q, fieldMap: { email: { source: 'email' }, s: { source: 'work' } }, drafts: { s: null }, sheet: sheet([]) }));
  fs.writeFileSync(path.join(dir(), 'answers.json'), JSON.stringify({ entries: [{ q: 'are you authorized to work in the us', answer: 'No, I need a visa', how: 'typed', type: 'input_text', source: done.key }] }));
  J('start', 'status');
  assert.deepEqual(saved(), []);
  assert.equal(facts().work_status, 'Are you authorized to work in the US? (Quebec Placeholder, New York, NY, US): No, I need a visa');
  assert.equal(filled(done, 's'), 'No');
  J('sheet', 'build', done.key, '--questions', save(q));
  assert.equal(filled(done, 's'), 'No', 'a finished answer is kept');
  J('sheet', 'build', blank.key, '--questions', save(q));
  J('sheet', 'check', blank.key);
  assert.equal(now(blank).needsWriting, true);
});

test('with nobody there, an open work question holds the job, and another fact does not release it', () => {
  unattended({ facts: { ...BASE.facts, work_status: 'Canadian citizen.' } });
  const j = form(19, 'Sierra Placeholder', TORONTO, [choice('s', 'May you work in Canada?')], { mark: 'fit', verifiedAt: new Date().toISOString() });
  write([[j, { s: null }]], [[j, { s: work() }]]);
  assert.deepEqual([now(j).parked?.reasons, now(j).missingFacts], [['needs_facts'], ['work_status']]);
  assert.equal(J('ask', 'facts', '--unattended').json.asked, false);
  // the fact is saved and does not settle this form: an unrelated save releases nothing
  assert.equal(J('profile', 'set', JSON.stringify({ places: PLACES })).code, 0);
  assert.deepEqual(now(j).parked?.reasons, ['needs_facts']);
  assert.equal(J('fact', 'set', 'school', 'Example University').code, 0);
  assert.deepEqual(now(j).parked?.reasons, ['needs_facts']);
  assert.equal(J('fact', 'set', 'office', 'Anywhere in Toronto.').code, 0);
  assert.equal(now(j).needsWriting, true, 'the writer reads it again with the new words');
});

test('a form that waits for the person after a check in Chrome and a form that goes back to the writer do not hold each other', () => {
  reset({ facts: { ...BASE.facts, work_status: 'Green card holder.' } });
  const [a, b] = ['Tango', 'Victor'].map((name, i) => form(30 + i, `${name} Placeholder`, NEW_YORK, [choice('s', 'Do you need sponsorship?')], { status: 'prepared' }));
  write([a, b].map((j) => [j, { s: 'No' }]), [a, b].map((j) => [j, { s: work() }]));
  store.updateState((s) => { s.jobs[b.key].fillReady = { at: new Date().toISOString(), email_code: true }; });
  assert.equal(J('fact', 'set', 'work_status', 'My status lapsed.').code, 0);
  assert.deepEqual([now(a).needsWriting, now(b).status, now(b).needsWriting, Boolean(now(b).fillReady)], [true, 'apply_ready', false, true]);
  write([[a, { s: 'Yes' }]], [[a, { s: work() }]]);
  assert.equal(filled(a, 's'), 'Yes');
  assert.equal(J('approve', b.key, '--submit-now').json.why, 'email_code');
  assert.equal(J('submitted', b.key).code, 0);
});
