// `settings.md` in the state folder: a view of the person's note and settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const dir = path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const file = path.join(dir, 'settings.md');
const read = () => fs.readFileSync(file, 'utf8');
const line = (name) => read().split('\n').find((l) => l.startsWith(`- **${name}:**`)) || '';
const run = (...args) => { const r = runJobs(home, args); assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`); return r; };

test('with no note and no settings the file is valid, for the owner only', () => {
  run('work');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.match(read(), /No note is saved yet\.[\s\S]*No role is saved yet\./);
  assert.match(line('How often I search'), /once a day \(default\)/);
  assert.match(line('Jobs each round, and the most I send on my own'), /20 in the first round, then 5 each round \(default\)/);
  assert.doesNotMatch(read(), /undefined|null|\[object|Tenjin/);
});

test('a setting changed by its command is in the file at once', () => {
  for (const [args, name, value] of [
    [['frequency', 'set', 'every 3 hours'], 'How often I search', /every 3 hours\./],
    [['freelance', 'set', 'also'], 'Freelance and contract work', /also searched\./],
    [['events', 'on'], 'Events by your target companies', /on\./],
    [['rules', 'add', '--effect', 'period_max', '--value', '9', '--words', 'nine'], 'Jobs each round, and the most I send on my own', /9 each round\./],
    [['rules', 'add', '--effect', 'notify_quiet_hours', '--value', '22-7', '--words', 'quiet at night'], 'Quiet hours', /22-7\./],
    [['rules', 'add', '--effect', 'exclude_company', '--value', 'Initech', '--words', 'not Initech'], 'Companies I never apply to', /Initech\./],
    [['profile', 'set', '{"applyMode":"fill_only","hn":false}'], 'How I apply', /Fill them, you press submit\./],
    [['sending', 'pause'], 'Sending', /paused\./],
  ]) {
    run(...args);
    assert.match(line(name), value, args.join(' '));
  }
  assert.match(line('Hacker News'), /off\./);
});

test('the note is shown as saved, and no private fact or answer is in the file', async () => {
  const note = 'Small teams.\nNo crypto.';
  const noteFile = path.join(home, 'note.txt');
  fs.writeFileSync(noteFile, note);
  run('prefs', 'set', '--file', noteFile);
  run('profile', 'set', JSON.stringify({ search: { role: 'engineer', remote: true }, facts: { phone: '+1 555 0100', wanted_pay: '190000 XTS', work_status: 'needs a visa', address: '1 Example Way' }, eeoText: 'DEMOGRAPHIC WORDS', resumeText: 'RESUME WORDS', referrals: { initech: { company: 'Initech', status: 'pending', referrer: 'Referrer Name' } } }));
  const answers = await import('../../skills/everjobs-start/scripts/lib/answers.mjs');
  answers.addAnswer({ question: 'Why us?', answer: 'ANSWER WORDS', how: 'typed' });
  run('report');
  const text = read();
  assert.match(text, /> Small teams\.\n> No crypto\./);
  assert.match(text, /Saved answers: 1\n/);
  assert.match(text, /Facts about you: 4\n/);
  assert.match(text, /Initech \(waiting\)/);
  assert.doesNotMatch(text, /555 0100|190000|needs a visa|Example Way|DEMOGRAPHIC|RESUME WORDS|ANSWER WORDS|Referrer Name/);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
});
