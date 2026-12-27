import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
import { spawnSync } from 'node:child_process';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const rs = await import(`${S}resume.mjs`);
const router = await import(`${S}router.mjs`);
const ap = await import(`${S}apply.mjs`);
const rd = { ...(await import(`${S}reader.mjs`)) };
rd.read = (kind, result, fields = {}) => { const r = rd.readResult(kind, result, fields); if (!r.ok) throw new Error(r.reason); return r.ingest; };
const net = await import(`${S}net.mjs`);
const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');
const empty = { rules: [], lessons: [] };
const pub = async () => [{ address: '93.184.216.34', family: 4 }]; // an injected lookup: every name is public
const stateDir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const reset = (extra = {}) => {
  fs.rmSync(path.join(stateDir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(stateDir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState(), extra); });
};
const J = (...a) => runJobs(home, a);
function fake(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
  fs.writeFileSync(path.join(dir, 's.json'), JSON.stringify(script));
  const bin = path.join(dir, 'tenjin');
  fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${dir}/s.json" FAKE_LOG="${dir}/l.jsonl" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  return { bin, log: () => (fs.existsSync(`${dir}/l.jsonl`) ? fs.readFileSync(`${dir}/l.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
}
const client = (f) => new router.RouterClient({ bin: f.bin, timeouts: { ...router.TIMEOUTS, shutdown: 300 } });

// a fetch that serves a table and counts its calls
const resp = (status, { type = 'text/html', body = '', headers = {} } = {}) => ({ status, ok: status < 400, headers: { get: (k) => ({ 'content-type': type, ...headers })[k.toLowerCase()] ?? null }, text: async () => body, arrayBuffer: async () => Buffer.from(body) });
const serve = (table) => { const calls = []; const f = async (url) => { calls.push(url); const v = table[url]; return typeof v === 'function' ? v() : v || resp(404); }; f.calls = calls; return f; };

test('a file is read in place (text) or kept by path (PDF); a missing file or a placeholder reads nothing; text is saved 0600', () => {
  reset();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-'));
  fs.writeFileSync(path.join(dir, 'cv.md'), 'Pat Example, engineer');
  fs.writeFileSync(path.join(dir, 'cv.pdf'), '%PDF-1.4');
  assert.equal(J('resume', 'set', '--file', path.join(dir, 'cv.md')).json.source, 'file');
  assert.equal(J('profile', 'get').json.resumeText, 'Pat Example, engineer');
  const pdf = J('resume', 'set', '--file', path.join(dir, 'cv.pdf')).json;
  assert.equal(pdf.needsText, true);
  assert.match(pdf.next, /J resume set --text/);
  assert.equal(J('resume', 'set', '--text', 'Pat Example, engineer. Built compilers.').json.source, 'file', 'the text of a saved file keeps its source');
  assert.equal(J('profile', 'get').json.resumePath, path.join(dir, 'cv.pdf'));
  assert.equal(J('resume', 'set', '--file', '[PATH TO RESUME]').json.read, false);
  assert.equal(J('resume', 'set', '--file', path.join(dir, 'nope.pdf')).json.read, false);
  fs.writeFileSync(path.join(dir, 'cv.exe'), 'x');
  assert.match(J('resume', 'set', '--file', path.join(dir, 'cv.exe')).json.ask, /PDF, a Word file, Markdown or text/);
  const t = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'scripts', 'jobs.mjs'), 'resume', 'set', '--text'], { input: 'Typed resume text', encoding: 'utf8', env: { ...process.env, HOME: home, TENJIN_SKILLS_DIR: process.env.TENJIN_SKILLS_DIR } });
  assert.equal(JSON.parse(t.stdout).source, 'text');
  assert.equal(fs.readFileSync(path.join(stateDir(), 'resume.txt'), 'utf8'), 'Typed resume text');
  assert.equal(fs.statSync(path.join(stateDir(), 'resume.txt')).mode & 0o777, 0o600);
  assert.equal(J('profile', 'get').json.resumePath, undefined, 'a text resume has no file');
});

