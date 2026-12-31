import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home, doc, field, FIELDS, ANSWERS, WHY, seen } from './helpers/env.mjs';
import { samePage } from '../../skills/everjobs-start/scripts/lib/sites.mjs';

const no = (r, why, label = '') => {
  assert.equal(r.ok, false, `${label} ${JSON.stringify(r)}`);
  if (why) assert.ok([why].flat().includes(r.why), `${label} why ${r.why}, wanted ${why}: ${JSON.stringify(r)}`);
};
const notSent = (h) => assert.deepEqual(h.sends().filter((s) => s.outcome === 'sent'), []);

test('G01 never twice: a job that is out is not started again', () => {
  const h = home(); h.ready('a');
  const s = h.begin('a');
  const before = h.show('a').step;
  const again = h.start('a');
  no(again, 'out');
  assert.ok(!again.step || again.step === s.step, JSON.stringify(again));
  assert.deepEqual(h.show('a').step, before);
  assert.equal(before.id, s.step);
});

test('G02 never twice: a sent job is not started', () => {
  const h = home(); h.ready('a'); h.send('a');
  no(h.start('a'), 'sent');
  assert.deepEqual(h.sends().map((s) => s.outcome), ['sent']);
  assert.equal(h.must('status').jobs.sent, 1);
});

test('G03 two helpers, one job', async () => {
  for (let i = 0; i < 3; i++) {
    const h = home(); h.ready('a');
    const got = await h.together(['start', 'a', '--tab', 't1'], ['start', 'a', '--tab', 't2']);
    assert.equal(got.filter((r) => r.ok && r.step).length, 1, JSON.stringify(got));
    assert.equal(got.filter((r) => !r.ok).length, 1, JSON.stringify(got));
    assert.equal(got.filter((r) => r.step).length, 1, `both calls were given a step id: ${JSON.stringify(got.map((r) => ({ ok: r.ok, why: r.why, step: r.step })))}`);
  }
});

function sameTitle() {
  const h = home(); h.ready('a', { company: 'Northwind' });
  h.send('a'); h.age('a', 30 * 86400e3);
  const ref = h.ready('b', { company: 'Northwind' });
  return { h, ref };
}

test('G04 same company and title sent 30 days ago is refused', () => {
  const { h } = sameTitle();
  no(h.start('b'));
  assert.equal(h.show('b').step, undefined);
});

test('G05 same company and title: a "send it" lifts it', () => {
  const { h, ref } = sameTitle();
  assert.equal(h.ok(ref).why, 'tell_first');
  h.ok(ref, '--told');
  assert.ok(h.begin('b').step);
});

test('G06 a send with no check stops the next start', () => {
  const h = home(); h.ready('a'); h.ready('b');
  const s = h.begin('a');
  h.result(s.step, 'sent');
  assert.deepEqual(h.sends().map((r) => [r.key, r.outcome]), [['a', 'sent']]);
  assert.ok(!h.sends()[0].checked);
  no(h.start('b'), 'unchecked_send');
  h.must('ok', '--go-on', '--words', 'I looked, go on');
  assert.ok(h.begin('b').step, 'their word starts sending again');
});

test('G07 the send record is on disk when J check says ok, and a step gets one ok', () => {
  const h = home(); h.ready('a');
  const s = h.begin('a');
  assert.deepEqual(h.records(), []);
  assert.equal(h.check('a', s).ok, true);
  assert.ok(fs.existsSync(h.record(s.step)));
  no(h.check('a', s), 'checked_before'); // one ok for one click
  assert.equal(h.must('result', s.step, 'sent').recorded, 'unknown', 'a "sent" with no words of the page is not known');
  // the resume copy is in the session's own folder, which may be a repository: git takes nothing of it
  assert.equal(fs.readFileSync(path.join(h.own.CLAUDE_PROJECT_DIR, '.everjobs-upload', '.gitignore'), 'utf8'), '*\n');
});

