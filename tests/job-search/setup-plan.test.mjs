import test from 'node:test';
import assert from 'node:assert/strict';
import { runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const q = await import('../../skills/everjobs-start/scripts/lib/questions.mjs');
const sched = await import('../../skills/everjobs-start/scripts/lib/schedule.mjs');
const ov = await import('../../skills/everjobs-start/scripts/lib/overlay.mjs');
const NOW = Date.parse('2026-12-02T10:30:00');
const H = 3600000;
const empty = { rules: [], lessons: [] };
const profile = { search: { role: 'backend engineer', place: 'Berlin' }, places: ['Berlin'] };
const J = (...a) => runJobs(home, a);

// ---- the cadence is an interval; the number counts for each round -----------------------------

test('a profile that holds an interval validates, and J frequency set and start record store it', () => {
  assert.equal(J('profile', 'set', JSON.stringify({ frequency: 'every_180m' })).code, 0);
  assert.equal(J('profile', 'set', JSON.stringify({ frequency: 'every_5m' })).code, 2);
  assert.equal(J('frequency', 'set', 'every', '2', 'days').json.frequency, 'every_2880m');
  assert.equal(J('frequency', 'set', 'daily').json.frequency, 'daily');
  const r = J('start', 'record', '--mode', 'attended', '--every', '3 hours', '--where', 'employer');
  assert.equal(r.json.recorded.frequency, 'every_180m');
  assert.equal(J('profile', 'get').json.frequency, 'every_180m');
  assert.equal(J('start', 'record', '--mode', 'attended', '--every', 'never').code, 2);
});

test('periods and due times follow the interval', () => {
  const at = (s) => new Date(s).getTime();
  assert.equal(sched.periodStart(at('2026-12-02T10:30:00'), 'every_180m'), at('2026-12-02T09:00:00'));
  assert.equal(sched.periodStart(at('2026-12-02T10:30:00'), 'every_60m'), at('2026-12-02T10:00:00'));
  assert.equal(sched.periodStart(at('2026-12-02T10:30:00'), 'every_2880m') % (24 * H) >= 0, true);
  const s2 = sched.periodStart(at('2026-12-02T10:30:00'), 'every_2880m');
  assert.equal(new Date(s2).getHours(), 0, 'a window of whole days starts at local midnight');
  assert.equal(sched.periodStart(at('2026-12-02T10:30:00'), 'daily'), at('2026-12-02T00:00:00'));
  const due = (frequency, hoursAgo) => sched.searchIsDue({ lastAt: NOW - hoursAgo * H, now: NOW, frequency, hour: 0 });
  assert.equal(due('every_60m', 0.5), false);
  assert.equal(due('every_60m', 0.9), true, 'a sixth of the hour before it ends');
  assert.equal(due('every_180m', 2), false);
  assert.equal(due('every_180m', 2.6), true);
  assert.equal(due('daily', 10), false);
  assert.equal(due('weekly', 24 * 6.9), true);
});

// ---- review round: each blocking finding ------------------------------------------------------------------------------------------
const mj = (await import('./helpers/env.mjs')).mkJob;
const work = await import('../../skills/everjobs-start/scripts/lib/work.mjs');
const yclib = await import('../../skills/everjobs-start/scripts/lib/yc.mjs');
const upl = await import('../../skills/everjobs-start/scripts/lib/uploads.mjs');
const imp = await import('../../skills/everjobs-start/scripts/lib/import.mjs');
const fsx = await import('node:fs');
const osx = await import('node:os');
const pathx = await import('node:path');

test('an imported application skips the same posting on every path: no open page and no preparation for it, in any apply mode', () => {
  const s = store.emptyState();
  const j = mj({ key: 'https://boards.greenhouse.io/acme/jobs/77', status: 'reviewed', mark: 'fit', company: 'Acme', title: 'Software Engineer', sheet: { hash: 'h', passed: true, fields: [] } });
  const other = mj({ key: 'https://boards.greenhouse.io/other/jobs/78', status: 'reviewed', mark: 'fit', company: 'Other', title: 'Software Engineer' });
  s.jobs[j.key] = j; s.jobs[other.key] = other;
  assert.equal(work.buildWorkList(s, empty, NOW, { applyMode: 'open_only', search: { role: 'engineer' } }).items.some((i) => i.key === j.key), true, 'control: before the import the job has its page to open');
  imp.importApplied(s, [{ company: 'Acme', title: 'Software Engineer', url: 'https://boards.greenhouse.io/acme/jobs/77' }], { now: Date.now() });
  for (const applyMode of ['attended', 'open_only', 'fill_only']) {
    const list = work.buildWorkList(s, empty, NOW, { applyMode, search: { role: 'engineer' } }).items;
    assert.equal(list.some((i) => i.key === j.key), false, `${applyMode}: the imported job has no work item`);
  }
});

test('two jobs with the same resume name stage in their own folders and never share a path', () => {
  const dir = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'stage-'));
  const a = pathx.join(dir, 'a'); const b = pathx.join(dir, 'b');
  fsx.mkdirSync(a); fsx.mkdirSync(b);
  fsx.writeFileSync(pathx.join(a, 'Ada Lovelace Resume.pdf'), 'for job one');
  fsx.writeFileSync(pathx.join(b, 'Ada Lovelace Resume.pdf'), 'for job two');
  const one = upl.stageUpload(pathx.join(a, 'Ada Lovelace Resume.pdf'), { folder: dir, jobKey: 'https://x.test/1' });
  const two = upl.stageUpload(pathx.join(b, 'Ada Lovelace Resume.pdf'), { folder: dir, jobKey: 'https://x.test/2' });
  assert.notEqual(one.path, two.path);
  assert.equal(pathx.basename(one.path), 'Ada Lovelace Resume.pdf', 'the employer sees the same file name');
  assert.equal(fsx.readFileSync(one.path, 'utf8'), 'for job one');
  assert.equal(fsx.readFileSync(two.path, 'utf8'), 'for job two');
  upl.removeJobStage('https://x.test/1', { folder: dir });
  assert.equal(fsx.existsSync(one.path), false);
  assert.equal(fsx.readFileSync(two.path, 'utf8'), 'for job two', 'the other job keeps its copy');
});

