import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchBoard, parseBoardUrl } from '../../skills/everjobs-start/scripts/lib/boards.mjs';

const entry = { ats: 'pinpoint', token: 'acme', name: 'Acme' };
const answer = (body) => async () => ({ ok: true, status: 200, json: async () => body });

test('a postings answer becomes stored jobs', async () => {
  const id = '468a31d5-dc0e-47e2-a192-a9e162a785ff';
  const res = await fetchBoard(entry, answer({ data: [{ title: 'Director', path: `/en/postings/${id}`, workplace_type: 'remote', location: { city: 'London', name: 'London', province: '' }, description: '<div>Run it.</div>', compensation_visible: true, compensation: '£60,000 / year' }] }));
  const [j] = res.jobs;
  assert.deepEqual([j.url, j.rawLocation, j.remote, j.salary, j.posted], [`https://acme.pinpointhq.com/en/postings/${id}`, 'London | Remote', true, '£60,000 / year', null]);
  assert.equal(parseBoardUrl(j.url).jobId, id);
});

test('another answer shape is never a board with no jobs', async () => {
  assert.equal((await fetchBoard(entry, answer({ jobs: [] }))).reason, 'unexpected answer shape');
  assert.equal((await fetchBoard(entry, answer({ data: [] }))).reason, 'no postings returned');
});
