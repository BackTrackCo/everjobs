// From end to end on saved data: a search, the read and score, the list, a page to apply on, and a changed wish.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { doc, home } from './helpers/env.mjs';

const fitting = (want) => doc({ text: `## What fits me\n\n${want}` });
const posting = (employer, link, more = {}) => ({ title: 'Backend Engineer', employer, city: 'Toronto', region: 'ON', country: 'Canada', employmentType: '', remote: false, postedAt: null, salary: null, applyLinks: link ? [{ url: link, publisher: '' }] : [], description: `${employer} builds developer tools in Go.`, sourceUrl: link || 'https://example.org/post', ...more });

test('a search, a read, a score, the list, no page, and a changed wish', () => {
  const h = home({ document: fitting('Backend work in Go.') });
  const who = { role: 'backend engineer', roleWords: [], remote: true, freelance: 'off', places: ['Toronto'] };
  assert.match(h.j('read', '--person', h.file({ ...who, city: 'Toronto' })).say, /Nothing reads city/);
  const person = () => h.must('read', '--person', h.file(who));
  const read = () => h.must('read', '--dir', path.join(h.root, 'files'));
  const of = (r, kind) => r.calls.flat().filter((a) => a.kind === kind);
  const found = h.must('find', 'web', h.file({ postings: [posting('Acme', 'https://acme.example.org/jobs/1'), posting('Globex', 'https://www.linkedin.com/jobs/view/2')] }), '--slice', 'go jobs');
  assert.equal(found.new, 2);
  person();
  const [slice] = of(read(), 'slice');
  const shown = h.must('read', '--file', slice.file);
  const body = JSON.parse(fs.readFileSync(shown.file, 'utf8'));
  assert.deepEqual(body.jobs.map((j) => j.company), ['Acme', 'Globex']);
  assert.equal(h.must('score', h.file(shown.jobs.map((j) => ({ op: 'rank', key: j.key, rev: j.rev, fit: 85, line: 'Go tools', action: 'send' })))).ranked, 2);
  assert.deepEqual(h.must('list', ...h.must('list', '--days', '1').jobs.map((l) => l.slice(l.lastIndexOf(' | ') + 3))).jobs.map((j) => j.found), ['A web search', 'LinkedIn']);
  assert.deepEqual(h.next().jobs.map((j) => j.company), ['Acme']);
  const [pages] = of(read(), 'pages');
  const [lost] = JSON.parse(fs.readFileSync(pages.file, 'utf8')).jobs;
  assert.equal(lost.company, 'Globex');
  h.must('page', lost.key, 'none', '--why', 'no page of their own');
  assert.equal(of(read(), 'pages').length, 0);
  assert.equal(h.must('searches').history[0].fit, 2);
  h.write(fitting('Only remote work.'));
  assert.equal(h.j('read').why, 'person');
  person();
  assert.equal(read().jobs, 2);
});
