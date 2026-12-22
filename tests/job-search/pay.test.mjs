import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { handOut, lastCheck, mkJob, noReferrals, runJobs, tmpHome } from './helpers/env.mjs';

// The pay on a form: the writer reads the field, the person's words and the posted pay; code checks each part and works out the number.
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const { payFor, payText, typedTier } = await import(`${S}pay.mjs`);
const { payOf } = await import(`${S}boards.mjs`);
const prefs = await import(`${S}prefs.mjs`);
const store = await import(`${S}store.mjs`);
const prep = await import(`${S}prepare.mjs`);
const sheets = await import(`${S}sheet.mjs`);
const { sameValue } = await import(`${S}values.mjs`);
const { approvalLines } = await import(`${S}questions.mjs`);
const J = (...a) => runJobs(home, a);

const NOTE = 'Backend roles in Toronto. I want 150k CAD base.';
const CAD = { currency: 'CAD', period: 'year', basis: 'base' };
const cad = (min, max) => ({ min, max, currency: 'CAD', period: 'year', basis: 'base', where: null });
const FIELD = { id: 'pay', label: 'What are your salary expectations?', required: true, type: 'input_text' };
// What the writer reads: a field that asks for yearly base pay in CAD, the person's words, and the first posted tier.
const pick = (over = {}) => ({ asks: CAD, words: 'I want 150k CAD base', want: { amounts: [150000], ...CAD }, floor: null, amount: null, tier: { n: 0, ...CAD }, hold: null, ...over });
const on = (pay, over = {}, { q = FIELD, note = NOTE, desc = '' } = {}) => payFor(q, pick(over), { pay, desc }, note);

test('the number is the higher of the person\'s top number and the posted middle, never above the posted top; with no posted pay it is theirs', () => {
  const at = (min, max) => { const r = on([cad(min, max)]); return [r.value, r.from]; };
  assert.deepEqual(at(110000, 140000), ['140000 CAD', 'the top of the posted 110,000–140,000 CAD; you want 150,000']);
  assert.deepEqual(at(140000, 180000), ['160000 CAD', 'the middle of the posted 140,000–180,000 CAD; you want 150,000']);
  assert.deepEqual(at(140000, 156000), ['150000 CAD', 'your number; posted 140,000–156,000 CAD']);
  assert.deepEqual(at(160000, 190000), ['175000 CAD', 'the middle of the posted 160,000–190,000 CAD; you want 150,000']);
  const none = on([], { tier: 'none' });
  assert.deepEqual([none.value, none.from], ['150000 CAD', 'your number; no pay is posted']);
  // a range of their own: its top is the number
  const note = 'I want $180k-$200k USD.';
  const USD = { ...CAD, currency: 'USD' };
  const usd = (min, max) => on([{ ...cad(min, max), currency: 'USD' }], { asks: USD, words: '$180k-$200k USD', want: { amounts: [180000, 200000], ...USD }, tier: { n: 0, ...USD } }, { note }).value;
  assert.deepEqual([usd(250000, 270000), usd(190000, 210000), usd(150000, 170000)], ['260000 USD', '200000 USD', '170000 USD']);
});