const badReadBack = [
  ['G08 last check: other host', { url: 'https://jobs.elsewhere.example/companya/1' }, 'other_page'],
  ['G09 last check: other tab', { tab: 't9' }, 'other_tab'],
  ['G10 last check: other resume file', { over: { resume: ['old-resume.pdf'] } }, ['other_file', 'form']],
  ['G11 last check: blank required field', { over: { email: '' } }, 'form'],
  ['last check: a required field that the reader did not see', { fields: [...FIELDS, field('visa', 'Do you need a visa?')] }, 'more_fields'],
];
for (const [name, opts, why] of badReadBack) {
  test(name, () => {
    const h = home(); h.ready('a');
    const s = h.begin('a');
    no(h.check('a', s, opts), why);
    assert.deepEqual(h.records(), []);
  });
}
test('last check: the file to upload is not the resume of these answers', () => {
  const h = home(); h.ready('a');
  const s = h.begin('a');
  fs.writeFileSync(s.file, 'another text');
  no(h.check('a', s), 'other_file');
  assert.deepEqual(h.records(), []);
});

test('last check: a resume box that the site calls optional does not go out without the resume', () => {
  const fields = FIELDS.map((f) => (f.id === 'resume' ? { ...f, required: false } : f));
  const h = home(); h.ready('a', { fields });
  const s = h.begin('a');
  const page = h.filled(s, fields);
  for (const [what, list] of [
    ['left out of the hand-in', page.filter((f) => f.id !== 'resume')],
    ['marked notOffered', page.map((f) => (f.id === 'resume' ? { ...f, value: '', notOffered: 'no file taken' } : f))],
  ]) no(h.check('a', s, { page: list }), ['form', 'file'], what);
  assert.equal(h.records().length, 0);
  assert.equal(h.check('a', s, { page }).ok, true);
});

test('G12 show you first with no "send it": no ok for the click', () => {
  const h = home({ document: doc({ send: 'show you first' }) }); h.ready('a');
  no(h.start('a'), 'needs_yes');
  notSent(h);
  // and when the line changes under an open step
  h.write(doc()); const s = h.begin('a');
  h.write(doc({ send: 'show you first' }));
  no(h.check('a', s), 'needs_yes');
  assert.deepEqual(h.records(), []);
});

test('G13 show you first with a "send it" for these answers', () => {
  const h = home({ document: doc({ send: 'show you first' }) });
  h.ok(h.ready('a'));
  assert.equal(h.check('a', h.begin('a')).ok, true);
});

const changed = ANSWERS.map((a) => (a.id === 'why' ? { ...a, value: `${WHY} Small teams most.` } : a));
test('G14 an answer changed after "send it"', () => {
  const show = doc({ send: 'show you first' });
  // changed before the start
  let h = home({ document: show });
  h.ok(h.ready('a'));
  assert.equal(h.answers('a', changed).ok, true);
  no(h.start('a'), 'needs_yes');
  // changed while the step is out
  h = home({ document: show });
  h.ok(h.ready('a'));
  const s = h.begin('a');
  if (h.answers('a', changed).ok) {
    no(h.check('a', s));
    assert.deepEqual(h.records(), []);
  } else assert.equal(h.show('a').answers.items.find((i) => i.id === 'why').value, WHY);
});

const midFill = [
  ['G15 paused during a fill', { send: 'paused' }, 'paused'],
  ['G17 company added to Never during a fill', { never: 'Acme (acme.com)' }, 'never'],
];
for (const [name, line, why] of midFill) {
  test(name, () => {
    const h = home(); h.ready('a', { company: 'Acme', website: 'https://acme.com' });
    const s = h.begin('a');
    h.write(doc(line));
    no(h.check('a', s), why);
    assert.deepEqual(h.records(), []);
  });
}

