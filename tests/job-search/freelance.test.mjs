import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, tmpHome } from './helpers/env.mjs';
tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const graph = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'everjobs-start', 'graph.json'), 'utf8'));
const store = await import(`${S}store.mjs`);
const platforms = await import(`${S}platforms.mjs`);
const apply = await import(`${S}apply.mjs`);
const NOW = Date.parse('2026-11-28T12:00:00Z');

test('ban-risk freelance marketplaces and Reddit stay on neverHosts and never auto-apply', () => {
  const denied = ['reddit.com', 'upwork.com', 'fiverr.com', 'freelancer.com', 'toptal.com', 'contra.com', 'guru.com', 'peopleperhour.com'];
  for (const h of denied) {
    assert.ok(graph.neverHosts.includes(h), `${h} is in neverHosts`);
    assert.equal(platforms.isNeverAutomated(`https://www.${h}/jobs/123`), true, `${h} is never automated`);
  }
  assert.equal(platforms.jobSiteOf('https://www.upwork.com/freelance-jobs/apply/foo'), 'Upwork');
  assert.equal(platforms.jobSiteOf('https://contra.com/opportunity/123'), 'Contra');
  assert.equal(platforms.jobSiteOf('https://www.fiverr.com/briefs/1'), 'Fiverr');

  const st = store.emptyState();
  const job = mkJob({
    key: 'https://www.upwork.com/freelance-jobs/apply/abc',
    status: 'apply_ready',
    employerPosting: { url: 'https://www.upwork.com/freelance-jobs/apply/abc', system: 'other', confidence: 'confirmed' },
    sheet: { hash: 'h1', passed: true, fields: [] },
  });
  st.jobs[job.key] = job;
  st.approvals[job.key] = { sheetHash: 'h1', at: new Date(NOW).toISOString() };
  const next = apply.applyNext({ state: st, profile: { applyMode: 'attended' }, overlay: { rules: [], lessons: [] }, mode: 'attended', batchOpen: true, now: NOW });
  assert.deepEqual(next.handouts, [], 'never hands out a freelance marketplace job to the browser');
  assert.equal(next.queue[0].reason, 'platform_url');
});