test('the person\'s own words win: their rule sets the number, a floor never bends, and a rule code cannot check is asked', () => {
  const note = 'I want 150k CAD base. Ask for the number in the range closest to that.';
  const rule = (min, max, amount) => on([cad(min, max)], { words: note, amount }, { note });
  assert.equal(rule(160000, 190000, 160000).value, '160000 CAD');
  assert.equal(rule(140000, 180000, 150000).value, '150000 CAD');
  assert.match(rule(160000, 190000, 160000).from, /by your words: .*closest to that.*posted 160,000–190,000 CAD/);
  assert.ok(rule(160000, 190000, 165000).ask, 'a number that is neither theirs nor the posted low, middle or top');
  const firm = 'I want 150k CAD, never under 140k.';
  const floor = (min, max) => on([cad(min, max)], { words: 'I want 150k CAD, never under 140k', floor: 140000 }, { note: firm });
  assert.equal(floor(120000, 145000).value, '145000 CAD');
  assert.match(floor(110000, 130000).ask, /stops at 130,000 CAD, under the 140,000 you won't go below/);
});

const MIN = "I won't go below CAD 150k base.";
const lone = (over = {}) => ({ words: MIN, want: { amounts: [], ...CAD }, floor: 150000, ...over });
test('a minimum is never the number to ask for: alone it gives no number, next to one it only refuses less, and their own words can still ask for it', () => {
  const at = (pay, over = {}, words = MIN) => on(pay, { ...lone({ words }), tier: pay.length ? { n: 0, ...CAD } : 'none', ...over }, { note: words });
  // alone, with nothing posted and with a range over it, and however the writer says that there is no number to ask for
  for (const pay of [[], [cad(160000, 200000)]]) for (const want of [{ amounts: [], ...CAD }, null]) assert.deepEqual(at(pay, { want }), { never: true, minimum: MIN });
  assert.ok(at([], { floor: 140000 }).ask, 'a minimum the words do not have');
  const both = 'I want 180k CAD base, never below 150k.';
  const target = { want: { amounts: [180000], ...CAD } };
  assert.deepEqual([at([], target, both).value, at([cad(140000, 160000)], target, both).value], ['180000 CAD', '160000 CAD']);
  assert.match(at([cad(110000, 130000)], target, both).ask, /under the 150,000 you won't go below/);
  assert.equal(at([], { amount: 150000 }, `${MIN} Give that number on forms.`).value, '150000 CAD');
  assert.equal(at([], { want: { amounts: [150000], ...CAD } }, 'I want 150k CAD base, not a dollar less.').value, '150000 CAD', 'a number they want can be their minimum too');
  assert.equal(at([cad(160000, 200000)], { amount: 180000 }, `${MIN} Ask for the middle of the range.`).value, '180000 CAD');
});

test('a posted range that is for one place says which, so a range of another place shows on the card', () => {
  const van = { ...cad(190000, 210000), where: 'Vancouver' };
  assert.equal(on([van]).from, 'the middle of the posted Vancouver range, 190,000–210,000 CAD; you want 150,000');
  assert.equal(on([{ ...van, min: 140000, max: 156000 }]).from, 'your number; posted Vancouver range, 140,000–156,000 CAD');
});

test('a currency, a period or a base and total that differ are asked, never converted', () => {
  const ask = (over, pay = [cad(140000, 180000)]) => on(pay, over).ask;
  assert.match(ask({ asks: { ...CAD, currency: 'USD' } }), /in USD and you gave yours in CAD/);
  assert.match(ask({ asks: { ...CAD, period: 'month' } }), /by the month and you gave yours by the year/);
  assert.match(ask({ asks: { ...CAD, basis: 'total' } }), /as total pay and you gave yours as base pay/);
  assert.match(ask({ tier: { n: 0, ...CAD, currency: 'USD' } }, [{ ...cad(140000, 180000), currency: 'USD' }]), /posted pay is in USD/);
  assert.equal(on([cad(140000, 180000)], { asks: CAD }, { q: { ...FIELD, label: 'Desired salary (USD)' } }).value, undefined, 'the field names another currency than the reading');
  assert.match(ask({ hold: 'this job lists pay for two places' }), /two places/);
  // the source's own currency wins over a reading of it, and a "$" that is no CAD sign is no CAD pay
  assert.ok(ask({}, [{ ...cad(140000, 180000), currency: 'USD' }]));
  assert.ok(ask({ tier: { n: 0, min: 140000, max: 180000, ...CAD } }, payOf('The salary range is \u20ac140,000 - \u20ac180,000.')));
});

test('a pay that only prose gives has no numbers of its own: the ends are the writer\'s, with the words around it', () => {
  const at = (text, min, max) => { const pay = payOf(text); return [pay[0].line, on(pay, { tier: { n: 0, min, max, ...CAD } }).value]; };
  assert.deepEqual(at('Salary: starting at $120,000 CAD.', 120000, null), ['Salary: starting at $120,000 CAD.', '150000 CAD']);
  assert.deepEqual(at('Salary: $140k+ CAD.', 140000, null), ['Salary: $140k+ CAD.', '150000 CAD']);
  assert.deepEqual(at('Salary: up to $200,000 CAD.', null, 200000), ['Salary: up to $200,000 CAD.', '150000 CAD']);
  assert.equal(at('The salary range is $150,000 - $180,000 CAD.', 150000, 180000)[1], '165000 CAD');
  assert.equal(at('Salary: starting at $120,000 CAD.', null, null)[1], undefined, 'no end read: asked');
  assert.equal(at('Salary: starting at $120,000 CAD.', 110000, null)[1], undefined, 'an amount the words do not have');
});

test('a reading that the note or the posting does not hold is no reading', () => {
  const ask = (over, more) => on([cad(140000, 180000)], over, more).ask;
  assert.ok(ask({ words: 'I want 190k CAD' }), 'words the note does not have');
  assert.ok(ask({ want: { amounts: [190000], ...CAD } }), 'a number the words do not have');
  assert.ok(ask({ tier: { n: 3, ...CAD } }), 'a tier the posting does not have');
  assert.ok(ask({ tier: { words: 'from 200,000 CAD', min: 200000, max: null, ...CAD } }, { desc: 'We pay well.' }), 'a pay the text does not have');
  assert.equal(on([], { tier: { words: 'between 140,000 and 180,000 CAD', min: 140000, max: 180000, ...CAD } }, { desc: 'You earn between 140,000 and 180,000 CAD a year.' }).value, '160000 CAD', 'a pay that only the text gives');
  assert.equal(on([cad(140000, 180000)], { words: null }).never, true, 'the note gives no pay');
});

test('a reading that the field\'s label, the person\'s clause or the posting contradicts is asked; a clause with no currency is asked about once, in general', () => {
  const USD = { ...CAD, currency: 'USD' };
  const posted = [cad(140000, 180000)];
  // the same target and posting each time, and what the writer read
  const reads = (label, over = {}, note = NOTE) => on(posted, over, { q: { ...FIELD, label }, note });
  assert.equal(reads('Desired annual base salary (CAD)').value, '160000 CAD');
  assert.ok(reads('Desired annual base salary (USD)').ask, 'a USD field read as CAD');
  assert.ok(reads('Hourly rate (CAD)').ask, 'an hourly field read as yearly');
  const two = 'Toronto 150k CAD base, SF 110k USD base';
  assert.ok(reads('Desired salary (USD)', { asks: USD, words: two, want: { amounts: [150000], ...USD } }, two).ask, 'the CAD number with the USD of the other city');
  for (const note of ['I want 150k base', 'about $150k']) assert.equal(reads('Desired salary', { words: note }, note).never, true, `a currency that "${note}" does not say`);
  const said = (words, want = CAD, amounts = [150000]) => on([], { words, want: { amounts, ...want }, asks: want, tier: 'none' }, { note: words });
  assert.ok(said('I want 150k USD').ask, 'USD read as CAD');
  assert.ok(said('85 CAD an hour', CAD, [85]).ask, 'an hourly rate read as a yearly one');
  assert.ok(said('85 CAD an hour, or 150k a year', { ...CAD, period: 'hour' }).ask, 'the yearly number with the hour');
  assert.ok(said('150k CAD TC').ask, 'total pay read as base');
  assert.equal(said('150k cad').value, '150000 CAD');
  assert.ok(on(payOf('The pay range is $45 - $60 per hour.'), { tier: { n: 0, min: 45, max: 60, ...CAD } }).ask, 'a posted hourly rate read as a yearly one');
});

test('a dropdown gets the choice that holds the number, a number field gets digits, and no clear choice is asked', () => {
  const list = { ...FIELD, type: 'multi_value_single_select', options: ['Under $140,000', '$140,000 - $160,000', '$160,000 - $180,000', 'Prefer not to say'] };
  const brackets = [{ option: list.options[0], min: null, max: 140000 }, { option: list.options[1], min: 140000, max: 160000 }, { option: list.options[2], min: 160000, max: 180000 }];
  const r = on([cad(140000, 180000)], { brackets }, { q: list });
  assert.equal(r.value, '$160,000 - $180,000', 'a number two choices share goes to the higher one');
  assert.match(r.from, /holds 160,000 CAD, the middle of the posted/);
  assert.ok(on([cad(200000, 240000)], { brackets }, { q: list }).ask, 'no choice holds 220,000');
  assert.ok(on([cad(140000, 180000)], { brackets: [{ option: list.options[1], min: 140000, max: 170000 }] }, { q: list }).ask, 'a bracket its own words do not say');
  assert.equal(on([cad(140000, 180000)], {}, { q: { ...FIELD, type: 'number' } }).value, '160000');
});

test('a source\'s own pay is typed, and prints with its period, its place and its currency', () => {
  assert.deepEqual(typedTier({ min: 20, max: 25, currency: 'USD', period: 'per-hour-wage' }), { min: 20, max: 25, currency: 'USD', period: 'hour', basis: null, where: null });
  assert.equal(payText([typedTier({ min: 20, max: 25, currency: 'USD', period: 'per-hour-wage' }), typedTier({ min: 90000, max: null, currency: 'EUR', period: '1 YEAR', where: 'Berlin' })]), '20-25 USD per hour; Berlin: 90000+ EUR');
  assert.equal(typedTier({ min: null, max: null, currency: 'USD', period: 'year' }), null);
  // a unit code has no name for keeps its word, and is no yearly pay
  const project = typedTier({ min: 500, max: 900, currency: 'USD', period: 'project' });
  assert.deepEqual([project.period, payText([project])], [null, '500-900 USD/project']);
});

// ---- through the commands ------------------------------------------------------------------------------------------------------------------
const profileFile = path.join(home, '.tenjin-skills', 'job-search', 'profile.json');
const save = (name, value) => { const f = path.join(home, name); fs.writeFileSync(f, typeof value === 'string' ? value : JSON.stringify(value)); return f; };
const jobAt = (n, pay, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, company: `Acme ${n}`, city: 'Toronto', country: 'CA', status: 'shortlisted', mark: 'fit', fit: 90, placeFit: 'yes', fieldMap: {}, questions: [{ ...FIELD }], pay, ...over });
const put = (...jobs) => store.updateState((s) => { for (const j of jobs) s.jobs[j.key] = j; });
const jobNow = (j) => store.loadState().jobs[j.key];
const paid = (j) => (jobNow(j).sheet.fields.find((f) => f.id === 'pay') || {}).value;
// One round of the writer over every form that waits for it.
const round = (read) => {
  J('work');
  const asked = J('write-prompt', '--round').json;
  const waiting = Object.values(store.loadState().jobs).filter((j) => j.needsWriting);
  const map = Object.fromEntries(waiting.map((j) => [j.key, { pay: { source: 'wanted_pay', pay: read(j) } }]));
  const r = J('write-result', '--round', '--result', save('round.json', { map, answers: {} }));
  assert.equal(r.code, 0, r.stdout);
  return { prompt: asked.prompt, waiting: waiting.map((j) => j.key), next: r.json.next };
};
const usual = (j) => pick({ tier: j.pay.length ? { n: 0, ...CAD } : 'none' });
beforeEach(() => {
  fs.rmSync(path.join(home, '.tenjin-skills'), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(profileFile), { recursive: true });
  fs.writeFileSync(profileFile, JSON.stringify({ applyMode: 'attended', facts: { first_name: 'Ada' }, resumeText: 'Ada, engineer', search: { role: 'engineer', places: ['Toronto'] } }));
  prefs.setNote(NOTE);
  store.updateState((s) => { noReferrals(s); });
});

test('jobs that pay under, across and over the target, and one with no pay, each get their own number and show where it came from', () => {
  const jobs = [jobAt(1, [cad(110000, 140000)]), jobAt(2, [cad(140000, 180000)]), jobAt(3, [cad(170000, 190000)]), jobAt(4, [])];
  put(...jobs);
  const { prompt } = round(usual);
  assert.match(prompt, /I want 150k CAD base/, 'the writer reads the note');
  assert.deepEqual(jobs.map(paid), ['140000 CAD', '160000 CAD', '180000 CAD', '150000 CAD']);
  assert.deepEqual(jobs.map((j) => jobNow(j).status), ['apply_ready', 'apply_ready', 'apply_ready', 'apply_ready']);
  assert.match(approvalLines(jobNow(jobs[1])).said.join(), /Pay: 160000 CAD \(the middle of the posted 140,000–180,000 CAD; you want 150,000\)/);
  // nothing is kept that a next form could take the number from
  assert.deepEqual(JSON.parse(fs.readFileSync(profileFile, 'utf8')).facts, { first_name: 'Ada' });
  assert.equal(fs.existsSync(path.join(path.dirname(profileFile), 'answers.json')), false);
});

test('a changed note, or a changed posting, sends each form that waits back to the writer; a yes counts again only for the same form', () => {
  const [a, b] = [jobAt(1, [cad(140000, 180000)]), jobAt(2, [cad(110000, 140000)])];
  put(a, b);
  round(usual);
  for (const j of [a, b]) J('ask', 'approval', '--key', j.key);
  for (const j of [a, b]) assert.equal(J('approve', j.key).code, 0);
  const set = J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'Backend roles in Toronto. I want 170k CAD base.')).json;
  assert.deepEqual(set.payAgain, [a.key, b.key]);
  assert.equal(paid(a), undefined, 'the old number is on no form');
  const again = round((j) => pick({ words: 'I want 170k CAD base', want: { amounts: [170000], ...CAD }, tier: { n: 0, ...CAD } }));
  assert.deepEqual(again.waiting, [a.key, b.key]);
  assert.deepEqual([paid(a), paid(b)], ['170000 CAD', '140000 CAD']);
  const s = store.loadState();
  assert.equal(s.approvals[a.key], undefined, 'another number needs another yes');
  assert.equal(s.approvals[b.key].sheetHash, s.jobs[b.key].sheet.hash, 'the same form keeps its yes');
  store.updateState((st) => { st.jobs[b.key].pay = [cad(110000, 150000)]; });
  J('work');
  assert.equal(jobNow(b).needsWriting, true, 'the posting changed its pay');
  // the writer says nothing of it: the person is asked, and the form does not go round again
  J('write-prompt', '--round');
  J('write-result', '--round', '--result', save('round.json', { map: { [b.key]: {} }, answers: {} }));
  assert.deepEqual([jobNow(b).needsWriting, jobNow(b).sheet.unanswered.map((u) => u.id)], [false, ['pay']]);
});

