import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, reader, tmpHome } from './helpers/env.mjs';
tmpHome();
const { read } = await reader();
const body = fixture('router/linkedin-profile-history.json');

test('the generic reader takes the work history: titles and dates, schools only, no connection count and no person list', () => {
  const a = read('linkedin_profile', body);
  assert.equal(a.thin, false, 'titles are present: not a thin profile');
  assert.deepEqual(a.history, [
    { company: 'Example Co', title: 'Software Engineer', start: '2021-03', end: null },
    { company: 'Placeholder Labs', title: 'Backend Developer', start: '2018-06', end: '2021-02' },
    { company: 'Sample Systems', title: 'Intern', start: '2017', end: '2017' },
  ]);
  assert.deepEqual(a.titles, ['Software Engineer', 'Backend Developer', 'Intern']);
  assert.deepEqual(a.current, [{ company: 'Example Co', title: 'Software Engineer' }]);
  assert.deepEqual(a.schools, [{ name: 'Example University', start: '2014', end: '2018' }]);
  assert.match(a.text, /Experience:\n- Software Engineer, Example Co \(2021-03 to now\)/);
  assert.match(a.text, /Example University/);
  assert.doesNotMatch(JSON.stringify(a), /connection|follower|500|120\b/i, 'a count is not kept');
  assert.throws(() => read('linkedin_profile', { output: { found: false } }), /found nothing/);
  assert.throws(() => read('linkedin_profile', { output: { found: true, data: {} } }), /none of name, firstName, headline, about was found/);
});
