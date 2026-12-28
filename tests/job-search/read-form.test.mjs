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
const byLabel = (fields) => Object.fromEntries(fields.map((f) => [f.label, f]));
const marks = (fields) => fields.map((f) => [f.label, f.required]);

test('a star drawn by styling, a star in the words or the control itself marks a field required, and nothing on the page is touched', { skip }, () => {
  const { result, did } = read(`<style>.after::after{content:"*"} .child span::before{content:"✱ "}</style><form>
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
  const { result } = read(`<style>.after::after{content:"*"} .yn input{display:none}</style><form>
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

test('a field with no label element is kept, a repeated label appears twice, and a hidden field is no question', { skip }, () => {
  const { result } = read(`<form>
    <span id="q">By id *</span><input aria-labelledby="q">
    <input aria-label="By aria label" required>
    <div><div>Text before the field *</div><div><input name="x"></div></div>
    <label>Name<input></label><label>Name<input></label>
    <div style="display:none"><label for="h">Hidden</label><input id="h" required></div>
    <input type="hidden" name="token"><input aria-hidden="true" tabindex="-1" required>
    <div contenteditable="false" role="textbox">Some styled text</div>
    <div role="group" aria-labelledby="up" aria-required="true"><div id="up">Resume *</div><label for="cv" style="display:none">Attach</label><input id="cv" type="file" style="display:none"></div>
    <label for="s">Country</label><select id="s"><option value="">Select ...</option><option value="ca">Canada</option></select></form>`);
  assert.deepEqual(marks(result), [['By id', true], ['By aria label', true], ['Text before the field', true], ['Name', false], ['Name', false], ['Resume', true], ['Country', false]]);
  assert.equal(byLabel(result).Resume.type, 'input_file');
  assert.deepEqual(byLabel(result).Country.options, ['Canada']);
});

const LONG = 'Describe a system or product you owned end to end. What problem did it solve, who used it, and what tradeoffs did you make?';

test('long labels and options come whole, in pieces the browser tool does not cut', { skip }, () => {
  const huge = 'word '.repeat(450).trim();
  const option = 'I identify as one or more of the classifications of protected veteran that are listed in the section above this question';
  const { result } = read(`<form><label for="a">${LONG} *</label><textarea id="a"></textarea>
    <label for="b">${huge}</label><textarea id="b"></textarea>
    <label for="c">Status</label><select id="c"><option>${option}</option></select>
    <label for="d">Many</label><select id="d">${Array.from({ length: 150 }, (_, i) => `<option>Choice ${i}</option>`).join('')}</select></form>`);
  const [a, b, c, d] = result;
  assert.equal(a.label, LONG);
  assert.ok(Array.isArray(b.label) && b.label.every((p) => p.length <= 1000));
  assert.equal(b.label.join(''), huge);
  assert.deepEqual(c.options, [option]);
  assert.deepEqual(d.options.map((x) => x.length), [100, 50]);
});

test('a form where nothing comes out required states no mark at all, so every field is asked', { skip }, () => {
  const { result } = read('<form><label for="a">Name</label><input id="a"><label for="b">Email</label><input id="b"></form>');
  assert.equal(result.length, 2);
  assert.ok(result.every((f) => !('required' in f)));
});

test('a field from the script is found in the saved field map by its id, however long its label is', { skip }, async () => {
  const home = tmpHome();
  const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const { sourceOf } = await import('../../skills/everjobs-start/scripts/lib/sheet.mjs');
  const fields = read(`<form><label for="a">${LONG} *</label><textarea id="a"></textarea></form>`).result;
  const job = mkJob({ key: 'https://jobs.ashbyhq.com/acme/1', ats: 'ashby', status: 'prepared', fieldMap: { a: { source: 'none' } } });
  assert.deepEqual(sourceOf(job, fields[0]), { source: 'none' });
  const file = path.join(home, 'q.json');
  fs.writeFileSync(file, JSON.stringify(fields));
  store.updateState((s) => { s.jobs[job.key] = job; });
  const built = runJobs(home, ['sheet', 'build', job.key, '--questions', file]);
  assert.equal(built.code, 0, built.stdout);
  assert.deepEqual(built.json.unmapped, []);
});

test('the script\'s own answer, saved as it is, gives the sheet its fields', { skip }, async () => {
  const home = tmpHome();
  const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const { result } = read('<form><label for="a">Why us? *</label><textarea id="a"></textarea></form>');
  const job = mkJob({ key: 'https://jobs.ashbyhq.com/acme/2', ats: 'ashby', status: 'prepared' });
  store.updateState((s) => { s.jobs[job.key] = job; });
  const file = path.join(home, 'raw.json');
  fs.writeFileSync(file, JSON.stringify(result));
  runJobs(home, ['sheet', 'build', job.key, '--questions', file]);
  assert.deepEqual(store.loadState().jobs[job.key].questions.map((q) => q.label), ['Why us?']);
});

test('a mark beside a label, not inside it, is not read as optional: no mark is stated', { skip }, () => {
  const { result } = read(`<form><div><label for="v">Do you need a visa?</label><span>*</span><input id="v"></div>
    <div><label for="n">Name *</label><input id="n"></div><div><label for="o">Website</label><input id="o"></div>
    <label for="f">Flat one</label><input id="f"><span>*</span></form>`);
  const by = byLabel(result);
  assert.ok(!('required' in by['Do you need a visa?']));
  assert.ok(!('required' in by['Flat one']));
  assert.equal(by.Name.required, true);
  assert.equal(by.Website.required, false);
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
  const empty = read(FORM).result;
  assert.deepEqual(values(empty), [['name', ''], ['why', ''], ['where', ''], ['visa', []], ['days', []], [undefined, []], ['news', false], ['cv', undefined], ['pw', undefined], ['note', '']]);
  assert.ok(!('value' in empty.find((f) => f.id === 'cv')) && !('value' in empty.find((f) => f.id === 'pw')));
  const long = 'word '.repeat(500);
  const { result, did } = read(FORM + fill(long));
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
  const filled = () => read(form + fill(why).replace(/\$\('#pw'\).*\n.*DataTransfer.*\n/, '')).result;
  J('sheet', 'build', job.key, '--questions', file(filled()));
  assert.ok(!store.loadState().jobs[job.key].questions.some((q) => 'value' in q));
  assert.equal(store.loadState().jobs[job.key].sheet.fields.length, 0);
  for (const [label, value] of [['Name', 'Ada'], ['Why us?', why], ['Office', 'London'], ['Relocate?', 'Yes']]) assert.equal(J('answer', 'add', '--key', job.key, '--label', label, '--value', value).code, 0);
  J('sheet', 'build', job.key, '--questions', file(read(form).result));
  assert.deepEqual(J('fact', 'set', 'work_status', 'No sponsorship needed.').json.readAgain, [job.key]); // the writer answers this one from what they said
  assert.equal(J('write-result', '--round', '--result', file({ map: { [job.key]: { visa: 'work' } }, answers: { [job.key]: { visa: 'No' } } }), ...partId(home, { prompt: true })).code, 0);
  assert.equal(store.loadState().jobs[job.key].sheet.fields.length, 5);
  const back = filled().filter((f) => !['Days', 'Note'].includes(f.label));
  const { readBack } = await import('../../skills/everjobs-start/scripts/lib/sends.mjs');
  const blank = (rows) => readBack(store.loadState().jobs[job.key].sheet, rows).blank.map((f) => f.label);
  assert.deepEqual(blank(back), []);
  assert.deepEqual(blank(back.map((f) => (f.label === 'Sponsorship?' ? { ...f, value: [] } : f))), ['Sponsorship?']);
});

// Hand-written markup: a question whose only choice is one tick box, as a Greenhouse question with a single option is read.
test('one tick box under a fieldset legend is named by the question, and its choice is its option', { skip }, () => {
  const page = (checked) => `<form>
    <fieldset id="question_1[]"><legend>Before submitting your application please review the points below: *</legend>
      <input type="checkbox" id="question_1[]_7" name="question_1[]" ${checked}><label for="question_1[]_7">I acknowledge the privacy notice</label></fieldset>
    <fieldset><label><input type="checkbox" id="news">Send me news</label></fieldset>
    <label for="n">Name *</label><input id="n"></form>`;
  const [box, news] = read(page('')).result;
  assert.deepEqual([box.id, box.label, box.required, box.type, box.options, box.value], ['question_1[]', 'Before submitting your application please review the points below:', true, 'multi_value_multi_select', ['I acknowledge the privacy notice'], []]);
  assert.deepEqual([news.id, news.label, news.type, news.options, news.value], ['news', 'Send me news', 'checkbox', undefined, false]);
  assert.deepEqual(read(page('checked')).result[0].value, ['I acknowledge the privacy notice']);
});

const fixture = (name) => read(`<form>${fs.readFileSync(new URL(`./fixtures/forms/${name}.html`, import.meta.url), 'utf8')}</form>`).result;
const shape = (f) => [f.label, f.required, f.type, f.options];
const EMAIL_BOX = 'I understand that next steps will be sent via email and I have marked the sender addresses above as safe.';

test('a box with no words under its question is named by the question', { skip }, () => {
  const [f, ...rest] = fixture('ashby-question-over-empty-box');
  assert.equal(rest.length, 0);
  assert.match(f.label, /^Trust is one of Acme’s values\. I confirm .* learns otherwise\.$/);
  assert.deepEqual([f.required, f.type], [true, 'checkbox']);
});

test('a box with words under its question is one choice of that question', { skip }, () => {
  const [a, b] = fixture('ashby-question-over-worded-box');
  assert.deepEqual([a.label, a.required, a.type], ['Applicant Arbitration Agreement Acknowledgement', true, 'multi_value_multi_select']);
  assert.match(a.options[0], /^I acknowledge that I have opened/);
  assert.match(b.label, /^I hereby certify .* discharge\.$/);
  assert.deepEqual([b.required, b.options], [true, ['I confirm I have read the above.']]);
});

test('a list of one box is named by the text before it', { skip }, () => {
  const [f] = fixture('lever-question-over-box-list');
  assert.match(f.label, /^Stay Connected \| .* regularly\.$/);
  assert.deepEqual(shape(f).slice(1), [true, 'multi_value_multi_select', [EMAIL_BOX]]);
});

// Hand-written markup from here on.
test('a section title does not stand in for the questions under it', { skip }, () => {
  const pair = (name, q) => `<p>${q} *</p><label><input type="radio" name="${name}">Yes</label><label><input type="radio" name="${name}">No</label>`;
  const two = read(`<form><fieldset><legend>Work eligibility</legend>${pair('a', 'Do you need a visa?')}${pair('b', 'May you work here now?')}</fieldset></form>`).result;
  assert.deepEqual(two.map(shape), [['Do you need a visa?', true, 'multi_value_single_select', ['Yes', 'No']], ['May you work here now?', true, 'multi_value_single_select', ['Yes', 'No']]]);
  const boxes = read(`<form><fieldset><legend>Consent</legend><label for="n">Name *</label><input id="n">
    <label><input type="checkbox">I accept the privacy notice *</label><label><input type="checkbox">Send me marketing</label></fieldset></form>`).result;
  assert.deepEqual(boxes.map((f) => f.label), ['Name', 'I accept the privacy notice', 'Send me marketing']);
});

test('a star on a lone box\'s own label counts when a legend names it', { skip }, () => {
  const [f] = read('<form><fieldset><legend>Consent</legend><label><input type="checkbox">I accept the privacy notice *</label></fieldset></form>').result;
  assert.deepEqual([f.label, f.required, f.options], ['Consent', true, ['I accept the privacy notice *']]);
});

test('a group of choices with no mark of its own is not read as optional', { skip }, () => {
  const [name, group] = read(`<form><label for="n">Name *</label><input id="n">
    <fieldset><legend>Days</legend><label><input type="checkbox" name="d">Monday</label><label><input type="checkbox" name="d">Tuesday</label></fieldset></form>`).result;
  assert.equal(name.required, true);
  assert.ok(!('required' in group));
});

test('once a choice question shows its mark, one with no mark is optional and may stay blank', { skip }, async () => {
  const result = fixture('made-choices-some-marked');
  assert.deepEqual(marks(result), [['Name', true], ['May you work here?', true], ['What is your current age?', false], ['Text messages (Optional)', false]]);
  const home = tmpHome();
  const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const job = mkJob({ key: 'https://jobs.ashbyhq.com/acme/1', ats: 'ashby', status: 'prepared' });
  store.updateState((s) => { s.jobs[job.key] = job; });
  const file = path.join(home, 'form.json');
  fs.writeFileSync(file, JSON.stringify(result.slice(2)));
  const built = runJobs(home, ['sheet', 'build', job.key, '--questions', file]);
  assert.equal(built.code, 0, built.stdout);
  const check = runJobs(home, ['sheet', 'check', job.key, '--live', file]);
  assert.equal(check.json.ok, true, check.stdout);
});

test('with no mark on any choice question, a choice question states no mark', { skip }, () => {
  const [name, ...groups] = read(fs.readFileSync(new URL('./fixtures/forms/made-choices-some-marked.html', import.meta.url), 'utf8').replace(' class="req"', '')).result;
  assert.equal(name.required, true);
  assert.deepEqual(groups.map((f) => 'required' in f), [false, false, false]);
});

test('a mark in a choice question\'s legend, label or the text before its list makes it required, and a mark near it is never read as optional', { skip }, () => {
  const marked = '<fieldset><legend>Level? *</legend><label><input type="radio" name="l">Junior</label><label><input type="radio" name="l">Senior</label></fieldset>';
  const { result } = read(`<form>${marked}
    <label><div>Which teams? *</div><label><input type="checkbox" name="t">Web</label><label><input type="checkbox" name="t">Data</label></label>
    <div><div class="text">Stay connected ✱</div><ul><li><label><input type="checkbox" name="c">I have read this</label></li></ul></div>
    <div><fieldset><legend>Which days?</legend><label><input type="checkbox" name="d">Monday</label><label><input type="checkbox" name="d">Friday</label></fieldset><span>*</span></div></form>`);
  assert.deepEqual(marks(result), [['Level?', true], ['Which teams?', true], ['Stay connected', true], ['Which days?', undefined]]);
});

test('no starred question in any fixture comes out as optional', { skip }, () => {
  // The questions each fixture draws with no star. A new fixture names its own.
  const unstarred = { 'made-choices-some-marked': ['What is your current age?', 'Text messages (Optional)'] };
  const dir = new URL('./fixtures/forms/', import.meta.url);
  for (const file of fs.readdirSync(dir)) {
    const name = file.replace(/\.html$/, '');
    for (const f of fixture(name)) if (!(unstarred[name] || []).includes(f.label)) assert.notEqual(f.required, false, `${name}: ${f.label}`);
  }
});