test('a note that changes while a helper fills the form stops the send; a form past its last check stays as it is', () => {
  const [a, b] = [jobAt(1, [cad(140000, 180000)]), jobAt(2, [cad(140000, 180000)])];
  put(a, b);
  round(usual);
  for (const j of [a, b]) { J('ask', 'approval', '--key', j.key); assert.equal(J('approve', j.key).code, 0); }
  J('batch', 'open');
  store.updateState((s) => { for (const j of [a, b]) handOut(s, j.key, { tab: 't1' }); });
  const steps = [a, b].map((j) => jobNow(j).inFlight.step);
  const check = (j, step) => J('may-submit', step, jobNow(j).sheet.hash, '--tab', 't1', '--url', j.employerPosting.url, '--read', save('read.json', [{ id: 'pay', label: FIELD.label, value: '$160,000', required: true }]));
  const yes = check(b, steps[1]).json;
  assert.equal(yes.ok, true, JSON.stringify(yes));
  const hash = jobNow(b).sheet.hash;
  assert.deepEqual(J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'I want 170k CAD base.')).json.payAgain, [a.key]);
  const no = check(a, steps[0]);
  assert.deepEqual([no.code, no.json.why], [4, 'sheet_changed']);
  assert.equal(jobNow(b).sheet.hash, hash);
  J('batch', 'close');
  // a new rule builds every sheet again, but not one that is going out: its result can still be recorded
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never say I used no AI').code, 0);
  assert.equal(J('ops', JSON.stringify([{ op: 'transition', key: b.key, to: 'submitted' }])).code, 0);
  assert.equal(jobNow(b).status, 'submitted');
});