test('a public link is fetched once by code: a PDF becomes resume.pdf, a page resume.txt, both 0600', async () => {
  reset();
  const pdf = serve({ 'https://cv.example.test/me.pdf': resp(200, { type: 'application/pdf', body: '%PDF-1.4 data' }) });
  const a = await rs.fetchResume('https://cv.example.test/me.pdf', pdf, { lookup: pub });
  assert.deepEqual([a.source, path.basename(a.resumePath), a.needsText], ['link', 'resume.pdf', true]);
  assert.equal(fs.statSync(a.resumePath).mode & 0o777, 0o600);
  assert.equal(pdf.calls.length, 1);
  const html = serve({ 'https://cv.example.test/page': resp(200, { body: `<html><body><h1>Pat Example</h1><p>${'Engineer who builds compilers and tools. '.repeat(4)}</p><script>x()</script></body></html>` }) });
  const b = await rs.fetchResume('https://cv.example.test/page', html, { lookup: pub });
  assert.match(b.resumeText, /^Pat Example Engineer who builds/);
  assert.doesNotMatch(b.resumeText, /x\(\)/);
  assert.equal(path.basename(b.resumeTextFile), 'resume.txt');
  assert.equal(html.calls.length, 1, 'fetched once');
});

test('a link is https only, follows at most 3 redirects, and refuses local, private and never-automated hosts at each hop', async () => {
  const redir = (to) => resp(302, { headers: { location: to } });
  const ok = resp(200, { body: 'Pat Example, engineer. '.repeat(10) });
  const chain = (n) => { const t = {}; for (let i = 0; i < n; i++) t[`https://a.test/${i}`] = redir(`https://a.test/${i + 1}`); t[`https://a.test/${n}`] = ok; return t; };
  assert.equal((await rs.fetchResume('https://a.test/0', serve(chain(3)), { lookup: pub })).source, 'link', '3 redirects are allowed');
  assert.match((await rs.fetchResume('https://a.test/0', serve(chain(4)), { lookup: pub })).why, /too many redirects/);
  for (const [name, link, to] of [
    ['http', 'http://a.test/x', null],
    ['local', 'https://localhost/x', null],
    ['private', 'https://192.168.1.5/x', null],
    ['never-automated', 'https://www.indeed.com/x', null],
    ['redirect to local', 'https://a.test/r1', 'https://127.0.0.1/x'],
    ['redirect to private', 'https://a.test/r2', 'https://10.0.0.8/x'],
    ['redirect to a platform', 'https://a.test/r3', 'https://www.glassdoor.com/x'],
    ['redirect to plain http', 'https://a.test/r4', 'http://a.test/x'],
  ]) {
    const f = serve({ [link]: to ? redir(to) : ok });
    const r = await rs.fetchResume(link, f, { lookup: pub });
    assert.equal(r.ask, true, name);
    assert.ok(f.calls.length <= 1, `${name}: nothing past the bad hop is fetched`);
  }
  assert.equal((await rs.fetchResume('https://docs.example.test/x', serve({ 'https://docs.example.test/x': resp(403) }), { lookup: pub })).signIn, true, 'a sign-in answer is reported as signIn');
  await assert.rejects(net.guardedFetch('https://other.test/x', {}, async () => ({}), { allowUrl: 'https://a.test/x' }), /not the one allowed/);
});

const WS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'router', 'exa-search.json'), 'utf8'));

test('each offer id pays once: two searches fetch two specs, and a used id answering needs_input is held, never sent again', async () => {
  reset();
  const run = { ...WS.step2.envelope, result: JSON.stringify(WS.step2.envelope.result) };
  const spec2 = { ...WS.step1.json, id: '00000000-0000-4000-8000-00000000000a' };
  const used = { status: 'needs_input', reason: 'this id pays once' };
  const f = fake({ answers: [{ ...WS.step1.json, __text: WS.step1.text }, run, { ...spec2, __text: WS.step1.text }, used] });
  const need = { kind: 'web_search', tool: 'exa-search', text: null, fields: { query: 'software engineer New York', hosts: ['boards'] }, query: { role: 'software engineer', place: 'New York', remote: false, since: null } };
  const out = await router.runRound([need, need], { client: new router.RouterClient({ bin: f.bin, timeouts: { ...router.TIMEOUTS, shutdown: 300 } }) });
  assert.deepEqual(out.map((r) => r.ok), [true, false]);
  assert.equal(out[1].status, 'needs_input', 'needs_input is held without retrying');
  const calls = f.log().filter((l) => l.call).map((l) => l.call);
  assert.deepEqual(calls.map((c) => (c.tool ? 'spec' : 'run')), ['spec', 'run', 'spec', 'run'], 'a fresh spec before every search');
  assert.notEqual(calls[1].id, calls[3].id);
});

