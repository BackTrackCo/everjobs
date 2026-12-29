import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, fakeFetch, fixture } from './helpers/env.mjs';
import { boardApiUrl, fetchBoard, hostedUrl, normalizeAshby, normalizeGreenhouse, normalizeLever, parseBoardUrl, payOf } from '../../skills/everjobs-start/scripts/lib/boards.mjs';
import { normalizeUrl } from '../../skills/everjobs-start/scripts/lib/dedupe.mjs';
import { ALLOWED_HOSTS, guardedFetch } from '../../skills/everjobs-start/scripts/lib/net.mjs';

test('board URLs parse for each host, including gh_jid pages', () => {
  assert.deepEqual(parseBoardUrl('https://boards.greenhouse.io/figma/jobs/123?gh_src=x'), { ats: 'greenhouse', region: 'us', token: 'figma', jobId: '123' });
  assert.deepEqual(parseBoardUrl('https://job-boards.eu.greenhouse.io/acme/jobs/9'), { ats: 'greenhouse', region: 'eu', token: 'acme', jobId: '9' });
  assert.deepEqual(parseBoardUrl('https://www.example.com/careers/role?gh_jid=555'), { ats: 'greenhouse', region: 'us', token: null, jobId: '555' });
  assert.deepEqual(parseBoardUrl('https://jobs.lever.co/1inch/abc-123/apply'), { ats: 'lever', region: 'us', token: '1inch', jobId: 'abc-123' });
  assert.deepEqual(parseBoardUrl('https://jobs.ashbyhq.com/Linear/uuid/application'), { ats: 'ashby', region: 'us', token: 'Linear', jobId: 'uuid' });
  assert.equal(parseBoardUrl('https://example.com/jobs/1'), null);
  // boards.greenhouse.io answers 301 to job-boards.greenhouse.io (checked 2026-12-19): the link is built on the host the form is on.
  assert.equal(hostedUrl({ ats: 'greenhouse', token: 'figma', jobId: '123' }), 'https://job-boards.greenhouse.io/figma/jobs/123');
});

test('tracking parameters and fragments never change the job key', () => {
  assert.equal(normalizeUrl('https://boards.greenhouse.io/figma/jobs/1?gh_src=a&utm_source=b#top'), 'https://boards.greenhouse.io/figma/jobs/1');
  assert.equal(normalizeUrl('https://jobs.lever.co/x/1/?lever-source=li'), 'https://jobs.lever.co/x/1');
});

test('recorded fixtures normalize to postings with the fields the sweep needs', () => {
  const gh = normalizeGreenhouse(fixture('greenhouse-figma.json'), { token: 'figma', name: 'Figma', region: 'us' });
  const lv = normalizeLever(fixture('lever-1inch.json'), { token: '1inch', name: '1inch', region: 'us' });
  const ab = normalizeAshby(fixture('ashby-linear.json'), { token: 'Linear', name: 'Linear' });
  for (const list of [gh, lv, ab]) {
    assert.ok(list.length > 0);
    for (const j of list) { assert.ok(j.title && j.url && j.company); assert.ok(Array.isArray(j.applyLinks) && j.applyLinks.length); assert.equal(typeof j.remote, 'boolean'); }
  }
  assert.match(gh[0].url, /^https:\/\/job-boards\.greenhouse\.io\/figma\/jobs\/\d+$/);
  assert.match(lv[0].url, /^https:\/\/jobs\.lever\.co\/1inch\//);
  assert.match(ab[0].applyLinks[0], /^https:\/\/jobs\.ashbyhq\.com\/linear/i);
});

test('fetchBoard: ok, 429 and empty answers become holds, never throws', async () => {
  const entry = { ats: 'greenhouse', token: 'figma', name: 'Figma', region: 'us' };
  const ok = await fetchBoard(entry, fakeFetch({ 'https://boards-api.greenhouse.io/': fixture('greenhouse-figma.json') }));
  assert.equal(ok.ok, true);
  assert.equal((await fetchBoard(entry, fakeFetch({ 'https://boards-api.greenhouse.io/': 429 }))).reason, 'rate limited (429)');
  assert.equal((await fetchBoard(entry, fakeFetch({ 'https://boards-api.greenhouse.io/': { jobs: [] } }))).reason, 'no postings returned');
  assert.throws(() => boardApiUrl({ ats: 'greenhouse', token: '../evil' }), /bad board token/);
});

test('the network door refuses every host outside the list', async () => {
  await assert.rejects(guardedFetch('https://www.linkedin.com/jobs', {}, async () => ({})), /never-automated host refused/);
  await assert.rejects(guardedFetch('https://example.com/', {}, async () => ({})), /host not allowed/);
});

test('network host check: scripts name no host beyond the allowed list and documented pages', () => {
  const dir = path.join(ROOT, 'skills', 'everjobs-start', 'scripts');
  const docs = ['tenjin.sh', 'github.com', 'creativecommons.org', 'x.com', 'www.linkedin.com', 'luma.com', 'www.ycombinator.com', 'weworkremotely.com', 'himalayas.app']; // the last four: the curated freelance reads of net.mjs and the project links built from them // x.com: only the profile link code gives the person, never fetched
  const files = [path.join(dir, 'jobs.mjs'), ...fs.readdirSync(path.join(dir, 'lib'), { recursive: true }).filter((f) => f.endsWith('.mjs') && !f.startsWith(path.join('vendor', 'fzstd'))).map((f) => path.join(dir, 'lib', f))];
  for (const f of files) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
      const host = m[1].toLowerCase();
      const ok = ALLOWED_HOSTS.includes(host) || docs.includes(host) || /greenhouse\.io$|lever\.co$|ashbyhq\.com$/.test(host);
      assert.ok(ok, `${path.basename(f)} names ${host}`);
    }
  }
});