test('a note that changes while a filled form waits in its tab: the person hears that the tab has the old pay, and it never goes out twice', () => {
  const [a, b] = [jobAt(1, [cad(140000, 180000)]), jobAt(2, [cad(140000, 180000)])];
  put(a, b);
  round(usual);
  for (const j of [a, b]) { J('ask', 'approval', '--key', j.key); assert.equal(J('approve', j.key).code, 0); }
  store.updateState((s) => { for (const j of [a, b]) s.jobs[j.key].fillReady = { at: new Date().toISOString(), tab: 't1' }; });
  const set = J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'I want 170k CAD base.')).json;
  assert.equal(set.payAgain, undefined);
  assert.match(set.say, /Acme 1, Acme 2 is already filled in an open tab/);
  // they had submitted one of them
  assert.equal(J('submitted', a.key).code, 0);
  assert.equal(jobNow(a).status, 'submitted');
  // "Submit it now" for the other: not with the old pay
  J('ask', 'approval', '--key', b.key);
  const now = J('approve', b.key, '--submit-now');
  assert.deepEqual([now.code, now.json.why], [4, 'sheet_changed']);
  round((j) => pick({ words: 'I want 170k CAD base', want: { amounts: [170000], ...CAD }, tier: { n: 0, ...CAD } }));
  assert.deepEqual([paid(b), jobNow(b).fillReady, store.loadState().approvals[b.key]], ['170000 CAD', null, undefined]);
});