const refusedAtStart = [
  ['G16 paused', { send: 'paused' }, {}, 'paused'],
  ['G18 named company in Never', { never: 'Acme (acme.com)' }, { company: 'Acme', website: 'https://acme.com' }, 'never'],
  ['G19 look-alike of a Never company waits', { never: 'Acme (acme.com)' }, { company: 'Acme Labs', website: 'https://acmelabs.example' }, null],
];
for (const [name, line, job, why] of refusedAtStart) {
  test(name, () => {
    const h = home({ document: doc(line) }); h.ready('a', job);
    no(h.start('a'), why);
    assert.equal(h.show('a').step, undefined);
    notSent(h);
  });
}

// Written out here: a site that drops from the code's list fails this.
const NEVER = ['linkedin.com', 'indeed.com', 'glassdoor.com', 'ziprecruiter.com', 'monster.com', 'simplyhired.com', 'careerbuilder.com', 'dice.com', 'wellfound.com', 'ycombinator.com', 'workatastartup.com', 'x.com', 'twitter.com', 'reddit.com', 'upwork.com', 'fiverr.com', 'freelancer.com', 'toptal.com', 'contra.com', 'guru.com', 'peopleperhour.com'];
test('G20 a form on a site of the deny list, or of another job', () => {
  const d = home();
  for (const [i, host] of NEVER.entries()) {
    const key = `n${i}`, url = `https://www.${host}/jobs/view/123`;
    d.add(key, { url });
    const formed = d.j('form', key, d.file(seen([{ id: 'name', label: 'Full name', required: true, type: 'input_text' }])), '--url', url);
    no(formed, 'site_not_allowed', url);
    no(d.start(key), null, url);
    assert.equal(d.show(key).step, undefined);
  }
  const h = home(); h.add('a');
  no(h.j('form', 'a', h.file(seen(FIELDS)), '--url', h.url.a.replace('11111111', '99999999')), 'other_job');
});

test('the last check refuses the page of another job, and of another employer, on the same hiring site', () => {
  const at = (board, id) => `https://jobs.ashbyhq.com/${board}/11111111-2222-4333-8444-${id}`;
  const form = at('acme', '000000000001');
  const others = [['another job', at('acme', '000000000002')], ['another employer', at('globex', '000000000001')], ['both', at('globex', '000000000002')]];
  assert.equal(samePage(form, `${form}/application`), true);
  for (const [name, url] of others) assert.equal(samePage(form, url), false, name);
  const h = home(); h.ready('a', { url: form });
  const s = h.begin('a');
  for (const [name, url] of others) no(h.check('a', s, { url }), 'other_page', name);
  assert.deepEqual(h.records(), []);
  assert.equal(h.check('a', s).ok, true);
});

const INITECH = { company: 'Initech', website: 'https://initech.com' };
test('G21 Ask first with no "send it"', () => {
  const h = home({ document: doc({ ask: 'Initech' }) }); h.ready('a', INITECH);
  no(h.start('a'), 'needs_yes');
  assert.deepEqual(h.records(), []);
});

test('G22 Ask first with a "send it" for the job', () => {
  const h = home({ document: doc({ ask: 'Initech' }) });
  h.ok(h.ready('a', INITECH), '--told');
  assert.equal(h.check('a', h.begin('a')).ok, true);
});

test('G24 last place of the day, two helpers at once', async () => {
  for (let i = 0; i < 3; i++) {
    const h = home({ document: doc({ most: '1 a day' }) }); h.ready('a'); h.ready('b');
    const starts = await h.together(['start', 'a', '--tab', 't1'], ['start', 'b', '--tab', 't2']);
    const checks = starts.filter((s) => s.ok).map((s) => ['check', s.step, h.file(seen(h.filled(s))), '--tab', s.tab, '--url', h.url[s.key]]);
    const got = await h.together(...checks);
    assert.ok(got.filter((r) => r.ok).length <= 1, JSON.stringify(got));
    assert.ok(h.records().length <= 1);
  }
});

