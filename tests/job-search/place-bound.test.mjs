import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, partId, runJobs, tmpHome, writerReads, writerSays } from './helpers/env.mjs';

// An answer about the right to work, sponsorship or citizenship depends on the job's place: the writer answers each form from the person's
// words, and no answer is saved beside them.
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const { addAnswer, loadAnswers } = await import('../../skills/everjobs-start/scripts/lib/answers.mjs');
const J = (...a) => runJobs(home, a);
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const SPONSOR = 'Will you now or in the future require sponsorship?'; // the test writer's map: work
const sel = (label) => ({ label, required: true, type: 'multi_value_single_select', options: ['Yes', 'No'] });
const TORONTO = { city: 'Toronto', region: 'ON' };
const NEW_YORK = { city: 'New York', region: 'NY' };
const reset = (profile) => {
  fs.rmSync(path.join(dir(), 'answers.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  J('profile', 'set', JSON.stringify({ eeoText: 'Decline every voluntary demographic question (test placeholder).', applyMode: 'attended', ...profile, facts: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test', ...(profile.facts || {}) } }));
};
function prepared(n, company, place) {
  const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'prepared', company, title: 'Backend Engineer', ...place });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const file = path.join(home, `q${n}.json`);
  fs.writeFileSync(file, JSON.stringify([{ label: 'Email', required: true, type: 'input_text' }, sel(SPONSOR)]));
  assert.equal(J('sheet', 'build', j.key, '--questions', file).code, 0);
  J('sheet', 'check', j.key);
  return j;
}
const field = (j) => store.loadState().jobs[j.key].sheet.fields.find((f) => f.label === SPONSOR);
const asked = (r) => r.json.cards.flatMap((c) => c.questions.map((q, i) => ({ id: c.ids[i], text: q.question })));

// A form that waits for the writer, and one writer round over every form that waits: `says` maps a company to its answer.
const asking = (n, company, label = SPONSOR, place = TORONTO) => { const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'shortlisted', company, title: 'Backend Engineer', mark: 'fit', fit: 90, action: 'send', form: {}, questions: [{ id: 'work', ...sel(label) }], ...place }); store.updateState((s) => { s.jobs[j.key] = j; }); return j; };
const round = (says) => {
  J('work');
  const prompt = writerReads(J('write-prompt', '--round').json);
  const waiting = Object.values(store.loadState().jobs).filter((j) => j.needsWriting);
  const file = path.join(home, 'round.json');
  fs.writeFileSync(file, JSON.stringify(writerSays(Object.fromEntries(waiting.map((j) => [j.key, { email: ['email'], [j.questions.at(-1).id]: ['work', says[j.company]] }]))))); // the work question is the form's last
  const r = J('write-result', '--round', '--result', file, ...partId(home));
  assert.equal(r.code, 0, r.stdout);
  return prompt;
};
const yes = (j) => { J('ask', 'approval', '--key', j.key); assert.equal(J('approve', j.key).code, 0); };
const now = (j) => { const x = store.loadState().jobs[j.key]; return [(x.sheet.fields.find((f) => f.id === 'work') || {}).value, x.status, Boolean(store.loadState().approvals[j.key])]; };