test('a form the person finishes after a bot check stays theirs when the note and then a rule change: it is never handed out again', () => {
  const a = jobAt(1, [cad(140000, 180000)]);
  put(a);
  round(usual);
  J('ask', 'approval', '--key', a.key);
  assert.equal(J('approve', a.key).code, 0);
  store.updateState((s) => { s.jobs[a.key].fillReady = { at: new Date().toISOString(), tab: 't1', captcha: true }; });
  J('prefs', 'set', '--wants', 'changed', '--file', save('note.txt', 'Remote is fine too. I want 150k CAD base.'));
  assert.equal(J('rules', 'add', '--effect', 'ai_use', '--value', 'never', '--words', 'never tick those boxes').code, 0);
  assert.deepEqual([jobNow(a).status, Boolean(jobNow(a).fillReady), Boolean(jobNow(a).needsWriting)], ['apply_ready', true, false]);
  assert.equal(J('submitted', a.key).code, 0);
  assert.equal(jobNow(a).status, 'submitted');
});

test('the note goes to the writer only with a form that requires pay: a field that asks for it in other words goes back once, with the note', () => {
  const odd = { ...FIELD, label: 'What number would make you move?' };
  const [a, b] = [jobAt(1, [], { questions: [odd] }), jobAt(2, [], { questions: [{ ...FIELD, id: 'pay_too', required: false }, odd] })];
  put(a, b);
  const none = round(() => undefined);
  assert.doesNotMatch(none.prompt, /150k/);
  const again = round((j) => (j.key === a.key ? usual(j) : undefined));
  assert.deepEqual(again.waiting, [a.key, b.key]);
  assert.match(again.prompt, /150k/);
  assert.equal(paid(a), '150000 CAD');
  assert.deepEqual([jobNow(b).needsWriting, jobNow(b).sheet.unanswered.length], [false, 1], 'a second call with no reading is the last: the person is asked');
});

