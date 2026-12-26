import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchBoard, parseBoardUrl } from '../../skills/everjobs-start/scripts/lib/boards.mjs';

const entry = { ats: 'workable', token: 'acme', name: '' };
const answer = (body, status = 200) => async () => ({ ok: status < 300, status, json: async () => body });

test('a widget answer becomes stored jobs', async () => {
  const res = await fetchBoard(entry, answer({ name: 'Acme', jobs: [{ title: 'Designer', shortcode: '559918F2F2', telecommuting: true, published_on: '2026-11-23', locations: [{ city: 'London', country: 'United Kingdom' }], description: '<p>Design.</p>' }] }));
  const [j] = res.jobs;
  assert.deepEqual([j.url, j.company, j.rawLocation, j.remote, j.desc], ['https://apply.workable.com/acme/j/559918F2F2', 'Acme', 'London, United Kingdom | Remote', true, 'Design.']);
  assert.deepEqual(parseBoardUrl(j.url), { ats: 'workable', region: 'us', token: 'acme', jobId: '559918F2F2' });
  assert.equal(parseBoardUrl('https://apply.workable.com/j/559918F2F2').token, null);
});

test('another answer shape is never a board with no jobs', async () => {
  assert.equal((await fetchBoard(entry, answer({ error: 'x' }))).reason, 'unexpected answer shape');
  assert.equal((await fetchBoard(entry, answer({ jobs: [{ name: 'x' }] }))).reason, 'unexpected answer shape');
  assert.equal((await fetchBoard(entry, answer({ jobs: [] }))).reason, 'no postings returned');
});