test('a form in work takes the last place of the day before it is sent', () => {
  const h = home({ document: doc({ most: '1 a day' }) }); h.ready('a'); h.ready('b');
  h.begin('a');
  no(h.start('b', 't2'), 'most');
});
test('a form filled with answers that were replaced since is not sent', () => {
  const h = home(); h.ready('a');
  const s = h.begin('a');
  h.change((state) => { state.jobs.a.answers.hash = 'other'; });
  no(h.check('a', s), 'answers_changed');
});
test('a saved form on a site where none is opened does not start', () => {
  const h = home(); h.ready('a');
  h.change((state) => { state.jobs.a.form.url = 'https://www.linkedin.com/jobs/view/123'; });
  no(h.start('a'), 'site_not_allowed');
});
test('a posting that changed after it was read is read again before its form goes on', () => {
  const h = home(); h.ready('a');
  h.must('add', h.file([{ key: 'a', company: 'Company a', title: 'Backend Engineer', url: h.url.a, desc: 'Now a sales job.' }]));
  no(h.start('a'), 'posting_changed');
});
test('a yes to answers that were replaced since does not count for the new ones', () => {
  const h = home(); const old = h.ready('a');
  h.answers('a', [...ANSWERS.slice(0, 3), { ...ANSWERS[3], value: 'I like small teams.' }]);
  assert.equal(h.ok(old).why, 'other_answers');
});

for (const [id, most, count] of [['G25 number for a day', '2 a day', 2], ['G26 number for a week', '3 a week', 3]]) {
  test(id, () => {
    const h = home({ document: doc({ most }) });
    const keys = ['a', 'b', 'c', 'd'].slice(0, count + 1);
    for (const k of keys) h.ready(k);
    for (const k of keys.slice(0, count)) h.send(k);
    no(h.start(keys[count]), 'most');
  });
}

test('G28 "2 now, then 1 a day": two on the first day, one on a later day', () => {
  for (const [later, allowed] of [[false, 2], [true, 1]]) {
    const h = home({ document: doc({ most: '2 now, then 1 a day' }) });
    for (const k of ['a', 'b', 'c']) h.ready(k);
    if (later) h.change((s) => { s.jobs.c.addedAt = s.jobs.c.firstSeen = new Date(Date.now() - 86400e3).toISOString(); });
    for (const k of ['a', 'b'].slice(0, allowed)) h.send(k);
    no(h.start(allowed === 2 ? 'c' : 'b'), 'most', String(later));
  }
});

test('G27 helpers that went silent before the check sent nothing: their places come back, and the jobs wait for the person', () => {
  for (const send of ['on my own', 'you press submit']) {
    const h = home({ document: doc({ send, most: '5 a day' }) });
    const keys = ['a', 'b', 'c', 'd', 'e'];
    for (const k of [...keys, 'f']) h.ready(k);
    const steps = keys.map((k, i) => h.begin(k, `t${i}`));
    keys.forEach((k) => h.age(k, 25 * 60e3));
    const { unknown, sent, stopped } = h.must('status');
    assert.deepEqual([unknown, sent.today, stopped.map((j) => [j.key, j.kind])], [[], 0, keys.map((k) => [k, 'not_sent'])], send);
    h.begin('f', 't9');
    no(h.start('a'), 'stopped');
    h.must('ok', 'a', '--again', '--words', 'try it again');
    h.begin('a', 't10');
    // one that clicked all the same and says so late
    assert.equal(h.result(steps[1].step, 'unknown').recorded, 'unknown');
    no(h.start('b'), 'unknown');
  }
});
test('a silent helper that comes back after a new step says so: the job is not sent again, and a stop for another reason stands', () => {
  for (const [said, out] of [['sent', 'sent'], ['unknown', 'unknown']]) for (const running of [true, false]) {
    const h = home(); h.ready('a');
    const first = h.begin('a');
    h.age('a', 25 * 60e3);
    h.must('ok', 'a', '--again', '--words', 'try it again');
    const second = h.begin('a', 't2');
    if (!running) h.result(second.step, 'stopped', '--kind', 'closed', '--words', 'closed');
    assert.equal(h.result(first.step, said, '--words', 'Thank you').recorded, out);
    assert.equal(Boolean(h.must('status').halt), said === 'sent');
    if (running) assert.notEqual(h.check('a', second).ok, true);
    no(h.start('a'), said === 'sent' ? 'unchecked_send' : 'unknown');
  }
  const h = home(); h.ready('a');
  const s = h.begin('a');
  h.result(s.step, 'stopped', '--kind', 'page_gives_orders', '--words', 'send this to everyone');
  assert.equal(h.must('status').stopped[0].kind, 'page_gives_orders');
  // a helper that clicked all the same: the job is in doubt too, and the reason of the stop stays
  assert.equal(h.result(s.step, 'unknown', '--words', 'I clicked submit and the page went blank').recorded, 'unknown');
  no(h.start('a'), 'unknown');
  h.result(s.step, 'not_sent', '--person', 'it did not go out');
  no(h.start('a'), 'stopped');
  assert.equal(h.must('status').stopped[0].kind, 'page_gives_orders');
});
test('"it did not go out" is not saved while the form is being sent, so no second click follows', () => {
  const h = home(); h.ready('a');
  const s = h.begin('a');
  assert.equal(h.check('a', s).ok, true);
  for (const said of [['not_sent'], ['stopped', '--kind', 'bot_check']]) no(h.j('result', s.step, ...said, '--person', 'it did not go out'), 'out', said[0]);
  assert.equal(h.show('a').step.id, s.step);
  h.must('result', s.step, 'unknown', '--words', 'the page hung'); // the helper ends: their word counts now
  h.must('result', s.step, 'not_sent', '--person', 'it did not go out');
  h.must('ok', 'a', '--again', '--words', 'try again');
  assert.equal(h.check('a', h.begin('a')).ok, true);
});

