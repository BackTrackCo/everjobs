import test from 'node:test';
import assert from 'node:assert/strict';
import { mkJob, tmpHome } from './helpers/env.mjs';

tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const money = await import(`${S}money.mjs`);
const report = await import(`${S}report.mjs`);
const work = await import(`${S}work.mjs`);

const DAY = 86400000;
const START = new Date(2026, 11, 1, 9, 0, 0).getTime(); // 2026-12-01, local morning
const empty = { rules: [], lessons: [] };
const profile = { search: { role: 'backend engineer', place: 'Berlin' }, frequency: 'daily' };
const fit = (i, over = {}) => mkJob({ key: `https://boards.greenhouse.io/acme/jobs/${i}`, status: 'reviewed', mark: 'fit', company: `Co${i}`, employerPosting: null, ...over });
// A person who picked "Stay free" at setup on day 0; the first free search found 4 fit jobs with no application page, short of the 20 it aimed for.
const person = () => {
  const s = store.emptyState();
  s.tenjin = { status: 'missing' };
  s.start = { moneyEligible: true, firstAt: new Date(START).toISOString() };
  s.money = { answer: 'free', features: [], answeredAt: new Date(START).toISOString(), noDay: money.dayOf(START) };
  s.search.history = [{ id: 's1', kind: 'sweep', at: new Date(START).toISOString() }];
  for (let i = 1; i <= 4; i++) s.jobs[fit(i).key] = fit(i, { firstSeen: new Date(START).toISOString() });
  return s;
};
const MOMENTS = ['daily_search', 'employer_posting', 'contacts', 'events', 'linkedin_resume', 'writing', 'notification'];

// Every place money could come up for this person on one day: each moment's ask, the card after the pick, and the report lines.
const asksOn = (s, now, attended) => [
  ...MOMENTS.map((m) => work.askFirst(s, m, { unattended: !attended })).filter(Boolean).map((a) => a.kind),
  ...(money.moreSourcesAsk(s, profile, empty, now, { attended }) ? [money.MORE_SOURCES] : []),
  ...money.moneyLines(s, profile, empty, now).lines.map(() => 'report line'),
];

test('over 30 days after Stay free with a short first search: one ask, the card after the pick, then nothing at any moment', () => {
  const s = person();
  const asked = [];
  for (let d = 0; d <= 30; d++) {
    const now = START + d * DAY;
    s.writing = { rounds: [] };
    store.recordWriting(s, { writer: 'opus', answers: 6, applications: 3, intros: 1 }, now - DAY);
    assert.deepEqual(asksOn(s, now, false), [], `day ${d}: none in a woken turn`);
    for (const kind of asksOn(s, now, true)) { asked.push([d, kind]); s.money = money.recordAnswer(s, 'no', now, kind); }
  }
  assert.deepEqual(asked, [[0, money.MORE_SOURCES]], 'after "No thanks" nothing asks again');
});

test('a person who said yes to the card after the pick, and a person whose first search met its aim, are never asked by it', () => {
  const yes = person();
  yes.money = money.recordAnswer(yes, 'yes', START, money.MORE_SOURCES);
  yes.money = { ...yes.money, answer: 'pick', features: ['sources'] };
  const met = person();
  for (let i = 5; i <= 20; i++) met.jobs[fit(i).key] = fit(i, { firstSeen: new Date(START).toISOString() });
  for (const [label, s] of [['yes', yes], ['aim met', met]]) {
    for (let d = 0; d <= 30; d++) assert.deepEqual(asksOn(s, START + d * DAY, true), [], `${label}, day ${d}`);
  }
});

test('the report with Tenjin not installed has no money line and no Tenjin footer', () => {
  const s = person();
  const text = report.renderReport(s, empty, { now: START + 2 * DAY, moneyLines: money.moneyLines(s, profile, empty, START + 2 * DAY).lines });
  assert.doesNotMatch(text, /Tenjin/);
  assert.doesNotMatch(report.renderReport(s, empty, { now: START + 2 * DAY, short: true }), /Tenjin/);
});