test('the sponsorship question is asked for each job; what they answer is kept only in their words, and the writer fills each form from them', () => {
  reset({ places: ['Toronto', 'New York'] });
  const ca = asking(1, 'Maple Placeholder');
  const us = asking(2, 'Hudson Placeholder', SPONSOR, NEW_YORK);
  round({});
  const qs = asked(J('ask', 'facts'));
  assert.equal(qs.length, 2, 'one question per job, never one answer for both');
  const caQ = qs.find((q) => /Maple Placeholder asks, for its job in Toronto/.test(q.text));
  assert.ok(caQ, 'each question names the company and the job\'s place');
  assert.doesNotMatch(caQ.text, /Hudson/);
  for (const r of [J('facts', 'answer', caQ.id, 'No'), J('answer', 'add', '--key', us.key, '--label', 'work', '--value', 'No')]) assert.match(r.json.next, /J fact set work_status/);
  assert.deepEqual([loadAnswers().entries, now(ca)[0], now(us)[0]], [[], undefined, undefined], 'code keeps no answer of its own');
  assert.deepEqual(J('fact', 'set', 'work_status', 'No sponsorship needed for jobs in Canada.').json.readAgain, [ca.key, us.key]);
  assert.match(round({ 'Maple Placeholder': 'No' }), /No sponsorship needed for jobs in Canada\./);
  assert.deepEqual([now(ca)[0], now(us)[0]], ['No', undefined]);
  assert.match(J('report').stdout, /from what you told me, "Will you now or in the future require sponsorship\?": No/, 'a report that asks for the yes shows it');
  assert.deepEqual(asked(J('ask', 'facts')).map((q) => /Hudson/.test(q.text)), [true], 'their words do not settle the US job: only it asks again');
});

test('what they said answers any question: the writer sees the note whole, a changed note or fact sends the form back, and what the person answered on the form stays', () => {
  reset({ facts: { location: 'Toronto, ON' } });
  const say = (words) => { const file = path.join(home, 'note.txt'); fs.writeFileSync(file, words); const r = J('prefs', 'set', '--file', file, '--wants', 'same'); assert.equal(r.code, 0, r.stdout); return r.json; };
  say('Jobs in San Francisco. No more than 3 days a week in an office.');
  const pick = (id, label, options) => ({ id, label, required: true, type: 'multi_value_single_select', options });
  const DAYS = ['3 days a week', '5 days a week'];
  const j = mkJob({ key: 'https://boards.greenhouse.io/co5/jobs/5', status: 'shortlisted', company: 'Acme', mark: 'fit', fit: 90, action: 'send', city: 'San Francisco', region: 'CA', form: {}, questions: [pick('move', 'Will you relocate?', ['Yes', 'No']), pick('days', 'Days in the office?', DAYS), pick('sms', 'May we text you?', ['Yes', 'No']), pick('home', 'Do you currently live in Canada?', ['Yes', 'No'])] });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const write = (form) => {
    J('work');
    const prompt = writerReads(J('write-prompt', '--round').json);
    const file = path.join(home, 'round.json');
    fs.writeFileSync(file, JSON.stringify(writerSays({ [j.key]: form })));
    const r = J('write-result', '--round', '--result', file, ...partId(home));
    assert.equal(r.code, 0, r.stdout);
    return prompt;
  };
  const filled = () => Object.fromEntries(store.loadState().jobs[j.key].sheet.fields.map((f) => [f.id, f.value]));
  const canada = { from: 'said', answer: 'Yes' };
  assert.match(write({ move: ['work', 'Yes'], days: ['work', '3 days a week'], sms: [null], home: canada }), /No more than 3 days a week in an office\./);
  assert.deepEqual(filled(), { move: 'Yes', days: '3 days a week', home: 'Yes' });
  const [ask] = asked(J('ask', 'facts'));
  assert.match(ask.text, /May we text you\?/, 'the note does not settle it');
  assert.equal(J('facts', 'answer', ask.id, 'No').code, 0);
  assert.deepEqual(say('Jobs in San Francisco. 5 days a week in an office is fine.').readAgain, [j.key]);
  assert.deepEqual(filled(), { sms: 'No' }, 'nothing worked out from the old note is left');
  write({ move: ['work', 'Yes'], days: ['work', '5 days a week'], home: canada });
  assert.deepEqual(filled(), { move: 'Yes', days: '5 days a week', sms: 'No', home: 'Yes' });
  assert.deepEqual(J('fact', 'set', 'location', 'San Francisco, CA').json.readAgain, [j.key]);
  assert.deepEqual(filled(), { sms: 'No' }, 'nor from the old address');
});

