// Fresh isolated home per test, the real command as a child process, and short builders. All people and companies are invented.
import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { updateState, writeRecord } from '../../skills/everjobs-thin/scripts/lib/store.mjs';

const BUILD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const J = path.join(BUILD, 'skills/everjobs-thin/scripts/j.mjs');
// Each home is a fresh folder under the system's temp folder. All go when the test file ends, also after a failure.
const homes = [];
process.on('exit', () => homes.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

export const PERSON = { name: 'Robin Vale', email: 'robin.vale@example.org' };
export const RESUME = `${PERSON.name}\n${PERSON.email}\nBackend engineer. Built billing services in Go.\nBased in Toronto.\n`;
export const FREE = 'I like small teams. I want to work on developer tools.';
export const WHY = 'I like small teams and developer tools.';

export const doc = ({ send = 'on my own', most = 'no number', paid = 'free only', never = '', ask = '', extra = null, end = true, text = FREE } = {}) =>
  ['CHECKED BEFORE EACH SEND AND PAYMENT', `Send: ${send}`, `Most: ${most}`, `Paid: ${paid}`, `Never: ${never}`, `Ask first: ${ask}`, ...(extra ? [extra] : []), ...(end ? ['END'] : []), '', text, ''].join('\n');

export const field = (id, label, more = {}) => ({ id, label, required: true, type: 'input_text', ...(more.type === 'checkbox' || ['legal', 'attest'].includes(more.kind) ? { text: `${label}, in full.` } : {}), ...more });
export const seen = (fields, more = {}) => ({ orders: 'no', fields, ...more }); // what a reader hands in
export const words = (id, value, more = {}) => ({ id, kind: 'fact', by: 'words', value, words: value, ...more });
export const FIELDS = [field('name', 'Full name'), field('email', 'Email'), field('resume', 'Resume', { type: 'input_file' }), field('why', 'Why do you want to work here?', { type: 'textarea' })];
export const ANSWERS = [words('name', PERSON.name), words('email', PERSON.email), { id: 'resume', kind: 'file', by: 'resume' }, { id: 'why', kind: 'open', by: 'written', value: WHY, gap: '' }];

export function home({ document = doc(), resume = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'everjobs-thin-'));
  homes.push(root);
  const skills = path.join(root, 'skills'), project = path.join(root, 'project');
  for (const d of [skills, project]) fs.mkdirSync(d);
  const env = { ...process.env, TENJIN_SKILLS_DIR: skills, CLAUDE_PROJECT_DIR: project, HOME: root };
  const dir = path.join(skills, 'everjobs');
  let n = 0;
  const file = (v, ext = 'json') => { const f = path.join(root, `in-${++n}.${ext}`); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); return f; };
  const parse = (args, code, out, err) => {
    let json;
    try { json = JSON.parse(out); } catch { assert.fail(`J ${args.join(' ')} exit ${code}: ${out}${err}`); }
    return { ...json, code };
  };
  const j = (...args) => { const r = spawnSync(process.execPath, [J, ...args], { env, encoding: 'utf8' }); return parse(args, r.status, r.stdout, r.stderr); };
  const together = (...calls) => Promise.all(calls.map((args) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [J, ...args], { env });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => { try { resolve(parse(args, code, out, err)); } catch (e) { reject(e); } });
  })));
  const must = (...args) => { const r = j(...args); assert.equal(r.ok, true, `J ${args.join(' ')} => ${JSON.stringify(r)}`); return r; };

  const h = {
    root, dir, j, must, together, file,
    write(d) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'how-i-apply.md'), d); },
    removeDocument() { fs.rmSync(path.join(dir, 'how-i-apply.md')); },
    record: (step) => path.join(dir, 'sent', `${step}.json`),
    records: () => (fs.existsSync(path.join(dir, 'sent')) ? fs.readdirSync(path.join(dir, 'sent')).filter((f) => f.endsWith('.json')) : []),
    show: (key) => must('show', key).jobs[0],
    wishes: (key) => must('show', key).wishes,

    add(key, { company = `Company ${key}`, title = 'Backend Engineer', ...more } = {}) {
      const slug = company.toLowerCase().replace(/[^a-z0-9]/g, '');
      const job = { key, company, title, url: `https://jobs.ashbyhq.com/${slug}/11111111-2222-4333-8444-${String(++n).padStart(12, '0')}`, desc: `${company} hires a ${title}. Go services.`, place: 'Toronto', website: `https://${slug}.com`, fit: 8, mark: 'fit', line: 'Go services', holdWarnings: [], ...more };
      must('add', file([job]));
      h.url ??= {};
      h.url[key] = job.url;
      return job;
    },
    form: (key, fields = FIELDS) => must('form', key, file(seen(fields)), '--url', h.url[key]),
    answers: (key, answers = ANSWERS, ...flags) => j('answers', key, file(answers), '--wishes', h.wishes(key), ...flags),
    // a job with form and answers
    ready(key, { fields, answers, flags = [], ...job } = {}) {
      h.add(key, job);
      // a job to skip, only to show or with no action gets a form only when the person picks it
      if (['show', 'skip'].includes(job.action) || ('action' in job && job.action === undefined)) must('next', key);
      h.form(key, fields);
      const r = h.answers(key, answers, ...flags);
      assert.equal(r.ok, true, `answers ${key} => ${JSON.stringify(r)}`);
      return r.ref;
    },
    // an email job
    mail(key, address, { inPost = address, ...job } = {}) {
      h.add(key, { desc: `We hire. Apply by email to ${inPost}.`, ...job });
      const formed = j('form', key, '--email', address);
      if (!formed.ok) return { formed };
      const answered = h.answers(key, [{ id: 'subject', kind: 'open', by: 'written', value: 'Backend Engineer application', gap: '' }, { id: 'text', kind: 'open', by: 'written', value: WHY, gap: '' }]);
      return { formed, answered };
    },
    ok: (ref, ...flags) => must('ok', ref, '--words', 'send it', ...flags).jobs[0],
    start: (key, tab = 't1') => j('start', key, '--tab', tab),
    begin: (key, tab = 't1') => must('start', key, '--tab', tab),
    // the page after the helper filled it as `start` said; `over` changes values by field id
    filled(step, fields = FIELDS, over = {}) {
      const value = Object.fromEntries(step.fill.map((f) => [f.id, f.value]));
      return fields.map((f) => ({ ...f, value: f.id in over ? over[f.id] : f.type === 'input_file' ? (step.file ? [path.basename(step.file)] : []) : value[f.id] ?? (f.type === 'checkbox' ? false : '') }));
    },
    check(key, step, { fields, over, tab = step.tab, url = h.url[key], page, said } = {}) {
      return j('check', step.step, file(seen(page ?? h.filled(step, fields, over), said)), '--tab', tab, '--url', url);
    },
    result: (step, outcome, ...flags) => j('result', step, outcome, '--words', 'Thank you for applying.', ...flags),
    send(key, opts = {}) {
      const step = h.begin(key);
      const c = h.check(key, step, opts);
      assert.equal(c.ok, true, `check ${key} => ${JSON.stringify(c)}`);
      assert.equal(h.result(step.step, 'sent').ok, true);
      return step;
    },
    sends: () => must('sent').sends,
    // ---- moving times into the past (there is no clock option) ----
    age(key, ms) {
      process.env.TENJIN_SKILLS_DIR = skills;
      const back = (v) => (typeof v === 'number' ? v - ms : new Date(Date.parse(v) - ms).toISOString());
      let id;
      updateState((s) => {
        const job = s.jobs[key], st = job.step;
        id = st?.id ?? job.end?.step;
        if (st?.at) st.at = back(st.at);
        if (st?.checkedAt) st.checkedAt = back(st.checkedAt);
      });
      if (id && fs.existsSync(h.record(id))) {
        const body = JSON.parse(fs.readFileSync(h.record(id), 'utf8')).body;
        writeRecord({ ...body, at: back(body.at) });
      }
    },
  };
  if (resume) must('resume', file('%PDF-1.4 invented resume', 'pdf'), '--text', file(RESUME, 'txt'));
  if (document !== null) h.write(document);
  return h;
}
