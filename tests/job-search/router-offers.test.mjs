import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tmpHome } from './helpers/env.mjs';

// A CLI that offers operations answers `{query}` with a free offer and no seller: the offered operation is read, run by the offer's id,
// and its result is read by the need's own reader. A CLI that answers with a spec goes as before. The shapes follow eververb-cli's
// operation offer, operation read and run envelope; every value is invented.
tmpHome();
const router = await import('../../skills/everjobs-start/scripts/lib/router.mjs');
const ing = await import('../../skills/everjobs-start/scripts/lib/ingest.mjs');
const store = await import('../../skills/everjobs-start/scripts/lib/store.mjs');
const money = await import('../../skills/everjobs-start/scripts/lib/money.mjs');
const { routeContacts, routeEvents, routeWarmPaths, readLinkedIn } = await import('../../skills/everjobs-start/scripts/lib/routed.mjs');
const FAKE = path.join(import.meta.dirname, 'helpers', 'fake-tenjin.mjs');

function fake(answers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
  const sf = path.join(dir, 'script.json');
  const lf = path.join(dir, 'log.jsonl');
  fs.writeFileSync(sf, JSON.stringify({ answers }));
  const bin = path.join(dir, 'eververb');
  fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${sf}" FAKE_LOG="${lf}" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  const calls = () => (fs.existsSync(lf) ? fs.readFileSync(lf, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.call).map((l) => l.call) : []);
  return { bin, calls };
}
const run = async (need, answers) => {
  const f = fake(answers);
  const [r] = await router.runRound([need], { client: new router.RouterClient({ bin: f.bin, timeouts: { ...router.TIMEOUTS, shutdown: 300, contentionRetry: 5 } }) });
  return { r, calls: f.calls() };
};

const OFFER_ID = '00000000-0000-4000-8000-00000000aa01';
const offer = (operation, input) => ({ status: 'offer', id: OFFER_ID, task: 'a task', operations: [{ operation, label: 'An operation', does: 'does it', price: '$0.01', input }], nextStep: 'Call request', cost: ['provider price 0 USD'] });
const read = (operation, properties, required) => ({ status: 'operation', operation, label: 'An operation', does: 'does it', input: { type: 'object', properties, required }, price: { expected: '$0.01', routingFee: '$0.0005', most: '$0.0115' } });
const receipt = (fee, state, amount) => ({ routingFee: { amount: fee, payee: 'EverVerb', paid: fee !== '$0' }, service: { state, ...(amount ? { amount } : {}), payee: '0x1111111111111111111111111111111111111111' } });
const ran = (operation, result, over = {}) => ({ status: 'fulfilled', operation, run: 'run-00000001', service: 'A service', receipt: receipt('$0.0005', 'paid', '$0.01'), cost: ['routing fee 0.0005 USD', 'service price 0.01 USD'], result: JSON.stringify(result), providerContentUntrusted: true, ...over });
const spec = (url, result) => [{ status: 'spec', id: OFFER_ID, __text: `Request: POST ${url}` }, { status: 'fulfilled', supplier: new URL(url).host, cost: ['provider price 0.01 USD'], result: JSON.stringify(result) }];

const PEOPLE = { kind: 'people_search', text: 'people search: Engineering Manager at Acme (https://acme.example)', fields: { jobKey: 'j1', website: 'https://acme.example', company: 'Acme', names: ['Acme'], titles: ['Engineering Manager'], city: '' }, query: null };
const LEADS = { success: true, total: 1, leads: [{ firstname: 'Ana', lastname: 'Example', profileUrl: 'https://www.linkedin.com/in/ana-example', lastJobTitle: 'Engineering Manager', lastCompanyName: 'Acme', lastCompanyWebsite: 'acme.example' }] };
const PEOPLE_READ = read('icypeas-find-people', { query: { type: 'object' }, pagination: { type: 'object' } }, ['query']);
const PEOPLE_OFFER = offer('icypeas-find-people', { query: '<filters>', pagination: {} });