test('a text written for one job knows the form\'s limit, shows as ours on the card, and waits for the yes', () => {
  reset({});
  const note = path.join(home, 'note.txt');
  fs.writeFileSync(note, 'Only backend jobs, please.');
  assert.equal(J('prefs', 'set', '--file', note, '--wants', 'same').code, 0);
  const j = mkJob({ key: 'https://boards.greenhouse.io/co6/jobs/6', status: 'prepared', company: 'Acme', ...TORONTO, questions: [{ id: 'why', label: 'Why us?', required: true, type: 'textarea', maxLength: 400 }], form: { why: { from: 'ask' } }});
  store.updateState((s) => { s.jobs[j.key] = j; });
  const questions = path.join(home, 'why.json');
  fs.writeFileSync(questions, JSON.stringify(j.questions));
  assert.equal(J('sheet', 'build', j.key, '--questions', questions).code, 0);
  const p = J('write-prompt', j.key).json;
  const prompt = writerReads(p);
  assert.match(prompt, /Only backend jobs, please\./, 'the writer sees the note here too');
  assert.match(prompt, /"place":"Toronto, ON"/, 'and the job\'s place');
  assert.match(prompt, /"limit":400/, 'and the form\'s limit');
  const says = (text) => { const file = path.join(home, 'why-answer.json'); fs.writeFileSync(file, JSON.stringify(writerSays({ [j.key]: { why: [null, text] } }))); return file; };
  assert.match(J('write-result', j.key, '--result', says('I like compilers.')).json.error, /--part-id/, 'a result says which prompt it answers');
  assert.match(J('write-result', j.key, '--result', says('I like compilers. '.repeat(30)), '--part-id', p.id).json.refused[0].problems[0], /400/);
  assert.equal(J('write-result', j.key, '--result', says('I like compilers.'), ...partId(home, { prompt: [j.key] })).code, 0);
  assert.deepEqual(store.loadState().jobs[j.key].sheet.fields.map((f) => [f.value, f.tag]), [['I like compilers.', 'new_writing']]);
  assert.match(J('ask', 'approval', '--key', j.key).json.questions[0].question, /I wrote this, check it:\nWhy us\? "I like compilers\."/);
});

test('the writer gets a half-filled form as it stands: it fills only what is open or asked for again, and what the person typed stays', () => {
  reset({ facts: { location: 'Toronto, ON' } });
  const text = (id, label) => ({ id, label, required: true, type: 'textarea' });
  const said = (answer) => ({ from: 'said', answer });
  const j = mkJob({ key: 'https://boards.greenhouse.io/co8/jobs/8', status: 'shortlisted', company: 'Acme', mark: 'fit', fit: 90, action: 'send', ...TORONTO, form: {}, questions: [text('pay', 'Desired salary?'), { id: 'led', ...sel('Have you led a team?') }, { id: 'home', ...sel('Do you live in Canada?') }, text('why', 'Why us?')] });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const file = path.join(home, 'form.json');
  // A writer that answers every field, whatever it was asked.
  const all = (why) => { fs.writeFileSync(file, JSON.stringify(writerSays({ [j.key]: { pay: { is: 'wanted_pay', ...said('210000 USD') }, led: said('Yes'), home: said('Yes'), why: [null, why] } }))); return file; };
  const filled = () => Object.fromEntries(store.loadState().jobs[j.key].sheet.fields.map((f) => [f.id, f.value]));
  const shown = (prompt) => JSON.parse(/<data>\n(.*)\n<\/data>/.exec(prompt)[1]).forms[0].fields.map((f) => f.filled ?? `${f.id} is open`);
  const type = (label, value) => assert.equal(J('answer', 'add', '--key', j.key, '--label', label, '--value', value).code, 0);
  J('work');
  assert.equal(J('write-result', '--round', '--result', all('I like compilers.'), ...partId(home, { prompt: true })).code, 0);
  type('pay', '240000 USD');
  type('led', 'No');
  const theirs = { pay: '240000 USD', led: 'No', home: 'Yes' };
  assert.equal(J('write-prompt', j.key).json.nothing, true, 'nothing is open');
  // "Write the Why us again": the whole form is in the prompt, and one field of it is open
  const again = () => J('write-prompt', j.key, '--again', 'Why us?').json;
  let p = again();
  assert.deepEqual(shown(writerReads(p)), ['240000 USD', 'No', 'Yes', 'why is open']);
  assert.equal(J('write-result', j.key, '--result', all('I like parsers.'), '--part-id', p.id).code, 0);
  assert.deepEqual(filled(), { ...theirs, why: 'I like parsers.' });
  // a text that they approved gives way when they ask for it again, and not when they typed their own while the writer worked
  assert.equal(J('writing', 'approve', j.key).code, 0);
  p = again();
  assert.equal(J('write-result', j.key, '--result', all('I like linkers.'), '--part-id', p.id).code, 0);
  assert.deepEqual([filled(), store.loadState().jobs[j.key].sheet.fields.at(-1).tag], [{ ...theirs, why: 'I like linkers.' }, 'new_writing']);
  p = again();
  type('why', 'My own words.');
  assert.equal(J('write-result', j.key, '--result', all('I like loaders.'), '--part-id', p.id).code, 0);
  assert.deepEqual(filled(), { ...theirs, why: 'My own words.' });
  // a changed fact sends the form round again: the same holds
  assert.deepEqual(J('fact', 'set', 'location', 'Boston, MA').json.readAgain, [j.key]);
  J('work');
  assert.deepEqual(shown(writerReads(J('write-prompt', '--round').json)), ['240000 USD', 'No', 'home is open', 'My own words.']);
  assert.equal(J('write-result', '--round', '--result', all('I like loaders.'), ...partId(home)).code, 0);
  assert.deepEqual(filled(), { ...theirs, why: 'My own words.' });
});

