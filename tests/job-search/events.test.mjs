import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX, mkJob, runJobs, tmpHome } from './helpers/env.mjs';
const home = tmpHome();
const S = '../../skills/everjobs-start/scripts/lib/';
const store = await import(`${S}store.mjs`);
const ev = await import(`${S}events.mjs`);
const net = await import(`${S}net.mjs`);
const J = (...a) => runJobs(home, a);
const rd = (f) => fs.readFileSync(path.join(FIX, 'events', f), 'utf8');
const CITY = rd('luma-city.html');
const CALENDAR = rd('luma-calendar.html');
const YC = rd('yc-events.html');
const NOW = Date.parse('2026-11-25T12:00:00Z');
const empty = { rules: [], lessons: [] };
const reset = (jobs = [], profile = {}) => {
  fs.rmSync(path.join(process.env.TENJIN_SKILLS_DIR, 'job-search', 'profile.json'), { force: true });
  store.updateState((s) => { Object.assign(s, store.emptyState()); for (const j of jobs) s.jobs[j.key] = j; });
  J('profile', 'set', JSON.stringify({ search: { role: 'software engineer', place: 'San Francisco, CA' }, events: true, ...profile }));
};
const job = (n, company, over = {}) => mkJob({ key: `https://jobs.site${n}.test/${company}/jobs/${n}`, status: 'apply_ready', company, title: 'Software Engineer', city: 'San Francisco', employerPosting: { url: `https://jobs.site${n}.test/${company}/jobs/${n}`, system: 'employer_site', token: null, jobId: null, source: 'careers_page', confidence: 'confirmed' }, ...over });
const page = (html, status = 200) => ({ ok: status < 400, status, text: async () => html });
const eventPage = (e) => `<html><head><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Event', ...e })}</script></head></html>`;
const lumaFetch = (extra = {}) => {
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push({ url, opts });
    const p = new URL(url).pathname;
    if (url.startsWith('https://luma.com/') && extra[p]) return page(extra[p]);
    if (p === '/sf') return page(CITY);
    if (p === '/posthog') return page(CALENDAR);
    if (url === 'https://www.ycombinator.com/events') return page(YC);
    const known = [...ev.parseJsonLd(CITY, 'luma').events, ...ev.parseJsonLd(CALENDAR, 'luma').events].find((e) => e.url === url);
    if (known) return page(eventPage({ name: known.name, url, startDate: known.start, endDate: known.end, eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode', location: { '@type': 'Place', name: known.place, address: { addressLocality: known.city } }, organizer: known.organizers.map((name) => ({ '@type': 'Organization', name })) }));
    if (url.startsWith('https://luma.com/')) return page(eventPage({ name: `Event ${p}`, url, startDate: '2026-12-03T17:00:00.000-08:00', eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode', location: { '@type': 'Place', name: 'San Francisco, CA', address: { addressLocality: 'San Francisco', addressRegion: 'California' } }, organizer: [{ '@type': 'Organization', name: 'PostHog' }] }));
    return page('', 404);
  };
  f.calls = calls;
  return f;
};
const sleep = async () => {};

test('the recorded Luma city page, Luma calendar page and YC events page parse; the page type tells the Luma kinds apart', () => {
  const city = ev.parseJsonLd(CITY, 'luma');
  assert.equal(city.kind, 'city');
  assert.equal(city.events.length, 8);
  const demo = city.events.find((e) => /Agentic Code Review/.test(e.name));
  assert.deepEqual(demo.organizers, ['PostHog']);
  assert.equal(demo.start, '2026-12-03T17:00:00.000-08:00');
  assert.equal(demo.city, 'San Francisco');
  assert.equal(demo.status, 'scheduled');
  const cal = ev.parseJsonLd(CALENDAR, 'luma');
  assert.equal(cal.kind, 'calendar');
  assert.equal(cal.organization.name, 'PostHog');
  assert.equal(cal.events.length, 6);
  const single = ev.parseJsonLd(eventPage({ name: 'One', url: 'https://luma.com/one', startDate: '2026-12-03T17:00:00Z' }), 'luma');
  assert.equal(single.kind, 'event');
  const yc = ev.parseYcEvents(YC);
  assert.deepEqual(yc.map((e) => [e.name, e.kind, e.url]), [['Open-Source AI Meetup with Ollama', 'Happy Hour', 'https://www.ycombinator.com/events/ollama-oss-meetup-dec-26'], ['Startup School Europe', 'Startup School', 'https://www.ycombinator.com/events/startup-school-europe-2027']]);
  assert.deepEqual(Object.keys(yc[0]).sort(), ['city', 'end', 'id', 'kind', 'name', 'online', 'organizers', 'place', 'source', 'start', 'status', 'url']);
  assert.equal(ev.parseYcEvents('<html></html>'), null);
  // no person data in the fixtures
  for (const t of [CITY, CALENDAR, YC]) assert.doesNotMatch(t, /"Person"|\/user\/|userEmail|userSubscriptions|avatars/);
});

test('only the listed Luma and YC path kinds are fetched, logged out; every other path is refused', async () => {
  for (const ok of ['https://luma.com/sf', 'https://luma.com/posthog', 'https://luma.com/iygccoj7', 'https://www.ycombinator.com/events']) assert.doesNotThrow(() => net.assertEventRead(ok), ok);
  for (const bad of ['https://luma.com/user/usr-abc', 'https://luma.com/in/someone', 'https://luma.com/company/acme', 'https://luma.com/social-share', 'https://luma.com/session-abc', 'https://luma.com/signin', 'https://luma.com/sign-in', 'https://luma.com/login', 'https://luma.com/rsvp', 'https://luma.com/api/events', 'https://luma.com/calendar/cal-abc', 'https://luma.com/sf?x=1', 'https://luma.com/', 'http://luma.com/sf', 'https://lu.ma/sf', 'https://www.ycombinator.com/events/some-event', 'https://www.ycombinator.com/companies/acme', 'https://account.ycombinator.com/authenticate', 'https://www.workatastartup.com/jobs/1', 'https://www.eventbrite.com/d/ca--san-francisco/events/', 'https://www.meetup.com/find/']) assert.throws(() => net.assertEventRead(bad), /not a readable event page/, bad);
  const calls = [];
  await net.guardedFetch('https://luma.com/sf', { headers: { cookie: 'a=b' } }, async (u, o) => { calls.push(o); return {}; }, { events: true });
  assert.equal(calls[0].redirect, 'manual');
  assert.equal(calls[0].credentials, 'omit');
  assert.equal(Object.keys(calls[0].headers).some((k) => /cookie|authorization/i.test(k)), false, 'no cookies');
  assert.equal(calls[0].method, 'GET');
  await assert.rejects(net.guardedFetch('https://luma.com/sf', {}, async () => ({})), /host not allowed/, 'without the narrow option the host is refused');
  // the YC events path stays inside the recorded robots.txt rules
  const robots = rd('../yc/robots.txt');
  const disallow = robots.split('\n').filter((l) => /^Disallow:/.test(l)).map((l) => l.replace(/^Disallow:\s*/, '').trim());
  assert.equal(disallow.some((d) => '/events'.startsWith(d.replace(/\*.*$/, '')) && d !== ''), false, '/events is not disallowed');
});

test('a free run reads the city page, checks each match on its own page, and leaves every match to the model\'s judgement', async () => {
  reset([job(1, 'PostHog'), job(2, 'Hustle Fund')]);
  const f = lumaFetch();
  const profile = { search: { place: 'San Francisco, CA' }, events: true };
  const r = await ev.runEvents({ state: store.loadState(), profile, overlay: empty, fetch: f, sleep, now: NOW });
  const names = r.items.map((i) => [i.event.name, i.status]);
  assert.deepEqual(names.sort(), [['Agentic Code Review Demo Night', 'candidate'], ['Batter Up San Francisco!', 'candidate']]);
  assert.ok(r.items.every((i) => i.event.pageConfirmed), 'each is confirmed on its own page');
  assert.ok(f.calls.every((c) => /^https:\/\/(luma\.com\/[A-Za-z0-9_-]+|www\.ycombinator\.com\/events)$/.test(c.url)), 'only the listed path kinds');
  assert.equal(f.calls[0].url, 'https://luma.com/sf');
  // an event page that says cancelled drops the event
  const demo = ev.parseJsonLd(CITY, 'luma').events.find((e) => /Agentic/.test(e.name));
  const g = lumaFetch({ [new URL(demo.url).pathname]: eventPage({ name: demo.name, url: demo.url, startDate: demo.start, eventStatus: 'https://schema.org/EventCancelled', location: { '@type': 'Place', name: 'San Francisco, CA' } }) });
  const again = await ev.runEvents({ state: store.loadState(), profile, overlay: empty, fetch: g, sleep, now: NOW });
  assert.deepEqual(again.items.map((i) => i.event.name), ['Batter Up San Francisco!']);
});