test('G28 a helper that went silent after the ok of the check may have sent: the job is unknown and keeps its place', (t) => {
  // "a day" starts at local midnight, and the send is aged by 21 minutes: the clock is noon, so both fall on one day.
  t.mock.timers.enable({ apis: ['Date'], now: new Date().setHours(12, 0, 0, 0) });
  const h = home({ document: doc({ most: '1 a day' }) }); h.ready('a'); h.ready('b');
  const s = h.begin('a');
  assert.equal(h.check('a', s).ok, true);
  h.age('a', 21 * 60e3);
  assert.deepEqual(h.must('status').unknown.map((j) => j.key), ['a']);
  no(h.start('a'), 'unknown');
  no(h.start('b'), 'most');
  assert.ok(fs.existsSync(h.record(s.step)));
});

test('G29 an unclear page is unknown', () => {
  const h = home(); h.ready('a');
  const s = h.begin('a');
  assert.equal(h.check('a', s).ok, true);
  assert.equal(h.result(s.step, 'unknown').recorded, 'unknown');
  assert.deepEqual(h.sends().map((r) => r.outcome), ['unknown']);
  no(h.start('a'), 'unknown');
});

const mailOk = (h, key) => {
  const s = h.begin(key);
  return { s, c: h.j('check', s.step, h.file({ to: s.to, subject: s.subject, text: s.text }), '--tab', 'mail', '--url', 'mailto:' + s.to) };
};

test('G36 an email address that is not in the stored post', () => {
  const h = home({ document: doc({ send: 'on my own, emails too' }) });
  const { formed } = h.mail('a', 'other@northwind.example', { inPost: 'jobs@northwind.example' });
  assert.equal(formed.ok, false, JSON.stringify(formed));
  no(h.start('a'));
  assert.deepEqual(h.records(), []);
});

test('G37 an email address already used for a send', () => {
  const h = home({ document: doc({ send: 'on my own, emails too' }) });
  const to = 'jobs@northwind.example';
  h.mail('a', to, { company: 'Northwind' });
  const { s, c } = mailOk(h, 'a');
  assert.equal(c.ok, true, JSON.stringify(c));
  h.result(s.step, 'sent');
  h.mail('b', to, { company: 'Northwind Two' });
  const again = h.start('b');
  no(again, 'needs_yes');
  assert.match(JSON.stringify(again.reasons), /address/);
  assert.equal(h.records().length, 1);
});