test('careers URLs: every documented pattern gives the system and the token', () => {
  const cases = [
    ['https://boards.greenhouse.io/acme', 'greenhouse', 'acme', 'us'],
    ['https://job-boards.greenhouse.io/acme/jobs/123', 'greenhouse', 'acme', 'us'],
    ['https://job-boards.eu.greenhouse.io/acme', 'greenhouse', 'acme', 'eu'],
    ['https://boards.greenhouse.io/embed/job_app?for=acme&token=999', 'greenhouse', 'acme', 'us'],
    ['https://jobs.lever.co/acme', 'lever', 'acme', 'us'],
    ['https://jobs.lever.co/acme/0b0b0b0b-1111-2222-3333-444444444444/apply', 'lever', 'acme', 'us'],
    ['https://jobs.eu.lever.co/acme', 'lever', 'acme', 'eu'],
    ['https://jobs.ashbyhq.com/Acme', 'ashby', 'Acme', 'us'],
    ['https://jobs.ashbyhq.com/Acme/uuid-1/application', 'ashby', 'Acme', 'us'],
  ];
  for (const [url, ats, token, region] of cases) {
    const p = parseBoardUrl(url);
    assert.deepEqual([p.ats, p.token, p.region], [ats, token, region], url);
  }
  assert.equal(parseBoardUrl('https://www.example.com/careers'), null);
});

test('board text keeps the whole posting, however long: a deciding line in the middle of a long posting is kept', () => {
  // a usual posting, longer than the old 2,000-character cut, is kept whole: the check reads all of it
  const usual = `START ${'middle words '.repeat(400)}END`;
  assert.equal(normalizeLever([{ id: 'u', text: 'Usual', categories: {}, descriptionPlain: usual }], { token: 'acme', name: 'Acme', region: 'us' })[0].desc, usual);
  const intro = `START-OF-POSTING ${'intro words '.repeat(1000)}`;
  const reqs = `<li>${'requirement words '.repeat(600)}</li>`;
  const raw = [{ id: 'a-1', text: 'Backend Engineer', categories: { location: 'Toronto, ON', commitment: 'Full-time' }, descriptionPlain: intro, lists: [{ text: 'Requirements', content: reqs }], additionalPlain: 'Pay range $190K - $240K. Remote in Canada. END-OF-POSTING', workplaceType: 'onsite' }];
  const [j] = normalizeLever(raw, { token: 'acme', name: 'Acme', region: 'us' });
  assert.ok(j.desc.length > 22000, `kept ${j.desc.length}`);
  assert.ok(j.desc.includes('requirement words '.repeat(600).trim()), 'the requirements in the middle are kept whole');
  // Greenhouse: a 60,000-character posting with its deciding requirement in the middle, far past the old cut, is kept whole
  const middle = 'Requires an active security clearance.';
  const content = `<p>${'Build things. '.repeat(2000)}</p><p>${middle}</p><p>${'Benefits text. '.repeat(2000)}</p>`;
  const [g] = normalizeGreenhouse({ jobs: [{ id: 7, title: 'Engineer', company_name: 'Acme', location: { name: 'Berlin' }, content }] }, { token: 'acme', name: 'Acme', region: 'us' });
  assert.ok(g.desc.length > 55000 && g.desc.includes(middle), `kept ${g.desc.length}`);
  assert.ok(j.desc.startsWith('START-OF-POSTING'));
  assert.ok(j.desc.endsWith('END-OF-POSTING'));
  assert.match(j.desc, /Pay range \$190K - \$240K\. Remote in Canada\./, 'the end holds the pay and the place terms from additionalPlain');
  assert.match(j.desc, /requirement words/, 'the requirements from the lists are in the text');
  assert.equal(normalizeLever([{ id: 'b', text: 'Short', categories: {}, descriptionPlain: 'a short posting' }], { token: 'acme', name: 'Acme', region: 'us' })[0].desc, 'a short posting', 'a short text is kept whole');
});