// ---- the message after setup: J start record says back what it understood -------------------------------------
const fresh = (p = profile) => {
  store.updateState((s) => { Object.assign(s, store.emptyState()); });
  for (const x of ov.loadOverlay().rules) J('rules', 'remove', x.id);
  J('profile', 'set', JSON.stringify(p));
};
// Setup's last answer, the money choice, gives the message that says it all back.
const sayBack = () => J('money', 'pick', 'none').json.say;
const record = (...extra) => J('start', 'record', '--frequency', 'daily', '--catch-up', '20', '--per-round', '5', '--where', 'employer', ...extra);

test('the cities a new setup saves in places reach the free search: the web queries, the daily search item and the YC place', async () => {
  const ws = await import('../../skills/everjobs-start/scripts/lib/websearch.mjs');
  const stepFour = { search: { role: 'backend engineer', remote: false }, places: ['Berlin', 'Munich'] }; // as setup step 4 saves it: no search.place
  const plan = ws.webPlan(stepFour, null, NOW);
  for (const query of plan.queries) for (const city of stepFour.places) assert.ok(query.includes(`"${city}"`), `${city} in: ${query}`);
  store.updateState((s) => { Object.assign(s, store.emptyState(), { start: { firstAt: '2026-11-01T00:00:00Z' } }); });
  const daily = work.buildWorkList(store.loadState(), empty, NOW, stepFour).items.find((i) => i.reason === 'search_due');
  assert.deepEqual(daily.query.places, stepFour.places, 'the board sweep gets every city');
  assert.equal(yclib.placeSlug([{ name: 'Munich', slug: 'munich' }, { name: 'Remote', slug: 'remote' }], stepFour), 'munich', "the first of the person's cities that YC lists");
  // an older profile kept one city in search.place: it still searches there
  assert.ok(ws.webPlan({ search: { role: 'backend engineer', place: 'Berlin' } }, null, NOW).queries[0].includes('"Berlin"'));
  // a person who works only remote: no city in any query
  assert.doesNotMatch(ws.webPlan({ search: { role: 'backend engineer', remote: true }, places: [] }, null, NOW).queries.join(' '), /"Berlin"|\(\)/);
});