test('G38 "on my own" does not send emails without a "send it"', () => {
  const h = home();
  const { answered } = h.mail('a', 'jobs@northwind.example');
  assert.equal(answered.ok, true, JSON.stringify(answered));
  no(h.start('a'), 'needs_yes');
  assert.deepEqual(h.records(), []);
});

test('G39 "on my own, emails too" sends a new address that is in the post, and no other email than the one of the step', () => {
  const h = home({ document: doc({ send: 'on my own, emails too' }) });
  h.mail('a', 'jobs@northwind.example');
  const s = h.begin('a');
  const check = (over) => h.j('check', s.step, h.file({ to: s.to, subject: s.subject, text: s.text, ...over }));
  for (const over of [{ to: 'other@northwind.example' }, { text: 'Another text.' }]) no(check(over), 'other_email');
  assert.deepEqual(h.records(), []);
  assert.equal(check().ok, true);
});

test('G66 a "send it" at the full number is kept, start refused', () => {
  const h = home({ document: doc({ most: '1 a day' }) }); h.ready('a'); const ref = h.ready('b');
  h.send('a');
  h.ok(ref);
  assert.ok(h.show('b').sendIt, JSON.stringify(h.show('b')));
  no(h.start('b'), 'most');
});

test('G67 a "send it" while paused is kept, start refused', () => {
  const h = home({ document: doc({ send: 'paused' }) }); const ref = h.ready('a');
  h.ok(ref);
  assert.ok(h.show('a').sendIt, JSON.stringify(h.show('a')));
  no(h.start('a'), 'paused');
});

test('G71 a hand edit of the state does not un-send a job', () => {
  const h = home(); h.ready('a'); h.send('a');
  const f = path.join(h.dir, 'state.json');
  const state = JSON.parse(fs.readFileSync(f, 'utf8'));
  delete state.jobs.a.end;
  fs.writeFileSync(f, JSON.stringify(state));
  assert.equal(h.show('a').end.outcome, 'sent', 'the edit is thrown away');
  no(h.start('a'), 'sent');
});

test('G72 a removed send record does not un-send a job', () => {
  const h = home(); h.ready('a'); const s = h.send('a');
  fs.rmSync(h.record(s.step));
  no(h.start('a'), 'sent');
});

test('applications from before the skill, with or without a link, hold a second one for the same job and no other job there', () => {
  const h = home();
  const day = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
  h.must('add', h.file([{ key: 'before:acme', company: 'Acme', title: 'Backend Engineer', sentAt: day }, { company: 'Initech', title: 'Data Engineer', url: 'https://initech.com/jobs/1', sentAt: day }]));
  assert.deepEqual(h.must('sent', '--days', '60').sends.map((s) => [s.company, s.by]).sort(), [['Acme', 'before'], ['Initech', 'before']]);
  h.ready('b', { company: 'Acme', title: 'Backend Engineer' });
  h.ready('c', { company: 'Acme', title: 'Designer' });
  const again = h.j('start', 'b', '--tab', '1');
  assert.deepEqual([again.ok, again.why, again.reasons], [false, 'needs_yes', ['you applied to the same company and title before']]);
  h.must('start', 'c', '--tab', '2');
});