test('the pay of a posting text is a salary or nothing: no funding sum, stipend or fee, and an hourly amount says so', () => {
  assert.equal(payOf('Backed by $40B in funding. We pay well: the base salary range is $150,000 - $180,000 USD.'), '$150,000 - $180,000 USD');
  assert.equal(payOf('Compensation: we pay a $40 home office stipend each month.'), null, 'a stipend is not the pay');
  assert.equal(payOf('Our pay process: we pay $0 for the application.'), null);
  assert.equal(payOf('We raised $500 M. Base pay is not listed.'), null);
  assert.equal(payOf('Hourly rate: $28 \u2014 $32 USD'), '$28 \u2014 $32 USD per hour');
  assert.equal(payOf('Salary: \u20ac205.000 \u2014 \u20ac265.000 EUR'), '\u20ac205.000 \u2014 \u20ac265.000 EUR');
  assert.equal(payOf('The salary range is $240,000 - $300,000.'), '$240,000 - $300,000');
});

test('a pay by the hour, day, week, two weeks or month keeps its period, so the review never reads it as yearly', () => {
  const gh = (text) => normalizeGreenhouse({ jobs: [{ id: 7, title: 'Engineer', company_name: 'Acme', location: { name: 'Toronto' }, content: `<p>${text}</p>` }] }, { token: 'acme', name: 'Acme', region: 'us' })[0].salary;
  // the pay of two audited Greenhouse postings (2026-12-05), by the hour and by the month
  const hourly = 'The base rate for this role is $85/hr. This range is posted in compliance with state and municipal law.';
  const monthly = 'Because the format of this role is flexible, compensation will be set based on role, duration, and experience. Expected range for part-time/contract roles is $5,000 - $20,000/month, full time $150,000 - $250,000/annual commensurate with experience.';
  assert.equal(gh(hourly), '$85 per hour');
  assert.equal(gh(monthly), '$5,000 - $20,000 per month; $150,000 - $250,000', 'both ranges of the pay line');
  assert.equal(gh('Base pay: $5,000 monthly.'), '$5,000 per month', 'the m of monthly is not millions');
  assert.equal(gh('Monthly salary: \u20ac5,000 - \u20ac6,000.'), '\u20ac5,000 - \u20ac6,000 per month', 'a pay word right before names it');
  assert.equal(gh('Pay range: $4,000 - $5,000 every two weeks.'), '$4,000 - $5,000 per two weeks');
  assert.equal(gh('Salary: $150,000 - $180,000 USD per year.'), '$150,000 - $180,000 USD', 'a pay by the year, as before');
});

test('Greenhouse pay comes from the pay box data, with the unit from its title; a placeholder or no box falls back to the text', () => {
  assert.match(boardApiUrl({ ats: 'greenhouse', token: 'acme' }), /[?&]pay_transparency=true\b/, 'the board read asks for the pay box');
  const text = '<p>Build things.</p><p>The base salary for this role is $150,000 - $190,000 USD.</p>';
  const job = (id, ranges) => ({ id, title: 'Engineer', content: text, location: { name: 'Remote' }, ...(ranges ? { pay_input_ranges: ranges } : {}) });
  const [annual, hourly, intern, placeholder, none] = normalizeGreenhouse({ jobs: [
    job(1, [{ title: 'Annual Salary:', min_cents: 32000000, max_cents: 40500000, currency_type: 'USD' }]),
    job(2, [{ title: 'Hourly Base Pay Range:', min_cents: 2696, max_cents: 2696, currency_type: 'USD' }]),
    job(3, [{ title: 'Internship', min_cents: 4600, max_cents: 4600, currency_type: 'USD' }]),
    job(4, [{ title: 'Annual Salary:', min_cents: 100, max_cents: 200, currency_type: 'USD' }]),
    job(5),
  ] }, { token: 'acme', name: 'Acme', region: 'us' });
  assert.equal(annual.salary, 'Annual Salary: 320000-405000 USD', 'the box wins over the text');
  assert.match(hourly.salary, /per hour/);
  assert.match(intern.salary, /per hour/, 'a box under 1,000 with no unit in its title is by the hour');
  assert.doesNotMatch(intern.salary, /46-46/, 'a box with one amount shows it once');
  assert.match(placeholder.salary, /\$150,000 - \$190,000/, 'a $1 to $2 yearly placeholder falls back to the text');
  assert.match(none.salary, /\$150,000 - \$190,000/, 'a job with no box falls back to the text');
});
