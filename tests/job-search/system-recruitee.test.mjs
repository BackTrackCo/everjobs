import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchBoard, parseBoardUrl } from '../../skills/everjobs-start/scripts/lib/boards.mjs';

const entry = { ats: 'recruitee', token: 'acme', name: '' };
const answer = (body, status = 200) => async () => ({ ok: status < 300, status, json: async () => body });

test('an offers answer becomes stored jobs', async () => {
  const res = await fetchBoard(entry, answer({ offers: [{ title: 'Manager', slug: 'manager-2', company_name: 'Acme', status: 'published', published_at: '2026-12-17 09:21:56 UTC', salary: { min: 4000, max: 5000, currency: 'EUR', period: 'month' }, locations: [{ city: 'Berlin', country: 'Deutschland' }], description: '<p>Lead.</p>', requirements: '<p>German.</p>' }] }));
  const [j] = res.jobs;
  assert.deepEqual([j.url, j.salary, j.posted, j.desc], ['https://acme.recruitee.com/o/manager-2', '4000-5000 EUR per month', '2026-12-17T09:21:56.000Z', 'Lead. German.']);
  assert.equal(parseBoardUrl(j.url).jobId, 'manager-2');
});

test('another answer shape is never a board with no jobs', async () => {
  assert.equal((await fetchBoard(entry, answer({ error: 'x' }))).reason, 'unexpected answer shape');
  assert.equal((await fetchBoard(entry, answer({ offers: [] }))).reason, 'no postings returned');
  assert.equal((await fetchBoard(entry, answer({}, 404))).reason, 'http 404');
});