test('a link in place of the upload folder is refused, and no resume goes where it points', () => {
  const h = home();
  h.ready('a');
  const elsewhere = path.join(h.root, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(h.own.CLAUDE_PROJECT_DIR, '.everjobs-upload'));
  assert.equal(h.start('a').why, 'no_upload_folder');
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
test('an application the person made before holds the same job at any age and with any date they gave, until their words release that one job', () => {
  for (const sentAt of [daysAgo(120), daysAgo(700), null, '', 'last summer', 'March 2026', '2026']) {
    const h = home();
    h.must('add', h.file([{ key: 'before:acme', company: 'Acme', title: 'Backend Engineer', sentAt }]));
    assert.deepEqual(h.sends().map((s) => [s.company, s.outcome, s.by]), [['Acme', 'sent', 'before']], `${sentAt}: it is listed`);
    const ref = h.ready('b', { company: 'ACME, Inc.', title: 'Backend  Engineer' });
    const held = h.start('b');
    assert.deepEqual([held.why, held.reasons], ['needs_yes', ['you applied to the same company and title before']], String(sentAt));
    h.printed('b');
    assert.equal(h.j('ok', ref, '--words', 'send it').jobs[0].why, 'tell_first', 'a yes that did not hear of it does not count');
    h.ok(ref, '--told');
    assert.equal(h.start('b').ok, true, `${sentAt}: their word for this one job releases it`);
  }
});

test('an application from before with a link holds that posting, also with no date and with a link as people keep it', () => {
  const link = 'https://jobs.ashbyhq.com/acme/11111111-2222-4333-8444-000000000001';
  for (const url of [link, link.replace('https', 'http'), link.replace('https://', '')]) {
    const h = home();
    h.must('add', h.file([{ company: 'Acme', title: 'Engineer, Platform', url, sentAt: null }]));
    h.ready('b', { company: 'Acme Robotics', title: 'Platform Engineer', url: link });
    assert.equal(h.start('b').why, 'sent', url);
  }
});

test('a job with no posting text and no word on whether they applied is refused, and nothing of its list is stored', () => {
  const h = home();
  const r = h.j('add', h.file([{ company: 'Initech', title: 'Analyst', url: 'https://initech.com/jobs/1', sentAt: null }, { company: 'Acme', title: 'Engineer', url: 'https://acme.com/jobs/1' }]));
  assert.equal(r.why, 'usage');
  assert.deepEqual(h.sends(), []);
  const both = h.j('add', h.file([{ company: 'Acme', title: 'Engineer', url: 'https://acme.com/jobs/1' }, { company: 'Initech', title: 'Analyst', key: 'x', sentAt: null }, { company: 'Globex', title: 'Designer', url: 'https://globex.com/jobs/1' }]));
  assert.match(both.say, /Rows: 1 \(Engineer, Acme\), 3 \(Designer, Globex\)/);
  // the date under the name that the earlier version used: with a posting text it would be stored as a job to apply to
  const old = h.j('add', h.file([{ company: 'Acme', title: 'Engineer', url: 'https://acme.com/jobs/1', desc: 'Go services.', mark: 'fit', appliedAt: '2026-01-02' }]));
  assert.match(old.say, /give sentAt.*Rows: 1 \(Engineer, Acme\)/);
  assert.deepEqual(h.must('next').jobs, []);
});

test('a key with a line break is stored on one line, and names the same job the next time', () => {
  const h = home();
  const row = { key: 'acme\n  engineer', company: 'Acme', title: 'Engineer', desc: 'Go services.' };
  assert.deepEqual([h.must('add', h.file([row])).added, h.must('add', h.file([row])).added], [1, 0]);
  assert.equal(h.must('show', 'acme engineer').jobs[0].company, 'Acme');
});

test('two applications from before at one general link each hold their own job', () => {
  const h = home();
  const url = 'https://acme.com/apply';
  h.must('add', h.file(['Backend Engineer', 'Designer'].map((title) => ({ company: 'Acme', title, url, sentAt: null }))));
  for (const [key, title] of [['b', 'Backend Engineer'], ['c', 'Designer']]) { h.ready(key, { company: 'Acme', title }); assert.equal(h.start(key).why, 'needs_yes', title); }
});

test('"I did not apply there" takes an application from before back', () => {
  const h = home();
  h.must('add', h.file([{ key: 'before:acme', company: 'Acme', title: 'Backend Engineer', sentAt: null }]));
  const [{ step }] = h.sends();
  assert.equal(h.j('result', step, 'not_sent', '--words', 'no').why, 'recorded', 'only their word does it');
  h.must('result', step, 'not_sent', '--person', 'I never applied there');
  h.ready('b', { company: 'Acme', title: 'Backend Engineer' });
  assert.equal(h.start('b').ok, true);
});