const PROFILE = { kind: 'linkedin_profile', text: 'read the public LinkedIn profile at https://www.linkedin.com/in/ana-example', fields: { url: 'https://www.linkedin.com/in/ana-example' }, query: { url: 'https://www.linkedin.com/in/ana-example' } };
const PERSON = { output: { found: true, data: { firstName: 'Ana', lastName: 'Example', headline: 'Engineer', experience: [{ companyName: 'Acme', position: 'Engineer', startDate: '2022-01' }] } } };

const POSTS = { kind: 'event_posts_x', text: 'posts on X that mention a meetup by Acme', fields: { company: 'Acme', place: '', since: '2026-12-01' }, query: { company: 'Acme' } };
const TWEETS = { tweets: [{ url: 'https://x.example/ana/1', text: 'Acme meetup https://luma.com/acme-night', author: { username: 'ana' } }] };
const X_READ = read('x-post-search', { query: { type: 'string' }, cursor: { type: 'string' }, sort: { type: 'string', enum: ['latest', 'top'] } }, ['query']);

test('people search: an offer runs the offer lead with the listed fields; a spec answer goes as before', async () => {
  const { r, calls } = await run(PEOPLE, [PEOPLE_OFFER, PEOPLE_READ, ran('icypeas-find-people', LEADS)]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(calls[1], { operation: 'icypeas-find-people', id: OFFER_ID }, 'the free read, with no input');
  assert.deepEqual(Object.keys(calls[2]).sort(), ['id', 'input']);
  assert.deepEqual(calls[2].input.query.currentCompanyWebsite, { include: ['acme.example'] });
  assert.deepEqual(r.ingest.contacts.map((c) => c.name), ['Ana Example']);
  const old = await run(PEOPLE, spec('https://x402.orthogonal.com/icypeas/api/find-people', LEADS));
  assert.equal(old.r.ok, true, JSON.stringify(old.r));
  assert.equal(old.calls.length, 2, 'no operation read for a spec');
  assert.deepEqual(old.calls[1].input, calls[2].input);
  assert.equal(old.r.ingest.costCents, undefined);
});

test('profile read: an offer and a spec both give the resume text', async () => {
  const offered = await run(PROFILE, [offer('anyapi-linkedin-profile', { url: '<url>' }), read('anyapi-linkedin-profile', { url: { type: 'string' } }, ['url']), ran('anyapi-linkedin-profile', PERSON)]);
  assert.equal(offered.r.ok, true, JSON.stringify(offered.r));
  assert.deepEqual(offered.calls[2].input, { url: 'https://www.linkedin.com/in/ana-example' });
  assert.match(offered.r.ingest.text, /Engineer, Acme/);
  const old = await run(PROFILE, spec('https://api.getanyapi.com/v1/linkedin/profile', PERSON));
  assert.equal(old.r.ingest.text, offered.r.ingest.text);
});

test('X event posts: only the mapping whose fields the operation lists is sent', async () => {
  const offered = await run(POSTS, [offer('x-post-search', { query: '<terms>', sort: '<latest|top>' }), X_READ, ran('x-post-search', TWEETS)]);
  assert.equal(offered.r.ok, true, JSON.stringify(offered.r));
  assert.deepEqual(Object.keys(offered.calls[2].input).sort(), ['query', 'sort']);
  assert.deepEqual(offered.r.ingest.posts[0].links, ['https://luma.com/acme-night']);
  const other = await run(POSTS, [offer('x-post-search', {}), read('x-post-search', { query: { type: 'string' }, queryType: { type: 'string' } }, ['query']), ran('x-post-search', TWEETS)]);
  assert.deepEqual(Object.keys(other.calls[2].input).sort(), ['query', 'queryType']);
  const old = await run(POSTS, spec('https://glim.sh/api/v1/twitter/search', TWEETS));
  assert.deepEqual(old.r.ingest.posts, offered.r.ingest.posts);
});

test('an offered operation that the loop cannot fill is held before anything is paid', async () => {
  const { r, calls } = await run(PEOPLE, [offer('other-people', { handle: '<handle>' }), read('other-people', { handle: { type: 'string' } }, ['handle'])]);
  assert.equal(r.status, 'no_input');
  assert.equal(r.prePay, true);
  assert.equal(calls.length, 2);
});

test('a result the reader cannot read is held, with nothing guessed, and counts as paid', async () => {
  const { r, calls } = await run(PEOPLE, [PEOPLE_OFFER, PEOPLE_READ, ran('icypeas-find-people', { rows: [{ who: 'Ana' }] })]);
  assert.equal(r.status, 'parse_failure');
  assert.equal(r.ingest, undefined);
  assert.equal(r.prePay, undefined);
  assert.equal(calls.length, 3);
});

test('needs_approval on a routed run goes back and is never sent again', async () => {
  const { r, calls } = await run(PEOPLE, [PEOPLE_OFFER, PEOPLE_READ, { status: 'needs_approval', reason: 'One run costs more than your limit, so nothing was paid.', cost: ['provider price 0 USD'] }]);
  assert.deepEqual([r.status, r.needsApproval, r.unpaid], ['needs_approval', true, true]);
  assert.equal(calls.length, 3);
});

test('what was paid comes from the receipt: a paid fee with no service payment is not free, and a lost routing answer is not', async () => {
  const stop = await run(PEOPLE, [PEOPLE_OFFER, PEOPLE_READ, ran('icypeas-find-people', {}, { status: 'needs_input', receipt: receipt('$0.0005', 'not_paid'), cost: ['routing fee 0.0005 USD', 'service price 0 USD'], result: undefined })]);
  assert.deepEqual([stop.r.status, stop.r.unpaid], ['needs_input', false]);
  const free = await run(PEOPLE, [PEOPLE_OFFER, PEOPLE_READ, ran('icypeas-find-people', {}, { status: 'failed', receipt: receipt('$0', 'not_paid'), cost: ['routing fee 0 USD', 'service price 0 USD'], result: undefined })]);
  assert.equal(free.r.unpaid, true);
  const lost = await run(PEOPLE, [PEOPLE_OFFER, PEOPLE_READ, { status: 'native', reason: 'A routing payment went out, and this call ran out of time before its answer.', routingPaymentSent: true }]);
  assert.equal(lost.r.unpaid, false);
});

test('a run the CLI started by itself from the query is read as a paid run, and nothing else is sent', async () => {
  const { r, calls } = await run(POSTS, [ran('x-post-search', TWEETS)]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(calls.length, 1);
});

test('a lost reply to the text query, which may have run, is not marked safe to repeat; a lost free operation read is', async () => {
  const lose = async (script) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
    fs.writeFileSync(path.join(dir, 'script.json'), JSON.stringify(script));
    const bin = path.join(dir, 'eververb');
    fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${dir}/script.json" FAKE_LOG="${dir}/log.jsonl" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
    const client = new router.RouterClient({ bin, timeouts: { ...router.TIMEOUTS, query: 1500, run: 2000, shutdown: 300 } });
    const budgets = [];
    const request = client.request.bind(client);
    client.request = (args, ms) => { budgets.push(ms); return request(args, ms); };
    const [r] = await router.runRound([POSTS], { client });
    return { ...r, budgets };
  };
  const slow = await lose({ answers: [], hangOn: 0 });
  assert.deepEqual([slow.status, slow.prePay, slow.unpaid], ['timeout', undefined, false]);
  assert.deepEqual(slow.budgets, [2000], 'the time of a run, not of a lookup');
  const left = await lose({ answers: [], exitOn: 0 });
  assert.deepEqual([left.status, left.prePay, left.unpaid], ['reply_lost', undefined, false]);
  const freeRead = await lose({ answers: [offer('x-post-search', {})], hangOn: 1 });
  assert.deepEqual([freeRead.status, freeRead.prePay], ['timeout', true]);
});

test('the recorded cost of a routed run is what its receipt says was paid, not the estimate', async () => {
  const { r } = await run(PEOPLE, [PEOPLE_OFFER, PEOPLE_READ, ran('icypeas-find-people', LEADS)]);
  assert.equal(r.ingest.costCents, 1.05);
  store.updateState((s) => { Object.assign(s, store.emptyState()); s.jobs.j1 = { key: 'j1', company: 'Acme', title: 'Engineer', status: 'shortlisted' }; });
  await ing.ingest({ obj: r.ingest, state: store.loadState(), profile: {}, overlay: { rules: [], lessons: [] }, fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
  assert.deepEqual(store.loadState().paidCalls.map((c) => [c.need, c.cents]), [['people_search', 1.05]]);
});

test('a charge the receipt confirms is recorded once, also when the search is held', async () => {
  const spent = async (answer) => {
    store.updateState((s) => {
      Object.assign(s, store.emptyState());
      s.jobs.j1 = { key: 'j1', company: 'Acme', title: 'Engineer', status: 'shortlisted', contactTitles: ['Engineering Manager'], employerWebsite: 'https://acme.example' };
      s.contactsRequested = ['j1'];
    });
    const f = fake([PEOPLE_OFFER, PEOPLE_READ, answer]);
    const client = new router.RouterClient({ bin: f.bin, timeouts: { ...router.TIMEOUTS, shutdown: 300 } });
    await routeContacts({ keys: ['j1'], profile: {}, client, fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
    return store.loadState().paidCalls.map((c) => [c.need, c.cents, c.n]);
  };
  const stopped = (fee) => ran('icypeas-find-people', {}, { status: 'needs_input', receipt: receipt(fee, 'not_paid'), result: undefined });
  assert.deepEqual(await spent(ran('icypeas-find-people', LEADS)), [['people_search', 1.05, 1]], 'a usable result counts once');
  assert.deepEqual(await spent(ran('icypeas-find-people', { rows: [{ who: 'Ana' }] })), [['people_search', 1.05, 1]], 'a result that cannot be read');
  assert.deepEqual(await spent(stopped('$0.0005')), [['people_search', 0.05, 1]], 'the fee alone');
  assert.deepEqual(await spent(stopped('$0')), [], 'a confirmed zero');
  assert.deepEqual(await spent({ status: 'native', reason: 'ran out of time', routingPaymentSent: true }), [], 'no receipt: the amount is unknown');
});

const BUSY = { status: 'native', reason: 'The fee could not be paid in time (another routing payment was in progress). Nothing was routed and no service was paid.' };

test('a CLI that stays busy and paid nothing leaves the job for the next round, which finds the contact', async () => {
  // The answer can come to the query or to the run. Either is asked three times in the round.
  for (const [first, asked] of [[[PEOPLE_OFFER, PEOPLE_READ, BUSY, BUSY, BUSY], 5], [[BUSY, BUSY, BUSY], 3]]) {
    reset({ contactTitles: ['Engineering Manager'] });
    store.updateState((s) => { s.contactsRequested = ['j1']; });
    const round = async (answers) => {
      const f = fake(answers);
      const client = new router.RouterClient({ bin: f.bin, timeouts: { ...router.TIMEOUTS, shutdown: 300, contentionRetry: 5 } });
      await routeContacts({ keys: ['j1'], profile: {}, client, fetch: noPage });
      return { calls: f.calls().length, contacts: (store.loadState().contacts.j1 || []).map((c) => c.name) };
    };
    assert.deepEqual(await round(first), { calls: asked, contacts: [] });
    assert.deepEqual(await round([PEOPLE_OFFER, PEOPLE_READ, ran('icypeas-find-people', LEADS)]), { calls: 3, contacts: ['Ana Example'] });
  }
});

test('a run is sent again only when the CLI says it was busy and nothing shows that a payment was or may have been made', async () => {
  const sends = async (answer, extra = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faketenjin-'));
    fs.writeFileSync(path.join(dir, 'script.json'), JSON.stringify({ answers: [PEOPLE_OFFER, PEOPLE_READ, answer, ran('icypeas-find-people', LEADS)], ...extra }));
    const bin = path.join(dir, 'eververb');
    fs.writeFileSync(bin, `#!/bin/sh\nFAKE_SCRIPT="${dir}/script.json" FAKE_LOG="${dir}/log.jsonl" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
    await router.runRound([PEOPLE], { client: new router.RouterClient({ bin, timeouts: { ...router.TIMEOUTS, run: 1500, shutdown: 300, contentionRetry: 5 } }) });
    return fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').split('\n').filter((l) => l.includes('"input"')).length;
  };
  assert.equal(await sends(BUSY), 2, 'busy, then the answer');
  const once = {
    'a low balance': { status: 'native', reason: 'EverVerb could not pay the routing fee (the wallet balance is too low). Free routing still works. Nothing was routed and no service was paid.' },
    'a payment that may have left': { status: 'native', reason: 'A routing payment may have gone out and no answer came back; no service was paid.', routingPaymentSent: true },
    'marked as sent': { ...BUSY, routingPaymentSent: true },
    'a settlement that is unknown': { ...BUSY, settlement: 'unknown' },
    'a settlement hash': { ...BUSY, settlementTxHash: '0x1' },
    'a receipt with a fee': { ...BUSY, receipt: receipt('$0.0005', 'not_paid') },
    'a receipt with a service payment': { ...BUSY, receipt: receipt('$0', 'paid', '$0.01') },
    'a failed run': { ...BUSY, status: 'failed' },
  };
  for (const [name, answer] of Object.entries(once)) assert.equal(await sends(answer), 1, name);
  assert.equal(await sends(BUSY, { hangOn: 2 }), 1, 'a lost reply');
  assert.equal(await sends(BUSY, { exitOn: 2 }), 1, 'a CLI that left');
});

// The profile read, the "also worked at" searches and the X event posts hand their result to no ingestion step.
const byArgs = () => {
  const ops = { people: [PEOPLE_OFFER, PEOPLE_READ, ran('icypeas-find-people', LEADS)], 'read the': [offer('anyapi-linkedin-profile', {}), read('anyapi-linkedin-profile', { url: { type: 'string' } }, ['url']), ran('anyapi-linkedin-profile', PERSON)], posts: [offer('x-post-search', {}), X_READ, ran('x-post-search', TWEETS)] };
  let now = null;
  return { timeouts: router.TIMEOUTS, async start() {}, async close() {}, async request(args) {
    if (args.tool) return { status: 'native' };
    if (args.query) now = ops[/profile at/.test(args.query) ? 'read the' : /posts on X/i.test(args.query) ? 'posts' : 'people'];
    return now[args.query ? 0 : args.operation ? 1 : 2];
  } };
};
const reset = (job = {}) => store.updateState((s) => {
  Object.assign(s, store.emptyState());
  s.jobs.j1 = { key: 'j1', company: 'Acme', title: 'Engineer', status: 'shortlisted', employerPosting: { url: 'https://acme.example/jobs/1' }, employerWebsite: 'https://acme.example', ...job };
});
const recorded = () => store.loadState().paidCalls.map((c) => [c.need, c.cents, c.n]);
const noPage = async () => ({ ok: false, status: 404, headers: new Headers(), json: async () => ({}), text: async () => '' });

test('a usable profile read is counted at what its receipt says was paid', async () => {
  reset();
  assert.equal((await readLinkedIn({ url: 'https://www.linkedin.com/in/ana-example', client: byArgs() })).ok, true);
  assert.deepEqual(recorded(), [['linkedin_profile', 1.05, 1]]);
});

test('the "also worked at" searches count each usable people search and profile read once', async () => {
  reset();
  store.updateState((s) => { s.companySizes = { beta: { name: 'Beta', employees: 5000, small: false, at: new Date().toISOString() } }; });
  await routeWarmPaths({ profile: { resumeHistory: [{ company: 'Beta' }] }, client: byArgs() });
  assert.deepEqual(recorded(), [['people_search', 1.05, 1], ['linkedin_profile', 1.05, 1]]);
});

test('a usable X event-post search is counted at what its receipt says was paid', async () => {
  reset();
  await routeEvents({ profile: { events: true }, overlay: { rules: [], lessons: [] }, client: byArgs(), fetch: noPage, sleep: async () => {} });
  assert.deepEqual(recorded(), [['event_posts_x', 1.05, 1]]);
});

// One busy answer to the run, then normal ones. `times` is how many runs of the X search or the profile read get it.
const busyRuns = (times) => {
  const client = byArgs();
  const request = client.request.bind(client);
  let left = times;
  return { ...client, timeouts: { ...router.TIMEOUTS, contentionRetry: 5 }, async request(args) {
    const answer = await request(args);
    return args.input && left-- > 0 ? BUSY : answer;
  } };
};

test('one busy answer to the run does not lose the X event posts', async () => {
  reset();
  await routeEvents({ profile: { events: true }, overlay: { rules: [], lessons: [] }, client: busyRuns(1), fetch: noPage, sleep: async () => {} });
  assert.deepEqual(recorded(), [['event_posts_x', 1.05, 1]]);
});

test('one busy answer to the run does not lose the profile read', async () => {
  reset();
  const r = await readLinkedIn({ url: 'https://www.linkedin.com/in/ana-example', client: busyRuns(1) });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('an event search that paid nothing because the CLI stayed busy is not marked done', async () => {
  reset();
  const events = (client) => routeEvents({ profile: { events: true }, overlay: { rules: [], lessons: [] }, client, fetch: noPage, sleep: async () => {} });
  await events(busyRuns(3));
  assert.equal(store.loadState().events?.lastRouteAt, undefined);
  await events(byArgs());
  assert.ok(store.loadState().events.lastRouteAt);
});

// A routing top-up that has not landed: the CLI marks its answer `topUpPending`, and the top-up may itself have been sent.
const PENDING = { status: 'native', reason: 'a routing top-up is not in yet', topUpPending: true };
const PENDING_SENT = { ...PENDING, routingPaymentSent: true };

test('a search held for a pending top-up leaves the job for the next round, with no second try', async () => {
  // The answer can come to the query or to the run.
  for (const [first, asked] of [[[PENDING], 1], [[PENDING_SENT], 1], [[PEOPLE_OFFER, PEOPLE_READ, PENDING], 3], [[PEOPLE_OFFER, PEOPLE_READ, PENDING_SENT], 3]]) {
    reset({ contactTitles: ['Engineering Manager'] });
    store.updateState((s) => { s.contactsRequested = ['j1']; });
    const round = async (answers) => {
      const f = fake(answers);
      const client = new router.RouterClient({ bin: f.bin, timeouts: { ...router.TIMEOUTS, shutdown: 300, contentionRetry: 5 } });
      await routeContacts({ keys: ['j1'], profile: {}, client, fetch: noPage });
      return { calls: f.calls().length, contacts: (store.loadState().contacts.j1 || []).map((c) => c.name) };
    };
    assert.deepEqual(await round(first), { calls: asked, contacts: [] });
    assert.deepEqual(await round([PEOPLE_OFFER, PEOPLE_READ, ran('icypeas-find-people', LEADS)]), { calls: 3, contacts: ['Ana Example'] });
  }
});

test('an event search held for a pending top-up is not marked done', async () => {
  const events = (client) => routeEvents({ profile: { events: true }, overlay: { rules: [], lessons: [] }, client, fetch: noPage, sleep: async () => {} });
  for (const answer of [PENDING, PENDING_SENT]) {
    reset();
    const client = byArgs();
    const request = client.request.bind(client);
    await events({ ...client, async request(args) { const a = await request(args); return args.input ? answer : a; } });
    assert.equal(store.loadState().events?.lastRouteAt, undefined);
    await events(byArgs());
    assert.ok(store.loadState().events.lastRouteAt);
  }
});