test('one job\'s answer rests on what its prompt showed: a fact that changed while the writer worked sends the form back, and a site they have an account on does not', () => {
  reset({ facts: { location: 'Toronto, ON' } });
  const j = mkJob({ key: 'https://boards.greenhouse.io/co9/jobs/9', status: 'prepared', company: 'Acme', mark: 'fit', fit: 90, action: 'send', ...TORONTO, form: {} });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const file = path.join(home, 'live.json');
  fs.writeFileSync(file, JSON.stringify([{ id: 'home', ...sel('Do you live in Canada?') }]));
  assert.equal(J('sheet', 'build', j.key, '--questions', file).code, 0);
  const hand = (between) => {
    const id = partId(home, { prompt: [j.key] });
    assert.equal(between().code, 0);
    fs.writeFileSync(file, JSON.stringify(writerSays({ [j.key]: { home: { from: 'said', answer: 'Yes' } } })));
    return J('write-result', j.key, '--result', file, ...id).json.readAgain;
  };
  assert.equal(hand(() => J('fact', 'set', 'account', 'jobs.example.test')), undefined);
  assert.equal(J('fact', 'set', 'account', 'more.example.test').json.readAgain, undefined);
  store.updateState((s) => { Object.assign(s.jobs[j.key], { form: {}, readFrom: undefined }); s.jobs[j.key].sheet.fields = []; });
  assert.deepEqual(hand(() => J('fact', 'set', 'location', 'San Francisco, CA')), [j.key]);
});

test('a form that waits in Chrome with a bot check or a code is not filled again when a fact changes: they may have submitted it', () => {
  for (const reason of ['captcha', 'email_code']) {
    reset({});
    const j = asking(1, 'Maple Placeholder');
    round({ 'Maple Placeholder': 'No' });
    store.updateState((s) => { s.jobs[j.key].fillReady = { at: new Date().toISOString(), [reason]: true }; });
    assert.equal(J('fact', 'set', 'email', 'pat.new@example.test').code, 0);
    assert.equal(store.loadState().jobs[j.key].fillReady?.[reason], true);
  }
});