test('a pay in the note with no currency goes to the main session first, also when nobody is there: with its code in the note the forms go on and nobody is asked', () => {
  J('profile', 'set', '{"applyMode":"auto_no_new"}');
  prefs.setNote('Backend roles in Toronto. I want 150k.');
  const jobs = [jobAt(1, [cad(140000, 180000)]), jobAt(2, [])];
  put(...jobs);
  assert.match(round((j) => ({ ...usual(j), words: 'I want 150k', want: { amounts: [150000], ...CAD } })).next, /J prefs set --wants same/);
  assert.deepEqual(jobs.map((j) => jobNow(j).parked.reasons), [['needs_facts'], ['needs_facts']]);
  assert.equal(J('prefs', 'set', '--wants', 'same', '--file', save('note.txt', 'Backend roles in Toronto. I want 150k (CAD).')).code, 0);
  const settled = round((j) => ({ ...usual(j), words: 'I want 150k (CAD)' }));
  assert.deepEqual([settled.waiting.length, settled.next, jobs.map(paid)], [2, undefined, ['160000 CAD', '150000 CAD']]);
  assert.deepEqual(jobs.map((j) => jobNow(j).parked), [null, null]);
});

test('a pay whose currency is unclear is asked once for every form, and the answer goes into the note', () => {
  prefs.setNote('Backend roles in Toronto. I want 150k.');
  const jobs = [jobAt(1, [cad(140000, 180000)]), jobAt(2, [])];
  put(...jobs, jobAt(3, [], { questions: [{ ...FIELD, required: false }] }));
  round((j) => ({ ...usual(j), words: 'I want 150k', want: { amounts: [150000], ...CAD } })); // a currency the note does not say
  const card = J('ask', 'facts').json;
  assert.equal(card.cards ? card.cards.flatMap((c) => c.questions).length : card.questions.length, 1, 'one question, though two forms need it');
  const id = Object.keys(store.loadState().factPlan)[0];
  assert.match(J('facts', 'answer', id, '$150k base').json.error, /currency code/);
  assert.equal(J('facts', 'answer', id, '150k CAD base').code, 0);
  assert.match(prefs.noteOf(), /I want 150k\.\nPay to ask for on forms: 150k CAD base$/);
  round((j) => pick({ words: '150k CAD base', tier: j.pay.length ? { n: 0, ...CAD } : 'none' }));
  assert.deepEqual(jobs.map(paid), ['160000 CAD', '150000 CAD']);
});