test('a role saved while setup still asks its questions makes no search due: the search starts with J start record', () => {
  for (const tenjin of ['missing', 'ready']) {
    fresh({ ...profile, resumeText: 'x' });
    store.updateState((s) => { s.tenjin = { status: tenjin }; if (tenjin === 'ready') s.money = { answer: 'pick', features: ['sources'] }; });
    const due = () => work.workList({ now: new Date().setHours(23), commit: false }).items.map((i) => i.reason);
    assert.deepEqual(due(), [], tenjin);
    assert.equal(record('--mode', 'attended').code, 0);
    assert.deepEqual(due(), ['search_due'], tenjin);
  }
});

test('the message that ends setup comes once, with the money choice that comes right before the search', () => {
  for (const pick of ['none', 'sources']) {
    fresh({ ...profile, resumeText: 'x' });
    assert.equal(record('--mode', 'attended').json.say, undefined, 'the card is still open: nothing is looking yet');
    assert.match(J('money', 'pick', pick).json.say, /Berlin[^]*Looking now/, pick);
    assert.equal(J('money', 'pick', pick).json.say, undefined, 'a later pick is not setup');
    assert.doesNotMatch(record('--mode', 'fill_only').json.say, /Looking now/, 'nor is a later change');
  }
});

test('freelance work is off unless they ask for it in setup; then it is searched and said back', () => {
  for (const [said, on] of [[null, false], ['also', true], ['only', true]]) {
    fresh({ ...profile, resumeText: 'x' });
    if (said) J('freelance', 'set', said);
    record('--mode', 'attended');
    assert.equal(/freelance/.test(sayBack()), on, String(said));
    assert.equal(/freelance/.test(JSON.stringify(J('search', 'plan').json.queries)), on, String(said));
  }
});

test('Send automatically: J ask auto is one short card whose answer is the saved permissions; the say-back and the saved plan name each one only when it is on', () => {
  const card = J('ask', 'auto');
  assert.equal(card.code, 0, card.stdout);
  assert.deepEqual(q.validateAsk(card.json), []);
  assert.deepEqual([card.json.questions.length, card.json.questions[0].multiSelect], [1, true]);
  const says = (on, text, why) => {
    assert.equal(text.includes('tick the legal checkboxes'), on.includes('terms'), `${why}: ${text}`);
    assert.equal(text.includes('with answers I write'), on.includes('answers'), `${why}: ${text}`);
    assert.equal(/texts I write, like "Why us\?", wait/i.test(text), !on.includes('answers'), `${why}: ${text}`);
    assert.match(text, /answers that come from what you told me/, 'what always goes out from their words is said in every case');
  };
  fresh({ ...profile, resumeText: 'x' });
  const none = record('--mode', 'auto_no_new');
  assert.deepEqual([J('profile', 'get').json.autoAllow, none.json.recorded.also], [undefined, []], 'no answer saved: neither, as sending automatically was on main');
  says([], sayBack(), 'no autoAllow');
  assert.equal(J('start', 'status').json.plan, undefined, 'in the first run the say-back alone says it: no saved plan before the first list');
  store.updateState((st) => { st.lastReportAt = new Date().toISOString(); });
  for (const [picks, on] of [['nothing ticked', ['terms']], ['Also send my answers', ['terms', 'answers']], ['Ask me about terms too', []], ['Also send my answers + Ask me about terms too', ['answers']]]) {
    fresh({ ...profile, resumeText: 'x' });
    const r = record('--mode', 'auto_no_new', '--also', card.json.also[picks]);
    assert.equal(r.code, 0, r.stdout);
    assert.deepEqual(J('profile', 'get').json.autoAllow, on, picks);
    for (const text of [sayBack(), J('start', 'status').json.plan.find((l) => l.startsWith('Applying:'))]) says(on, text, picks);
  }
  assert.deepEqual(record('--mode', 'auto_no_new').json.recorded.also, ['answers'], 'a record that does not name them keeps them');
  for (const bad of [['--mode', 'attended', '--also', 'terms'], ['--mode', 'auto_no_new', '--also', 'everything']]) assert.equal(record(...bad).code, 2, bad.join(' '));
});
