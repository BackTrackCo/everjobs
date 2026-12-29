// Runs references/read-form.js, the same text the browser helper reads and runs, on made pages in a headless Chrome with an empty profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { mkJob, partId, runJobs, SKILL, tmpHome } from './helpers/env.mjs';

const chrome = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));
const skip = chrome ? false : 'no Chrome on this machine';
const SCRIPT = fs.readFileSync(path.join(SKILL, 'references', 'read-form.js'), 'utf8');

// The script's answer for one page, and everything the page saw it do.
function read(html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'read-form-'));
  const page = path.join(dir, 'form.html');
  fs.writeFileSync(page, `<!doctype html><meta charset="utf-8">${html}<pre id="out"></pre><script>
    const did = [];
    const spy = (o, k) => { const f = o[k]; o[k] = function (...a) { did.push(k); return f.apply(this, a); }; };
    spy(window, 'fetch'); spy(XMLHttpRequest.prototype, 'open'); spy(navigator, 'sendBeacon'); spy(HTMLElement.prototype, 'click');
    spy(HTMLElement.prototype, 'focus'); spy(EventTarget.prototype, 'dispatchEvent'); spy(Storage.prototype, 'getItem'); spy(Storage.prototype, 'setItem');
    Object.defineProperty(document, 'cookie', { get: () => { did.push('cookie'); return ''; }, set: () => did.push('cookie') });
    const seen = new MutationObserver(() => {});
    seen.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    const result = eval(${JSON.stringify(SCRIPT)});
    did.push(...seen.takeRecords().map((r) => 'changed ' + r.type));
    seen.disconnect();
    document.getElementById('out').textContent = encodeURIComponent(JSON.stringify({ result, did }));
  </script>`);
  try {
    const r = spawnSync(chrome, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--no-default-browser-check', '--disable-sync', `--user-data-dir=${path.join(dir, 'profile')}`, '--no-first-run', ...(process.env.CI ? ['--no-sandbox'] : []), '--dump-dom', pathToFileURL(page).href], { encoding: 'utf8', timeout: 240000, env: { ...process.env, HOME: dir } });
    const out = /<pre id="out">([^<]+)<\/pre>/.exec(r.stdout || '');
    assert.ok(out, `the script did not run: ${r.error || r.stderr}`);
    return JSON.parse(decodeURIComponent(out[1]));
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
const readFields = (html) => read(html).result.fields;
const byLabel = (fields) => Object.fromEntries(fields.map((f) => [f.label, f]));
const marks = (fields) => fields.map((f) => [f.label, f.required]);

test('a star drawn by styling, a star in the words or the control itself marks a field required, and nothing on the page is touched', { skip }, () => {
  const { result: { fields: result }, did } = read(`<style>.after::after{content:"*"} .child span::before{content:"✱ "}</style><form>
    <label class="after" for="a">Styled after</label><input id="a">
    <label class="child" for="b"><span>Styled child</span></label><input id="b">
    <label for="c">In the words <span>✱</span></label><input id="c" maxlength="40">
    <label for="d">Attribute</label><input id="d" required>
    <label for="e">Aria</label><textarea id="e" aria-required="true"></textarea>
    <label for="f">Optional</label><input id="f" type="email"></form>`);
  assert.deepEqual(marks(result), [['Styled after', true], ['Styled child', true], ['In the words', true], ['Attribute', true], ['Aria', true], ['Optional', false]]);
  assert.equal(byLabel(result)['In the words'].maxLength, 40);
  assert.equal(byLabel(result).Aria.type, 'textarea');
  assert.deepEqual(did, []);
});

test('a group of choices is one field with its own mark, and no option becomes a field', { skip }, () => {
  const { result: { fields: result } } = read(`<style>.after::after{content:"*"} .yn input{display:none}</style><form>
    <fieldset><label class="after">Level?</label><div><input type="radio" name="l" id="l1"><label for="l1">Junior</label></div><div><input type="radio" name="l" id="l2"><label for="l2">Senior</label></div></fieldset>
    <div><div>Languages<span>✱</span></div><ul><li><label><input type="checkbox" name="g"><span>German</span></label></li><li><label><input type="checkbox" name="g"><span>French</span></label></li></ul></div>
    <label><div>Which teams?</div><div><ul><li><label><input type="checkbox" name="t"><span>Web</span></label></li><li><label><input type="checkbox" name="t"><span>Data</span></label></li></ul></div></label>
    <div><label class="after">Need a visa?</label><div role="group" class="yn"><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button><input type="checkbox" tabindex="-1" name="v"></div></div>
    <label><input type="checkbox"> I agree to the terms</label></form>`);
  assert.deepEqual(result.map((f) => [f.label, f.type, f.required, f.options]), [
    ['Level?', 'multi_value_single_select', true, ['Junior', 'Senior']],
    ['Languages', 'multi_value_multi_select', true, ['German', 'French']],
    ['Which teams?', 'multi_value_multi_select', false, ['Web', 'Data']],
    ['Need a visa?', 'multi_value_single_select', true, ['Yes', 'No']],
    ['I agree to the terms', 'checkbox', false, undefined],
  ]);
});

test('a form where nothing comes out required states no mark at all, so every field is asked', { skip }, () => {
  const { result: { fields: result } } = read('<form><label for="a">Name</label><input id="a"><label for="b">Email</label><input id="b"></form>');
  assert.equal(result.length, 2);
  assert.ok(result.every((f) => !('required' in f)));
});

const FORM = `<form>
  <label for="name">Name *</label><input id="name">
  <label for="why">Why us? *</label><textarea id="why"></textarea>
  <label for="where">Office *</label><select id="where"><option value="">Choose</option><option value="1">Toronto</option><option value="2">London</option></select>
  <fieldset><legend>Sponsorship? *</legend><label><input type="radio" name="visa" value="y">Yes</label><label><input type="radio" name="visa" value="n">No</label></fieldset>
  <fieldset><legend>Days</legend><label><input type="checkbox" name="days" id="mon">Monday</label><label><input type="checkbox" name="days" id="tue">Tuesday</label></fieldset>
  <div role="group" aria-label="Relocate? *"><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button></div>
  <label><input type="checkbox" id="news">Send me news</label>
  <label for="cv">Resume *</label><input type="file" id="cv">
  <label for="pw">Password</label><input type="password" id="pw">
  <label for="note">Note</label><div id="note" role="textbox" contenteditable="true"></div>
</form>`;
const fill = (why) => `<script>
  const $ = (q) => document.querySelector(q);
  $('#name').value = 'Ada'; $('#why').value = ${JSON.stringify(why)}; $('#where').value = '2'; $('[value=n]').checked = true; $('#tue').checked = true;
  $('button:nth-of-type(1)').setAttribute('aria-pressed', 'true'); $('#pw').value = 'hunter2'; $('#note').textContent = 'hello';
  const files = new DataTransfer(); files.items.add(new File(['secret text'], 'cv.pdf')); $('#cv').files = files.files;
</script>`;
const values = (fields) => fields.map((f) => [f.id, f.value]);

test('every field comes with its id and what the form holds: an empty one reads as empty, a password and file content are never read', { skip }, () => {
  const empty = readFields(FORM);
  assert.deepEqual(values(empty), [['name', ''], ['why', ''], ['where', ''], ['visa', []], ['days', []], [undefined, []], ['news', false], ['cv', undefined], ['pw', undefined], ['note', '']]);
  assert.ok(!('value' in empty.find((f) => f.id === 'cv')) && !('value' in empty.find((f) => f.id === 'pw')));
  const long = 'word '.repeat(500);
  const { result: { fields: result }, did } = read(FORM + fill(long));
  assert.deepEqual(did, []);
  const got = Object.fromEntries(result.map((f) => [f.label, f.value]));
  assert.equal(got['Why us?'].length, 3);
  assert.equal(got['Why us?'].join(''), long);
  assert.deepEqual([got.Name, got.Office, got['Sponsorship?'], got.Days, got['Relocate?'], got['Send me news'], got.Resume, got.Password, got.Note], ['Ada', 'London', ['No'], ['Tuesday'], ['Yes'], false, ['cv.pdf'], undefined, 'hello']);
  assert.ok(!JSON.stringify(result).match(/hunter2|secret text/));
  assert.deepEqual(result.map(({ value, ...f }) => f), empty.map(({ value, ...f }) => f));
});

test('a value from the page is never taken in as an answer, and the last check reads the script\'s own answer as it is', { skip }, async () => {
  const home = tmpHome();
  const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const job = mkJob({ key: 'https://jobs.ashbyhq.com/acme/3', ats: 'ashby', status: 'prepared' });
  store.updateState((s) => { s.jobs[job.key] = job; });
  const J = (...a) => runJobs(home, a);
  const file = (v) => { const f = path.join(home, `${Math.random().toString(36).slice(2)}.json`); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  const form = FORM.replace(/<label for="(cv|pw)">[^<]*<\/label><input[^>]*>/g, '');
  const why = 'Because. '.repeat(200).trim(); // over 1,000 characters: the script gives it in pieces
  const filled = () => read(form + fill(why).replace(/\$\('#pw'\).*\n.*DataTransfer.*\n/, '')).result; // the whole answer, {fields, frames}, as a helper may hand it in
  J('sheet', 'build', job.key, '--questions', file(filled()));
  assert.ok(!store.loadState().jobs[job.key].questions.some((q) => 'value' in q));
  assert.equal(store.loadState().jobs[job.key].sheet.fields.length, 0);
  for (const [label, value] of [['Name', 'Ada'], ['Why us?', why], ['Office', 'London'], ['Relocate?', 'Yes']]) assert.equal(J('answer', 'add', '--key', job.key, '--label', label, '--value', value).code, 0);
  J('sheet', 'build', job.key, '--questions', file(read(form).result));
  assert.ok(!store.loadState().jobs[job.key].questions.some((q) => 'n' in q || 'shows' in q));
  assert.deepEqual(J('fact', 'set', 'work_status', 'No sponsorship needed.').json.readAgain, [job.key]); // the writer answers this one from what they said
  assert.equal(J('write-result', '--round', '--result', file({ forms: { [job.key]: { visa: { is: 'work', from: 'said', answer: 'No' } } } }), ...partId(home, { prompt: true })).code, 0);
  assert.equal(store.loadState().jobs[job.key].sheet.fields.length, 5);
  const live = J('sheet', 'check', job.key, '--live', file(filled())).json;
  assert.ok(live.ok, JSON.stringify(live));
  const back = filled().fields.filter((f) => !['Days', 'Note'].includes(f.label));
  const { readBack } = await import('../../skills/everjobs-start/scripts/lib/sends.mjs');
  const blank = (rows) => readBack(store.loadState().jobs[job.key].sheet, rows).blank.map((f) => f.label);
  assert.deepEqual(blank(back), []);
  assert.deepEqual(blank(back.map((f) => (f.label === 'Sponsorship?' ? { ...f, value: [] } : f))), ['Sponsorship?']);
});

const fixture = (name) => readFields(`<form>${fs.readFileSync(new URL(`./fixtures/forms/${name}.html`, import.meta.url), 'utf8')}</form>`);

test('no starred question in any fixture comes out as optional', { skip }, () => {
  // The questions each fixture draws with no star. A new fixture names its own.
  const unstarred = { 'made-choices-some-marked': ['What is your current age?', 'Text messages (Optional)'] };
  const dir = new URL('./fixtures/forms/', import.meta.url);
  for (const file of fs.readdirSync(dir)) {
    const name = file.replace(/\.html$/, '');
    for (const f of fixture(name)) if (!(unstarred[name] || []).includes(f.label)) assert.notEqual(f.required, false, `${name}: ${f.label}`);
  }
});

test('of the frames only those on show are named: a check that a site loads hidden is none', { skip }, () => {
  const frame = (title, w, h, style = '', up = '') => `<div style="${up}"><iframe title="${title}" style="border:0;width:${w}px;height:${h}px;${style}"></iframe></div>`;
  const hidden = [frame('reCAPTCHA', 256, 60, '', 'visibility:hidden'), frame('Widget containing checkbox for hCaptcha security challenge', 1200, 646, 'display:none'), frame('', 0, 0), frame('one pixel', 1, 1),
    frame('far off', 300, 300, 'position:absolute;top:-9999px'), frame('see-through', 300, 300, '', 'opacity:0')].join('');
  const form = '<form><label for="a">Name *</label><input id="a"></form>';
  assert.deepEqual(read(form + hidden).result.frames, []);
  assert.deepEqual(read(form + hidden + frame('recaptcha challenge', 400, 580)).result.frames, [{ title: 'recaptcha challenge', size: '400x580' }]);
});

test('a list of thousands leaves room for the fields after it, and a short list keeps its options', { skip }, () => {
  const list = (id, label, names) => `<label for="${id}">${label}</label><select id="${id}"><option value="">Select...</option>${names.map((x) => `<option>${x}</option>`).join('')}</select>`;
  const result = read(`<form><label for="name">Name *</label><input id="name">${list('uni', 'University *', Array.from({ length: 3302 }, (_, i) => `University of Example ${i}`))}${list('years', 'Years *', ['0 to 2', '3 or more'])}<label for="why">Why us? *</label><input id="why"></form>`).result;
  assert.ok(JSON.stringify(result).length < 50000, `${JSON.stringify(result).length} characters`);
  assert.deepEqual(result.fields.map((f) => [f.n, f.id, f.options?.length, f.many, f.value]), [['1/4', 'name', undefined, undefined, ''], ['2/4', 'uni', undefined, 3302, ''], ['3/4', 'years', 2, undefined, ''], ['4/4', 'why', undefined, undefined, '']]); // an unpicked long list reads as blank, so the last check holds it
});

test('a list that the page draws itself is named as one, and what stands in it is never given as its value', { skip }, () => {
  // The input holds only typed words, the choice or the prompt stands beside it.
  const drawn = (id, label, beside, typed = '') => `<div><label for="${id}">${label}</label><div><span aria-live="polite">option focused</span><div><div><div>${beside}</div><div><input id="${id}" type="text" role="combobox" value="${typed}"></div></div><div><button type="button"><svg></svg></button></div></div></div></div>`;
  const fields = readFields(`<form>${drawn('country', 'Country *', 'United States of America')}${drawn('degree', 'Degree *', 'Select...')}${drawn('veteran', 'Veteran status', 'Select...', 'I do not')}<label for="city">City *</label><input id="city" role="combobox" value="Toronto, Canada"></form>`);
  assert.deepEqual(fields.map((f) => [f.id, f.type, f.drawn, f.shows, 'value' in f]), [
    ['country', 'multi_value_single_select', true, 'United States of America', false],
    ['degree', 'multi_value_single_select', true, 'Select...', false],
    ['veteran', 'multi_value_single_select', true, 'I do not Select...', false],
    ['city', 'multi_value_single_select', true, 'Toronto, Canada', false],
  ]);
});

test('words typed in a list that still stands open are no pick, and every other filled field reads as before', { skip }, () => {
  // As react-select draws it: typed words take the place of the prompt, and a picked value stands beside the empty input.
  const drawn = (id, label, held, typed = '', open = false) => `<div><label for="${id}">${label}</label><div><div>${held}<div><input id="${id}" role="combobox" aria-expanded="${open}" value="${typed}"></div></div><div><button type="button"><svg></svg></button></div></div></div>`;
  const chip = '<div>German</div>';
  const fields = byLabel(readFields(`<form>${drawn('school', 'School *', '', 'Maple Code Bootcamp', true)}${drawn('degree', 'Degree *', '<div>Bachelor</div>')}${drawn('lang', 'Languages *', chip, 'Fre', true)}
    <label for="city">City *</label><input id="city" role="combobox" aria-expanded="false" value="Toronto, Canada">
    <label for="where">Office *</label><select id="where"><option value="">Choose</option><option value="1" selected>London</option></select>
    <label for="uni">University *</label><select id="uni">${Array.from({ length: 3302 }, (_, i) => `<option value="${i}" ${i === 7 ? 'selected' : ''}>University of Example ${i}</option>`).join('')}</select>
    <label for="cv">Resume *</label><input type="file" id="cv"><label for="why">Why us? *</label><textarea id="why">Because.</textarea></form>
    <script>const files = new DataTransfer(); files.items.add(new File(['x'], 'cv.pdf')); document.querySelector('#cv').files = files.files;</script>`));
  const got = Object.values(fields).map((f) => [f.id, f.shows, f.value]);
  assert.deepEqual(got, [
    ['school', '', ''], ['degree', 'Bachelor', undefined], ['lang', 'German', undefined], ['city', 'Toronto, Canada', undefined],
    ['where', undefined, 'London'], ['uni', undefined, 'University of Example 7'], ['cv', undefined, ['cv.pdf']], ['why', undefined, 'Because.'],
  ]);
  assert.equal(fields.University.many, 3302);
});

test('a long form with a long school list is read whole, with the questions after the list', { skip }, () => {
  // The size of a long public form on which the school list cut the result: 30 fields, 3,302 schools, a few short lists, long questions after them.
  const long = (i) => `Question ${i}: describe your work on the thing this team builds, in your own words, with one example ${'and its result '.repeat(8)}`;
  const select = (id, label, names) => `<label for="${id}">${label}</label><select id="${id}" required><option value="">Select...</option>${names.map((x) => `<option>${x}</option>`).join('')}</select>`;
  const many = (n, word) => Array.from({ length: n }, (_, i) => `${word} ${i}`);
  const rows = [...many(12, 'Name').map((x, i) => `<label for="t${i}">${x}</label><input id="t${i}" required>`),
    select('school', 'Your school', many(3302, 'University of Example')), select('heard', 'How did you hear?', many(20, 'A source with a longer name')), select('where', 'Country', many(197, 'Country')),
    ...many(15, 'q').map((x, i) => `<label for="q${i}">${long(i)}</label><textarea id="q${i}" required></textarea>`)];
  const { fields } = read(`<form>${rows.join('')}</form>`).result;
  assert.deepEqual(fields.map((f) => f.n), Array.from({ length: 30 }, (_, i) => `${i + 1}/30`));
  assert.deepEqual([fields[12].many, fields[13].options.length, fields[14].options.flat().length], [3302, 20, 197]); // a list over 100 comes in groups
  // The browser tool prints the result indented and passes on 50 KB.
  const printed = JSON.stringify({ fields, frames: [] }, null, 2).length;
  assert.ok(printed < 50000, `${printed} characters`);
});
