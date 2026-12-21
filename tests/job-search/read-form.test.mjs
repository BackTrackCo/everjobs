// Runs references/read-form.js, the same text the browser helper reads and runs, on made pages in a headless Chrome with an empty profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { mkJob, runJobs, SKILL, tmpHome } from './helpers/env.mjs';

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

test('a long label from the script matches the saved field map, so the writer gets the question', { skip }, async () => {
  const home = tmpHome();
  const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
  const { sourceOf } = await import('../../skills/everjobs-start/scripts/lib/sheet.mjs');
  const fields = read(`<form><label for="a">${LONG} *</label><textarea id="a"></textarea></form>`).result;
  const job = mkJob({ key: 'https://jobs.ashbyhq.com/acme/1', ats: 'ashby', status: 'prepared', fieldMap: { [store.normLabel(LONG)]: { source: 'none' } } });
  assert.deepEqual(sourceOf(job, fields[0]), { source: 'none' });
  assert.equal(sourceOf(job, { label: `${LONG.slice(0, 100)}...` }), null, 'a label cut the way read_page cuts it is not found');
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