test('a form that needs a file holds the job when the resume is text only, and not when a file exists', () => {
  const j = mkJob({ status: 'apply_ready', sheet: { hash: 'h', passed: true, eeoMissing: false, fields: [{ label: 'Resume', value: '<resume>', tag: 'upload', required: true }] } });
  const call = (profile) => ap.jobFailure({ job: j, state: { approvals: { [j.key]: { sheetHash: 'h' } }, applications: [], consent: {} }, profile: { eeoText: 'Decline every voluntary demographic question (test placeholder).', ...profile }, overlay: empty, mode: 'attended', now: Date.now() });
  assert.equal(call({ resumeSource: 'text' }), 'needs_resume_file');
  assert.equal(call({ resumeSource: 'link' }), 'needs_resume_file');
  const f = path.join(os.tmpdir(), `cv-${Date.now()}.pdf`);
  fs.writeFileSync(f, 'x');
  assert.equal(call({ resumeSource: 'file', resumePath: f }), null);
});

test('the host is resolved before every hop: a name that resolves inside is refused, and so is a failed lookup', async () => {
  const at = (...addrs) => async () => addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  const ok = resp(200, { body: 'Pat Example, engineer. '.repeat(10) });
  for (const [name, addr] of [['loopback', '127.0.0.1'], ['private 10.x', '10.1.2.3'], ['private 172.16', '172.20.0.1'], ['private 192.168', '192.168.0.9'], ['link-local', '169.254.169.254'], ['unspecified', '0.0.0.0'], ['IPv6 loopback', '::1'], ['IPv6 unique-local', 'fd12:3456::1'], ['IPv6 link-local', 'fe80::1'], ['IPv6 unspecified', '::'], ['mapped loopback', '::ffff:127.0.0.1'], ['mapped private (hex)', '::ffff:0a00:0001']]) {
    const f = serve({ 'https://public-looking.test/x': ok });
    const r = await rs.fetchResume('https://public-looking.test/x', f, { lookup: at(addr) });
    assert.equal(r.ask, true, name);
    assert.equal(f.calls.length, 0, `${name}: nothing was fetched`);
  }
  // any one inside address is enough, even beside a public one
  assert.equal((await rs.fetchResume('https://mixed.test/x', serve({ 'https://mixed.test/x': ok }), { lookup: at('93.184.216.34', '10.0.0.1') })).ask, true);
  // a lookup failure refuses the hop
  const failing = serve({ 'https://gone.test/x': ok });
  const r = await rs.fetchResume('https://gone.test/x', failing, { lookup: async () => { throw new Error('ENOTFOUND'); } });
  assert.match(r.why, /did not resolve/);
  assert.equal(failing.calls.length, 0);
  // a redirect to a name that resolves inside is refused at that hop
  const lookup = async (h) => (h === 'inside.test' ? [{ address: '10.9.9.9', family: 4 }] : [{ address: '93.184.216.34', family: 4 }]);
  const f = serve({ 'https://start.test/x': resp(302, { headers: { location: 'https://inside.test/y' } }), 'https://inside.test/y': ok });
  await rs.fetchResume('https://start.test/x', f, { lookup });
  assert.deepEqual(f.calls, ['https://start.test/x'], 'the inside hop is never fetched');
  // a public address passes, IPv4 and IPv6
  assert.equal((await rs.fetchResume('https://ok.test/x', serve({ 'https://ok.test/x': ok }), { lookup: at('93.184.216.34') })).source, 'link');
  assert.equal((await rs.fetchResume('https://ok6.test/x', serve({ 'https://ok6.test/x': ok }), { lookup: at('2606:2800:220:1:248:1893:25c8:1946') })).source, 'link');
  assert.equal(net.isPrivateAddress('::ffff:8.8.8.8'), false, 'a mapped public address is public');
});
