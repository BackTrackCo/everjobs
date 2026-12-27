import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const J = (...a) => runJobs(home, a);
const pf = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json');
const reset = (profile = {}) => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  fs.mkdirSync(path.dirname(pf()), { recursive: true });
  fs.writeFileSync(pf(), JSON.stringify({ facts: { first_name: 'Ada', email: 'ada@example.test' }, ...profile }));
};
const file = (v) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eeo-')), 'q.json'); fs.writeFileSync(f, JSON.stringify(v)); return f; };
const Q = (label, extra = {}) => ({ label, required: true, type: 'input_text', options: [], maxLength: null, ...extra });
const GENDER = Q('Gender', { type: 'multi_value_single_select', options: ['Female', 'Male', 'Decline to self-identify'] });
const VET = Q('Veteran status', { type: 'multi_value_single_select', options: ['I am a veteran', 'I am not a veteran', 'Decline to self-identify'] });
const job = (n = 1) => {
  const j = mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'prepared', company: 'Acme' });
  store.updateState((s) => { s.jobs[j.key] = j; });
  return j;
};

test('a field the saved text does not answer is never guessed: it is asked again, plainly, for only that field, and the answer joins the text', () => {
  reset({ eeoText: 'Gender: placeholder. (test text)' });
  const j = job(3);
  const qf = file([Q('First name'), GENDER, VET]);
  J('sheet', 'build', j.key, '--questions', qf);
  assert.equal(store.loadState().jobs[j.key].sheet.eeoFields.length, 2, 'nothing is matched yet: no field is filled');
  // the skill matches the saved text to the form's own options, one field it can
  assert.equal(J('eeo', 'answer', j.key, 'Gender', 'Not an option').code, 2, 'the value must be one of the form\'s options');
  assert.equal(J('eeo', 'answer', j.key, 'Gender', 'Female').code, 0);
  J('sheet', 'build', j.key, '--questions', qf);
  const sheet = store.loadState().jobs[j.key].sheet;
  assert.equal(sheet.fields.find((f) => f.label === 'Gender').value, 'Female');
  assert.equal(sheet.fields.some((f) => f.label === 'Veteran status'), false, 'the unanswered field is not guessed');
  assert.deepEqual(sheet.eeoFields.map((f) => f.label), ['Veteran status']);
  assert.equal(sheet.eeoMissing, true);
  const again = J('eeo', 'question', '--key', j.key).json;
  assert.match(again.plain, /Veteran status/);
  assert.doesNotMatch(again.plain, /Gender/, 'asked again only for the field the text does not answer');
  assert.equal(again.saved, true);
  J('eeo', 'add', 'Veteran status: placeholder.');
  assert.match(J('profile', 'get').json.eeoText, /Veteran status: placeholder\./);
  J('eeo', 'answer', j.key, 'Veteran status', 'I am not a veteran');
  J('sheet', 'build', j.key, '--questions', qf);
  assert.equal(store.loadState().jobs[j.key].sheet.eeoMissing, false);
});

const OPT = (f) => ({ ...f, required: false });

test('a skip leaves the optional field empty, is saved with the person\'s text, and a later form does not ask about it again', () => {
  reset({ eeoText: 'Veteran status: placeholder. (test text)' });
  const j = job(7);
  const qf = file([Q('First name'), OPT(GENDER), VET]);
  J('sheet', 'build', j.key, '--questions', qf);
  const sk = J('eeo', 'skip', j.key, 'Gender');
  assert.equal(sk.code, 0, sk.stdout);
  assert.deepEqual(J('profile', 'get').json.eeoSkipped, ['gender']);
  assert.equal(J('profile', 'get').json.eeoText, 'Veteran status: placeholder. (test text)', 'the text is kept as it was');
  J('eeo', 'answer', j.key, 'Veteran status', 'I am not a veteran');
  J('sheet', 'build', j.key, '--questions', qf);
  const sheet = store.loadState().jobs[j.key].sheet;
  assert.equal(sheet.fields.some((f) => f.label === 'Gender'), false, 'left empty');
  assert.equal(sheet.eeoMissing, false, 'the skipped optional field no longer holds the job');
  // a later form with the same optional field: not asked again
  const k = job(8);
  J('sheet', 'build', k.key, '--questions', qf);
  assert.deepEqual(store.loadState().jobs[k.key].sheet.eeoFields.map((f) => f.label), ['Veteran status']);
  // a skip needs no saved text at all
  reset();
  const m = job(9);
  J('sheet', 'build', m.key, '--questions', file([OPT(GENDER)]));
  assert.equal(J('eeo', 'skip', m.key, 'Gender').code, 0);
  J('sheet', 'build', m.key, '--questions', file([OPT(GENDER)]));
  assert.equal(store.loadState().jobs[m.key].sheet.eeoMissing, false);
});

test('the unattended consent needs no EEO text; a woken turn holds the first unanswered EEO form as eeo_missing with one push, and the next attended turn asks the plain question', async () => {
  const work = await import(`${S}work.mjs`);
  reset({ places: ['Berlin'], unattended: { minScore: 70 } });
  assert.equal(J('consent', 'record', 'unattended').code, 0, 'no EEO text is needed');
  const j = job(12);
  const qf = file([Q('First name'), GENDER]);
  J('sheet', 'build', j.key, '--questions', qf);
  const woken = J('sheet', 'check', j.key, '--live', qf, '--unattended');
  assert.equal(woken.code, 4);
  assert.deepEqual(store.loadState().jobs[j.key].parked.reasons, ['eeo_missing']);
  assert.equal(woken.json.ask, undefined, 'nobody is asked in a woken turn');
  const first = work.workList({ now: Date.now(), commit: true });
  assert.match(first.notify, /1 stop needs you at Acme \(a demographic question\)/, 'the usual push');
  assert.equal(work.workList({ now: Date.now(), commit: true }).notify, null, 'one push, not a second');
  // the next attended turn asks the plain question
  const q = J('eeo', 'question', '--key', j.key).json;
  assert.match(q.plain, /Gender/);
  assert.equal(q.questions, undefined);
});