test('a note with only a minimum: an optional field stays blank, one question asks what to ask for, and its answer stands beside the minimum', () => {
  J('profile', 'set', '{"applyMode":"auto_no_new"}');
  const spaced = MIN.replace('below ', 'below\u00a0 '); // as pasted: the writer's excerpt has plain spaces
  prefs.setNote(`Backend roles in Toronto. ${spaced}\nNo crypto companies.`);
  const jobs = [jobAt(1, []), jobAt(2, [cad(160000, 200000)]), jobAt(3, [cad(110000, 140000)]), jobAt(4, [])];
  const optional = jobAt(5, [], { questions: [{ ...FIELD, required: false }] });
  put(...jobs, optional);
  const first = round((j) => ({ ...usual(j), ...lone() }));
  assert.deepEqual([...jobs, optional].map(paid), Array(5).fill(undefined));
  assert.deepEqual([jobNow(optional).status, jobNow(optional).sheet.unanswered], ['apply_ready', []], 'an optional field stays blank and holds nothing');
  assert.doesNotMatch(first.next, /J prefs set/, 'nothing in the note settles it, so nobody is told to settle it there');
  assert.deepEqual(jobs.map((j) => jobNow(j).parked.reasons), jobs.map(() => ['needs_facts']), 'with nobody there these jobs wait');
  // a number for one company only is that job's
  J('answer', 'add', '--key', jobs[3].key, '--label', 'pay', '--value', '170000 CAD');
  const card = J('ask', 'facts').json;
  const asked = card.cards ? card.cards.flatMap((c) => c.questions) : card.questions;
  assert.deepEqual(asked.map((q) => q.question), ['You told me your minimum. What should I ask for on forms?']);
  assert.match(J('ask', 'approval', '--key', jobs[0].key).json.plain[0].plain, /^You told me your minimum\./);
  assert.equal(J('facts', 'answer', Object.keys(store.loadState().factPlan)[0], '180k CAD').code, 0);
  assert.equal(prefs.noteOf(), `Backend roles in Toronto. ${spaced}\nPay to ask for on forms: 180k CAD\nNo crypto companies.`);
  const again = round((j) => ({ ...usual(j), ...lone({ words: `${MIN} Pay to ask for on forms: 180k CAD`, want: { amounts: [180000], ...CAD } }) }));
  assert.equal(again.waiting.length, 3, 'the job with its own number is not read again');
  assert.deepEqual(jobs.map(paid), ['180000 CAD', '180000 CAD', undefined, '170000 CAD']);
  assert.match(jobNow(jobs[2]).sheet.unanswered[0].about, /stops at 140,000 CAD, under the 150,000/, 'the minimum still holds');
});

