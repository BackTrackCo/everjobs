import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const work = await import(`${S}work.mjs`);
const dir = () => path.join(process.env.TENJIN_SKILLS_DIR, 'job-search');
const J = (...a) => runJobs(home, a);
const reset = (tenjin, jobs = [], extra = {}) => {
  fs.rmSync(path.join(dir(), 'rules.json'), { force: true });
  fs.rmSync(path.join(dir(), 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState(), { tenjin }, extra); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify({ search: { role: 'software engineer', place: 'Berlin' } }));
};
const noPosting = (i) => mkJob({ key: `https://www.linkedin.com/jobs/view/${i}`, status: 'reviewed', employerPosting: null, openConfirmed: false, unresolved: 'no_board', company: `Co${i}`, employerWebsite: `co${i}.test`, v: 1 });
const eligible = { start: { moneyEligible: true } };
const fitNoPosting = (i) => ({ ...noPosting(i), mark: 'fit' });

test('after Stay free the free ways run at every moment with no money ask beside them, attended or not', () => {
  const j = fitNoPosting(2);
  reset({ status: 'missing' }, [j], { ...eligible, contactsRequested: [j.key], money: { answer: 'free', noDay: '2026-01-01' } });
  for (const args of [['work'], ['work', '--unattended']]) {
    const w = J(...args).json;
    const page = w.items.find((i) => i.reason === 'employer_page');
    assert.ok(page.gate && !page.ask, `${args}: the free lookup with its task text`);
    const c = w.items.find((i) => i.reason === 'contacts_requested');
    assert.ok(c.gate && !c.ask, `${args}: the free ways for contacts`);
    for (const i of w.items) assert.ok(!i.hint, `${args}: ${i.reason} carries no Tenjin line`);
  }
  for (const moment of ['employer_posting', 'contacts', 'daily_search', 'linkedin_resume', 'writing']) assert.equal(work.askFirst(store.loadState(), moment), null, moment);
});
