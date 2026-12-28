import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const msg = await import('../../skills/everjobs-start/scripts/lib/message.mjs');
const profile = { facts: { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' } };
const email = (body, name = 'Ada') => `${body}\n\nBest,\n${name}`;
const check = (text, record, channel = 'email') => msg.checkMessage(text, { channel, profile, record: msg.recordOf(record) });
const reset = () => store.updateState((s) => { Object.assign(s, store.emptyState()); });

test('a figure needs matching applicant evidence, including currency and percent signs', () => {
  const facts = { ...profile, resumeText: 'The tool now handles most support tickets. Reached 10,000 lifetime users. Cut processing time by 12.5%. Saved $1.5 million. Served 50 monthly active users.' };
  const check = (s) => msg.checkWriterDraft(s, { profile: facts, samples: { prose: 'I closed 83% of all issues.' } });
  assert.deepEqual(check('It handles most support tickets.'), []);
  assert.deepEqual(check('The tool reached 10k lifetime users. I cut processing time by 12.5 percent.'), []);
  assert.deepEqual(check('I saved $1,500,000. The service had 50 monthly active users.'), []);
  for (const text of ['I saved $2M.', 'I saved €1.5 million.', 'It closes 83% of issues.', 'We reached 11K users.', 'We improved by 10,000%.', 'We were 3x faster.', 'We helped 12.5 million customers.']) {
    assert.match(check(text).join(), /number or unit missing/, text);
  }
  assert.deepEqual(msg.checkDraft('It closes 83% of tickets.', { profile: facts }), [], 'personal edits are allowed to supply new information');
  assert.deepEqual(msg.checkWriterDraft({ text: 'No.' }), ['expected plain text']);
  assert.match(msg.checkMessage(email('Hi, I improved it by 83%.'), { profile: facts, channel: 'email', record: msg.recordOf({ text: 'Our goal is 83%.' }) }).join(), /number or unit missing/);
});

test('checkMessage: a greeting names only a person whose name is in the record', () => {
  const rec = { text: 'Acme is hiring a product manager. Reach out to Jane Roe at jane@acme.test.', handles: ['hn_user42'] };
  assert.deepEqual(check(email('Hi Jane,\n\nI fit the role.'), rec), []);
  assert.deepEqual(check(email('Hi,\n\nI fit the role.'), rec), []);
  assert.deepEqual(check(email('Hi Acme team,\n\nI fit the role.'), rec), []);
  assert.match(check(email('Hi Maria,\n\nI fit the role.'), rec).join(), /"maria" is not in the record/);
  assert.match(check(email('Hi hn_user42,\n\nI fit the role.'), rec).join(), /handle/);
  assert.match(check(email('Hi @jane,\n\nI fit the role.'), rec).join(), /handle/);
  const userOnly = { text: 'We are hiring.', handles: ['dang'] };
  assert.match(check(email('Hi dang,\n\nI fit the role.'), userOnly).join(), /handle/);
});

test('checkMessage: an email ends with the first name, a DM needs no sign-off, and the draft checks still apply, to the subject too', () => {
  const subject = (text) => msg.checkMessage(email('Hi, I built the import tool.'), { channel: 'email', subject: text, profile }).join();
  assert.equal(subject('Import tools'), '');
  for (const text of ['https://bad.test', 'We cut delays by 82%', 'Hello\nSecond line', '[insert name]']) assert.match(subject(text), /subject/, text);
  assert.match(check('Hi,\n\nI fit the role.', {}).join(), /ends with the first name/);
  assert.match(check(email('Hi,\n\nA note.', 'Ada Lovelace'), {}).join(), /^$/);
  assert.deepEqual(check('Hi, I build compilers.', {}, 'x'), []);
  assert.match(check(email('Hi,\n\nSee https://example.com'), {}).join(), /link/);
  assert.match(check(email('Hi,\n\nMail me at bob@other.test'), {}).join(), /email not in the profile/);
  assert.match(check(email('Hi,\n\n[insert company]'), {}).join(), /placeholder/);
  // with no first name known, nothing can be required of the sign-off
  assert.deepEqual(msg.checkMessage('Hi,\n\nA note.', { channel: 'email', profile: { facts: {} }, record: msg.recordOf() }), []);
});

const lead = (over = {}) => ({ url: 'hn:900', key: 'hn:900', source: 'hn', channel: 'email', author: 'pm_poster', handle: null, email: 'jobs@acme.test', emailFromPost: true, employer: 'Acme', role: 'Product Manager', place: '', excerpt: 'Acme hiring a product manager.', status: 'new', intro: null, joinedJob: null, ...over });
const save = (url, text) => {
  const f = path.join(home, 'lead-result.json');
  fs.writeFileSync(f, JSON.stringify({ [url]: { subject: 'Product Manager', text } }));
  return runJobs(home, ['leads', 'save', '--result', f]);
};

test('saving a lead intro runs the same check, and a greeting name found past the 280th character passes', () => {
  reset();
  runJobs(home, ['profile', 'set', JSON.stringify({ facts: profile.facts, resumeText: 'Ada builds compilers.' })]);
  const post = `${'Acme is hiring a product manager. '.repeat(12)}Questions go to Jane Roe. Email jobs@acme.test.`;
  assert.ok(post.indexOf('Jane') > 280);
  store.updateState((s) => { s.leads = [lead({ postText: post, excerpt: post.slice(0, 280) })]; });
  assert.notEqual(save('hn:900', 'Hi Maria,\n\nA note.\n\nAda').code, 0, 'a name that is not in the post');
  assert.notEqual(save('hn:900', 'Hi pm_poster,\n\nA note.\n\nAda').code, 0, 'the username');
  assert.notEqual(save('hn:900', 'Hi,\n\nA note, no name at the end.').code, 0, 'no first name at the end');
  assert.equal(save('hn:900', 'Hi Jane,\n\nA note.\n\nAda').json.saved, 1);
  const l = store.loadState().leads[0];
  assert.match(l.intro.text, /^Hi Jane/);
  assert.equal('postText' in l, false, 'the whole post is dropped once the intro is saved');
});