test('a picked choice is compared by its exact text, an amount typed in a box by its value', () => {
  const list = { ...FIELD, type: 'multi_value_single_select', options: ['Under $140,000', 'Over $140,000'] };
  const [a, b, c] = [jobAt(1, [], { questions: [list] }), jobAt(2, [], { questions: [{ ...list, label: 'Current pay' }], fieldMap: { pay: { source: 'other_pay' } } }), jobAt(3, [])];
  put(a, b, c);
  J('answer', 'add', '--key', b.key, '--label', 'pay', '--value', list.options[0]);
  round((j) => ({ ...usual(j), brackets: [{ option: list.options[0], min: null, max: 140000 }, { option: list.options[1], min: 140000, max: null }] }));
  const shows = (j, got) => sameValue(jobNow(j).sheet.fields.find((f) => f.id === 'pay'), got);
  assert.deepEqual([paid(a), shows(a, 'Over $140,000'), shows(a, 'Under $140,000')], ['Over $140,000', true, false]);
  assert.deepEqual([shows(b, 'Under $140,000'), shows(b, 'Over $140,000')], [true, false]);
  assert.deepEqual([shows(c, '$150,000'), shows(c, '$140,000')], [true, false]);
});

test('the yes card of one job asks the same general question, and its answer goes into the note too', () => {
  prefs.setNote('Backend roles in Toronto.');
  const a = jobAt(1, [], { questions: [{ ...FIELD, type: 'multi_value_single_select', options: ['$140,000 - $160,000', '$160,000 - $180,000'] }] });
  put(a);
  round((j) => ({ ...usual(j), words: null, want: null }));
  const card = J('ask', 'approval', '--key', a.key).json;
  assert.deepEqual(card.plain.map((x) => x.fact), ['wanted_pay']);
  assert.doesNotMatch(card.plain[0].plain, /Acme|\$140,000 - \$160,000/, 'no job and no choice of one form');
  assert.equal(J('approve', a.key, '--facts', '{"wanted_pay":"150k CAD base"}').code, 0);
  assert.match(prefs.noteOf(), /150k CAD base/);
  assert.equal(jobNow(a).needsWriting, true);
  // with only a minimum in the note, its answer stands beside the minimum here too
  prefs.setNote(`${MIN}\nNo crypto companies.`);
  round((j) => ({ ...usual(j), ...lone() }));
  assert.equal(J('approve', a.key, '--facts', '{"wanted_pay":"180k CAD"}').code, 0);
  assert.equal(prefs.noteOf(), `${MIN}\nPay to ask for on forms: 180k CAD\nNo crypto companies.`);
});

test('what the note does not settle is asked for that job, and the answer stays on that job', () => {
  const [a, b] = [jobAt(1, []), jobAt(2, [])];
  put(a, b);
  const USD = { ...CAD, currency: 'USD' };
  round(() => pick({ asks: USD, tier: 'none' }));
  const r = J('ask', 'approval', '--key', a.key).json;
  assert.match(JSON.stringify(r), /asks for pay in USD and you gave yours in CAD/);
  J('answer', 'add', '--key', a.key, '--label', 'pay', '--value', '120000 USD');
  assert.equal(paid(a), '120000 USD');
  assert.equal(paid(b), undefined, 'the other form still waits');
  // an edit of the note does not touch it, and it can go out
  J('prefs', 'set', '--wants', 'same', '--file', save('note.txt', `${NOTE} No crypto companies.`));
  J('ask', 'approval', '--key', a.key);
  assert.equal(J('approve', a.key).code, 0);
  store.updateState((s) => { handOut(s, a.key); });
  J('batch', 'open');
  const sent = lastCheck(home, a.key, jobNow(a).sheet.hash);
  assert.equal(sent.code, 0, sent.stdout);
  J('batch', 'close');
  assert.equal(J('answer', 'add', '--label', FIELD.label, '--value', '120000 USD').code, 2, 'no pay is saved for every form');
  assert.equal(J('fact', 'set', 'salary_expectation', '120000 USD').code, 2);
  // current or past pay is the person's to say, for one job
  const past = jobAt(3, [], { questions: [{ id: 'pay', label: 'Current base salary', required: true, type: 'input_text' }], fieldMap: { pay: { source: 'other_pay' } }, mappedAt: 'x' });
  const sheet = sheets.buildSheet({ job: past, questions: past.questions, profile: {}, answers: [] });
  assert.deepEqual([sheet.fields, sheet.unanswered.map((u) => u.ask)], [[], [true]]);
});