test('an answer about sponsorship for Toronto never stays on the form when the job is now in San Francisco', () => {
  const both = { city: 'Toronto', region: 'ON', rawLocation: 'Toronto, ON | San Francisco, CA' };
  const [toronto, sf] = [{ office: 'Toronto, ON' }, { office: 'San Francisco, CA' }];
  for (const [name, was, then] of [
    ['both reads name an office', { ...both, ...toronto }, sf],
    ['the first read named none', { ...both, office: null }, sf],
    ['the board adds the office', { rawLocation: 'Toronto, ON', office: null }, { ...both, ...sf }],
    ['the board drops Toronto', { ...both, ...toronto }, { city: 'San Francisco', region: 'CA', rawLocation: 'San Francisco, CA', office: null }],
  ]) for (const from of ['the writer', 'an answer that main saved']) {
    reset({ facts: { work_status: 'No sponsorship needed in Canada.' } });
    const j = asking(1, 'Acme', SPONSOR, was);
    round({ Acme: 'No' });
    if (from === 'an answer that main saved') {
      addAnswer({ question: SPONSOR, field: 'work', answer: 'No', how: 'typed', source: j.key, type: sel('').type, perJob: true });
      store.updateState((s) => { Object.assign(s.jobs[j.key], { fieldMap: { work: { source: 'work' } }, form: undefined, readFrom: undefined }); }); // as main saved it
    } else assert.equal(now(j)[0], 'No');
    const { office, ...place } = then;
    store.updateState((s) => { Object.assign(s.jobs[j.key], place); });
    J('profile', 'set', '{"search":{"role":"engineer","roleWords":["golang"]}}'); // the job is read again
    const { rev } = J('review', 'show', j.key).json.jobs[0];
    assert.equal(J('ops', JSON.stringify([{ op: 'rank', key: j.key, rev, fit: 90, action: 'send', office, line: 'fits' }])).code, 0);
    J('work');
    assert.deepEqual(now(j).slice(0, 2), [undefined, 'shortlisted'], `${name}, ${from}`);
    assert.match(round({}), /"place": ?"San Francisco/);
    assert.deepEqual([now(j)[0], store.loadState().jobs[j.key].sheet.unanswered.map((u) => u.id)], [undefined, ['work']], `${name}, ${from}: their words do not settle it, so they are asked`);
  }
});

test('they correct what they said about sponsorship: every form not sent yet goes back to the writer, and a yes counts only where the answer stays the same', () => {
  reset({ facts: { work_status: 'I need no sponsorship.' } });
  const [a, b, tab] = [asking(90, 'Acme'), asking(91, 'Globex', 'Can you start without a work permit check?'), asking(92, 'Initech')];
  round({ Acme: 'No', Globex: 'Yes', Initech: 'No' });
  for (const j of [a, b, tab]) yes(j);
  store.updateState((s) => { s.jobs[tab.key].fillReady = { at: new Date().toISOString(), tab: 't1' }; });
  const r = J('fact', 'set', 'work_status', 'I need sponsorship.').json;
  assert.deepEqual(r.readAgain, [a.key, b.key]);
  assert.match(r.say, /Initech is already filled in an open tab/);
  assert.deepEqual(now(a), [undefined, 'shortlisted', true], 'nothing goes out before the writer read the new words');
  J('ask', 'approval', '--key', tab.key);
  assert.equal(J('approve', tab.key, '--submit-now').json.why, 'sheet_changed', 'the filled form is not submitted with the old answer');
  assert.match(round({ Acme: 'Yes', Globex: 'Yes', Initech: 'Yes' }), /I need sponsorship\./);
  assert.deepEqual([a, b, tab].map(now), [['Yes', 'apply_ready', false], ['Yes', 'apply_ready', true], ['Yes', 'apply_ready', false]]);
});

test('fill-only set for a job or its company after its sheet was built: the attestation the sheet ticked waits for the person', () => {
  const CERTIFY = 'I certify the information in this application is true and complete';
  reset({ places: ['Toronto'], applyMode: 'auto_no_new' });
  const build = (n, company) => {
    const j = mkJob({ key: `https://boards.greenhouse.io/co${n}/jobs/${n}`, status: 'prepared', company, title: 'Backend Engineer', ...TORONTO });
    store.updateState((s) => { s.jobs[j.key] = j; });
    const file = path.join(home, `q${n}.json`);
    fs.writeFileSync(file, JSON.stringify([{ label: 'Email', required: true, type: 'input_text' }, sel(CERTIFY)]));
    assert.equal(J('sheet', 'build', j.key, '--questions', file).code, 0);
    return j;
  };
  const waits = (j) => (store.loadState().jobs[j.key].sheet.unanswered || []).some((u) => u.label === CERTIFY && u.ack === 'attest');
  const a = build(60, 'Initech Placeholder');
  const b = build(61, 'Globex');
  assert.equal(waits(a) || waits(b), false, 'an auto mode covers the attestation');
  assert.equal(J('fillonly', a.key, 'on').code, 0);
  assert.equal(waits(a), true, 'J fillonly on: the job\'s attestation waits');
  assert.equal(J('rules', 'add', '--effect', 'fill_only', '--value', 'Globex', '--words', 'I submit Globex myself').code, 0);
  assert.equal(waits(b), true, 'a fill_only rule for the company: its attestation waits');
  // the fill_only mode has no approval for each job: a switch to it builds every ready sheet again
  const c = build(62, 'Hooli Placeholder');
  assert.equal(waits(c), false);
  assert.equal(J('profile', 'set', JSON.stringify({ applyMode: 'fill_only' })).code, 0);
  assert.equal(waits(c), true, 'the fill_only mode: the attestation the sheet ticked waits');
});

test('a browser stop stays when an answer builds the sheet again', () => {
  for (const [n, applyMode] of [[70, 'attended'], [71, 'auto_no_new']]) {
    reset({ places: ['Toronto', 'New York'], applyMode });
    const a = prepared(n, 'Stopgap Placeholder', NEW_YORK);
    assert.equal(J('stop', a.key, '--kind', 'captcha').code, 0);
    // an answer to another question builds the sheet again, still open: the stop stays next to the sheet's own hold
    assert.equal(J('answer', 'add', '--label', 'Anything else?', '--value', 'No', '--key', a.key).code, 0);
    assert.equal(field(a), undefined, `${applyMode}: the sheet was built again, still open`);
    const parked = store.loadState().jobs[a.key].parked;
    assert.ok(parked && parked.reasons.includes('captcha'), `${applyMode}: the captcha stop stays until the person lifts it`);
    // the person answers: the sheet passes, the hold for the answer goes and the stop stays
    J('fact', 'set', 'work_status', 'No sponsorship needed.');
    round({ 'Stopgap Placeholder': 'No' });
    assert.equal(field(a).value, 'No');
    assert.deepEqual(store.loadState().jobs[a.key].parked.reasons, ['captcha'], `${applyMode}: only the stop is left`);
  }
});

test('the report shows the attestation that a yes ticks, so a yes for many sheets at once never covers one the person did not see', () => {
  const CERTIFY = 'I certify the information in this application is true and complete';
  reset({ places: ['Toronto'] });
  const j = mkJob({ key: 'https://boards.greenhouse.io/co80/jobs/80', status: 'prepared', company: 'Initrode Placeholder', title: 'Backend Engineer', ...TORONTO });
  store.updateState((s) => { s.jobs[j.key] = j; });
  const file = path.join(home, 'q80.json');
  fs.writeFileSync(file, JSON.stringify([{ label: 'Email', required: true, type: 'input_text' }, sel(CERTIFY)]));
  assert.equal(J('sheet', 'build', j.key, '--questions', file).code, 0);
  J('sheet', 'check', j.key);
  const line = `attestation, "${CERTIFY}": Yes`;
  assert.ok(J('report').stdout.includes(line), 'the short report');
  assert.ok(J('report', '--all').stdout.includes(line), 'the full report');
});
