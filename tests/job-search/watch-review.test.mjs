import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as wantsLib from '../../skills/everjobs-start/scripts/lib/wants.mjs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';

const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const NOW = Date.parse('2026-11-25T10:00:00Z');
const J = (...a) => runJobs(home, a);
const reset = (extra = {}, profile = {}) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'rules.json'), { force: true });
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState(), extra); });
  J('profile', 'set', JSON.stringify(profile));
  store.updateState((s) => { for (const j of Object.values(s.jobs)) if (j.wantsFor !== undefined) j.wantsFor = wantsLib.wantsVersion(profile); });
};
const lead = (i, over = {}) => ({ url: `hn:${i}`, key: `hn:${i}`, source: 'hn', channel: 'email', author: `poster${i}`, handle: null, email: `hire${i}@acme${i}.test`, emailFromPost: true, employer: `Acme${i}`, role: 'Engineer', place: '', excerpt: 'x', status: 'new', intro: { channel: 'email', subject: 'Hello', text: 'hi' }, ...over });
const ready = (n, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${n}`, status: 'apply_ready', company: `Co${n}`, fit: 90, verifiedAt: new Date(NOW).toISOString(), sheet: { hash: `h${n}`, passed: true, eeoMissing: false, unanswered: [], forbidden: [], fields: [] }, ...over });

// ---- 39, 62 -------------------------------------------------------------------------------------------------------
test('39: a draft handed out is not handed out again until it is marked sent or half an hour passes; 62: a draft never batched says so', () => {
  reset({ leads: [lead(1)] });
  const [d] = J('email', 'batch').json.drafts;
  J('email', 'approve', d.id);
  const first = J('email', 'next').json;
  assert.equal(first.handout.id, d.id);
  const second = J('email', 'next').json;
  assert.equal(second.handout, null);
  assert.deepEqual(second.queue, [{ id: d.id, reason: 'handed_out' }]);
  J('email', 'sent', d.id, 'm1');
  reset({ leads: [lead(4)] });
  const r = J('email', 'next', '--unattended').json;
  assert.deepEqual(r.queue.map((q) => q.reason), ['not_in_batch']);
});
