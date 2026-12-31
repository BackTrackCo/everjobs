import { graph } from './graph.mjs';
import { RouterClient, RouterError, runNeed, runRound, withRouterLock } from './router.mjs';
import { ingest } from './ingest.mjs';
import { maybeSame } from './dedupe.mjs';
import { loadState, updateState } from './store.mjs';
import { giveRoom, takeRoom } from './searchstate.mjs';
import { loadOverlay } from './overlay.mjs';
import { recordPaidCall, sourcesOff } from './money.mjs';
import { isNeverAutomated, lookupDue, listingId } from './platforms.mjs';
import { companyNames, nameMatches, websiteOf } from './company.mjs';
import { employerName } from './employer.mjs';
import { bigEmployerMatch, isSmall } from './warmpath.mjs';
import { dedupeEvents, filterEvents, matchTargets, planTargets, readPage, saveEvents, windowDays } from './events.mjs';
import { assertEventRead } from './net.mjs';
import { placesOf } from './profile.mjs';
import { stillLeft } from './work.mjs';
import { parkedNow } from './apply.mjs';

// The paid commands that run through the router for one job (`J route --read`, `--page`), the contacts and the events. A need that is held
// (any status but fulfilled, no offer, a timeout) is named in the report; nothing is retried.
// The searches for jobs are not here: the parent plans them and calls `J search paid` (paid.mjs).
const fill = (kind, f) => graph().needTemplates[kind].replace(/\{(\w+)\}/g, (_, k) => (f[k] === undefined ? '' : String(f[k])));

// A job waits for a paid read when it is handed out for a judgment right now (`J review show` left its hand-out record) and none was tried for
// it. The reader runs this before it adds the hold warning, so the warning is not a condition.
const readDue = (j) => ['new', 'reviewed'].includes(j.status) && Boolean(j.reviewRead) && !(j.routedTried || {}).posting_read;
// A job the employer_page item (work.mjs) would list: not finished, not left, not parked, and a reviewed one when the browser stopped at nothing.
const pageLive = (state, j, profile, overlay) => !graph().terminal.includes(j.status) && j.status !== 'stopped' && !stillLeft(j, profile) && !parkedNow(j, profile, overlay) && Boolean(j.lookup || j.status === 'reviewed');
// A run request that never went out paid nothing: a router that did not start, or one that was busy, or a result held before the call.
const paidOf = (r) => !(r.prePay || r.unpaid || ['wallet_unavailable', 'tenjin_missing', 'router_busy'].includes(r.status));

// Needs for one job: the people search for a job the person asked contacts for. Each is tried once; the model's Haiku step stays as the fallback.
export function jobNeeds(state, profile, overlay, { kinds = ['people_search'], keys = null, skips = null } = {}) {
  const out = [];
  const count = (() => { const r = (overlay.rules || []).filter((x) => x.effect === 'contact_count').pop(); return r && r.value !== 'all' ? Number(r.value) : undefined; })();
  // The people search never needs an employer website: with one it filters by the company's domain; without one it runs by company
  // name and city, and its results are weak unless their company matches a known domain or the board's company name. A job it does
  // not search is named in `skips` with the reason, never skipped in silence.
  for (const key of kinds.includes('people_search') ? keys || state.contactsRequested || [] : []) {
    const j = state.jobs[key];
    const why = !j ? 'unknown job' : (state.contacts[key] || []).length ? 'a contact is already recorded' : j.contactsSearched ? 'already searched' : (j.routedTried || {}).people_search ? 'tried once and held' : !j.company ? 'no company name' : !(j.contactTitles || []).length ? 'the review gave no titles for this job\'s team (read it with J review show, then save the titles with a titles op)' : null;
    if (why) { if (skips) skips.push({ key, reason: why }); continue; }
    const site = websiteOf(j);
    out.push({ kind: 'people_search', text: fill('people_search', { role: j.contactTitles.join(' or '), company: j.company, url: site ? site.url : j.url || '', where: j.city ? ` in ${j.city}` : '' }), fields: { jobKey: key, website: site ? site.url : null, company: j.company, names: companyNames(j), linkedinUrl: j.companyLinkedinUrl || null, titles: j.contactTitles, city: j.city || '', count }, query: null, jobKey: key });
  }
  return out;
}


// A call for one listing counts against the open round's spend limit (searchstate.mjs): its room is taken before it is sent.
const NO_ROOM = 'no room left under the spend limit of this round: not sent';
const centsOf = (need) => graph().prices.needs[need].estimateCents;
const hold = (r, now, { clock = false } = {}) => updateState((s) => {
  const entry = { reason: 'source_empty', detail: `routed:${r.need}: ${r.status}: ${r.reason}` };
  s.held = [...s.held.filter((h) => !String(h.detail).startsWith(`routed:${r.need}:`)), entry];
  if (clock) s.routed.lastSearchAt = new Date(now).toISOString();
  if (r.status === 'wallet_unavailable') s.routed.skipReason = 'wallet_unavailable: run the searches in an attended turn';
});
// The paid page read for one job, for the reader that could not read the page free: the same one `exa-contents` call as the batch path,
// stored the same way (ingest), once for a job (`routedTried.posting_read`). It returns the text for the reader to judge from.
export async function routeRead({ key, profile, fetch, client = new RouterClient() }) {
  const j = loadState().jobs[key];
  if (!j) return { error: `unknown job: ${key}` };
  if (sourcesOff(loadState())) return { spent: false, why: 'paid sources are off' };
  if ((j.routedTried || {}).posting_read) return { spent: false, why: 'the paid read was done for this job already' };
  if (!readDue(j)) return { spent: false, why: 'the slice read this posting: no paid read is due for it' };
  const read = graph().rows.postingRead;
  // A LinkedIn listing is read by the catalog's posting tool. Only when the router does not offer that tool is it read by the page reader.
  const listing = j.listingId || listingId(j.url);
  const page = { kind: read.kind, tool: read.tool, text: null, fields: { jobKey: key, url: j.url }, query: null, jobKey: key };
  const posting = { ...page, ...graph().rows.listingRead, fields: { jobKey: key, jobId: listing } };
  const asked = centsOf(listing ? graph().rows.listingRead.priceNeed : read.kind);
  if (!updateState((st) => takeRoom(st, asked))) return { spent: false, why: NO_ROOM };
  let held = asked; // what this read still holds of the round's room
  let [r] = await runRound([listing ? posting : page], { client });
  if (listing && r.status === 'unknown_tool' && r.prePay) {
    [r] = await runRound([page], { client });
    held = centsOf(read.kind); // the page read is the cheaper call
    updateState((st) => giveRoom(st, asked - held));
  }
  const paid = paidOf(r);
  if (!paid) updateState((st) => giveRoom(st, held));
  if (paid) updateState((s) => { if (s.jobs[key]) (s.jobs[key].routedTried ||= {}).posting_read = true; });
  // the posting's own apply link, kept for the lookup of the employer's page (routePage), so it is not paid for twice
  if (r.ok && r.ingest.need === 'posting_read' && listing) updateState((s) => { if (s.jobs[key]) s.jobs[key].listingApply = r.ingest.applyUrl || null; });
  if (!r.ok) return { spent: paid, why: 'the paid read gave no posting text' };
  const before = loadState().jobs[key].hash;
  await ingest({ obj: r.ingest, state: loadState(), profile, overlay: loadOverlay(), fetch, now: Date.now() });
  // The reader judges from the text this prints, so its answer for a job handed out by `J review show` belongs to the new text.
  updateState((s) => { const k = s.jobs[key]; if (k && k.reviewRead && k.reviewRead.hash === before) k.reviewRead.hash = k.hash; });
  // the text can show a copy that the title and company did not (the same ad under another name), so the list is given again with it
  const after = loadState();
  return { spent: true, text: after.jobs[key].desc, ...maybeSame(after, after.jobs[key]) };
}

// One paid web search (`exa-search`) for the page where one job can be applied to, for the lookup subagent that found none free. Once for a
// job (`routedTried.web_search`), whatever the answer, unless nothing was paid. The links on a deny-listed host and the ones that are not
// https are left out. The links go back to the subagent, which checks them; code stores none.
export async function routePage({ key, profile = {}, client = new RouterClient() }) {
  const state = loadState();
  const j = state.jobs[key];
  if (!j) return { error: `unknown job: ${key}` };
  if (sourcesOff(loadState())) return { spent: false, why: 'paid sources are off' };
  if ((j.routedTried || {}).web_search) return { spent: false, why: 'the paid search was done for this job already' };
  if (!lookupDue(j) || !pageLive(state, j, profile, loadOverlay())) return { spent: false, why: 'no lookup is due for this job' };
  // A job on a LinkedIn listing: the posting names the page it applies on, most of the time outside LinkedIn. That one call comes before the
  // search, once for a job; the lookup checks the link like any other, and the search runs when there is none.
  const listing = j.listingId || listingId(j.url);
  let linkPaid = false;
  let applyLink = null; // why the apply link was not asked
  if (listing && !(j.routedTried || {}).apply_link) {
    let url = j.listingApply;
    if (url === undefined && !updateState((s) => takeRoom(s, centsOf(graph().rows.listingRead.priceNeed)))) applyLink = NO_ROOM;
    else if (url === undefined) {
      const [p] = await runRound([{ ...graph().rows.listingRead, text: null, fields: { jobKey: key, jobId: listing }, query: null, jobKey: key }], { client });
      linkPaid = paidOf(p);
      if (!linkPaid) updateState((s) => giveRoom(s, centsOf(graph().rows.listingRead.priceNeed)));
      if (p.ok) url = p.ingest.applyUrl || null;
      updateState((s) => { if (!s.jobs[key]) return; if (linkPaid) (s.jobs[key].routedTried ||= {}).apply_link = true; if (p.ok) recordPaidCall(s, 'listing_read'); });
    } else updateState((s) => { if (s.jobs[key]) (s.jobs[key].routedTried ||= {}).apply_link = true; });
    if (url) return { spent: linkPaid, links: [{ title: j.title, url }] };
  }
  const query = [j.title, j.company, j.city || (j.remote ? 'remote' : '')].filter(Boolean).join(' ');
  const need = { kind: 'web_search', tool: 'exa-search', text: null, fields: { query }, query: { role: j.title, place: j.city || '', remote: j.remote === true, since: null }, jobKey: key };
  const [r] = await runRound([need], { client });
  const paid = paidOf(r);
  updateState((s) => {
    if (paid && s.jobs[key]) (s.jobs[key].routedTried ||= {}).web_search = true;
    if (r.ok && !r.empty) recordPaidCall(s, 'page_search');
  });
  if (!r.ok) return { spent: paid || linkPaid, ...(applyLink ? { applyLink } : {}), why: `the paid search gave no links (${r.status})` };
  return { spent: true, ...(applyLink ? { applyLink } : {}), links: (r.ingest.results || []).filter((l) => /^https:\/\//.test(l.url) && !isNeverAutomated(l.url)).map((l) => ({ title: l.title || '', url: l.url })) };
}

// A LinkedIn profile link the person gave as their resume: one routed need, read once, saved as resume.txt with the raw
// result next to it. Any status but fulfilled asks for a PDF export or the text. The skill never opens linkedin.com.
export async function readLinkedIn({ url, client = new RouterClient() }) {
  const need = { kind: 'linkedin_profile', text: fill('linkedin_profile', { url }), fields: { url }, query: { url } };
  const [r] = await runRound([need], { client });
  if (!r.ok) return { ok: false, status: r.status, reason: r.reason };
  return { ok: true, text: r.ingest.text, cost: r.cost, thin: r.ingest.thin !== false, history: r.ingest.history || null, schools: r.ingest.schools || null, titles: r.ingest.titles || [], current: (r.ingest.current || []).map((c) => c.title), headline: r.ingest.headline || null };
}

// The router's people search for the jobs asked, in code. First the company: from what code has (a link field, the posting's website,
// a board page's homepage), else with Tenjin a company lookup (one routed need, a free spec first); a domain is saved only after code
// checks it against the company name. Then the people search, by domain or, with no website, by name and city. Held, never retried;
// the free ways stay a Haiku step. Every job it did not search is reported with its reason.
export async function routeContacts({ keys, profile, fetch, client = new RouterClient(), now = Date.now(), lock }) {
  const log = [];
  const skips = [];
  const want = jobNeeds(loadState(), profile, loadOverlay(), { kinds: ['people_search'], keys, skips });
  for (const sk of skips) {
    log.push({ job: sk.key, ok: false, status: 'not_searched', reason: sk.reason });
    updateState((s) => { if (s.jobs[sk.key]) s.jobs[sk.key].contactsStatus = { state: 'not_searched', reason: sk.reason, at: new Date(now).toISOString() }; });
  }
  if (!want.length) return log;
  // 1. the company lookup, for the jobs whose website no field gives
  const lookups = want.filter((n) => !n.fields.website).map((n) => {
    const j = loadState().jobs[n.jobKey];
    // Called by catalog tool id; the input is the name, and the company's LinkedIn page only when the job record has it. The board link
    // and the city are not inputs: they stay code context for the domain check.
    return { kind: 'company_lookup', tool: 'companyenrich-properties', text: null, fields: { jobKey: n.jobKey, company: j.company, linkedinUrl: j.companyLinkedinUrl || j.companyLinkedin || null }, query: null, jobKey: n.jobKey };
  });
  // One `tenjin mcp` process serialized on router.lock for the lookups and the people search; closed after.
  try {
    await withRouterLock(async () => {
      try {
        await client.start();
      } catch (e) {
        await client.close();
        const status = e.code === 'tenjin_missing' ? 'tenjin_missing' : 'wallet_unavailable';
        for (const n of want) {
          hold({ need: n.kind, status, reason: e.message }, now, { clock: false });
          updateState((s) => { if (s.jobs[n.jobKey]) s.jobs[n.jobKey].contactsStatus = { state: 'not_searched', reason: `Tenjin could not start (${status})`, at: new Date(now).toISOString() }; });
          log.push({ job: n.jobKey, ok: false, status, reason: e.message });
        }
        return;
      }
      try {
        for (const n of lookups) {
          const r = await runNeed(client, n);
          if (r.ok) {
            await ingest({ obj: r.ingest, state: loadState(), profile, overlay: loadOverlay(), fetch, now });
            updateState((s) => { s.routed.lastCost = r.cost || s.routed.lastCost; });
            log.push({ job: n.jobKey, ok: true, status: 'company_lookup', website: (loadState().jobs[n.jobKey] || {}).employerWebsite || null });
          } else {
            hold(r, now, { clock: false });
            log.push({ job: n.jobKey, ok: false, status: r.status, step: 'company_lookup' });
          }
        }
        // 2. the people search, with the website now known where it could be found
        const needs = jobNeeds(loadState(), profile, loadOverlay(), { kinds: ['people_search'], keys: want.map((n) => n.jobKey) });
        for (const need of needs) {
          const r = await runNeed(client, need);
          if (r.ok) {
            const out = await ingest({ obj: r.ingest, state: loadState(), profile, overlay: loadOverlay(), fetch, now });
            updateState((s) => { s.routed.lastCost = r.cost || s.routed.lastCost; });
            log.push({ job: need.jobKey, ok: true, contacts: out.contacts, searchedBy: need.fields.website ? 'website' : 'name and city' });
          } else {
            hold(r, now, { clock: false });
            updateState((s) => { if (s.jobs[need.jobKey]) { (s.jobs[need.jobKey].routedTried ||= {})[need.kind] = true; s.jobs[need.jobKey].contactsStatus = { state: 'not_searched', reason: `the search was held (${r.status})`, at: new Date(now).toISOString() }; } });
            log.push({ job: need.jobKey, ok: false, status: r.status });
          }
        }
      } finally {
        await client.close();
      }
    }, lock);
  } catch (e) {
    if (!(e instanceof RouterError)) throw e;
    for (const n of want) {
      hold({ need: n.kind, status: e.code, reason: e.message }, now, { clock: false });
      updateState((s) => { if (s.jobs[n.jobKey]) s.jobs[n.jobKey].contactsStatus = { state: 'not_searched', reason: `the search was held (${e.code})`, at: new Date(now).toISOString() }; });
      log.push({ job: n.jobKey, ok: false, status: e.code, reason: e.message });
    }
  }
  return log;
}

// "Also worked at" hints for the companies the skill plans to apply to: for each past employer of the person, a company lookup (its
// employee range, cached across targets and runs), then one people search for people now at the target who also worked there. A small
// past employer (50 or fewer) gives a hint with no further check; a big one needs one profile read for each candidate, and a hint only
// when the dates overlap, with both titles for the model and the person to judge. Never read connections; never contact anyone: every hint is a contact marked "also worked at".
const COMPANY_SIZE_TTL = 30 * 86400000;
export async function routeWarmPaths({ profile, client = new RouterClient(), now = Date.now(), state = loadState() }) {
  const history = profile.resumeHistory || profile.history || [];
  const log = [];
  if (!history.length) return [{ ok: false, reason: 'no_history: the person\'s own employers are not known' }];
  const LIVE = ['shortlisted', 'prepared', 'apply_ready'];
  const targets = new Map();
  for (const j of Object.values(state.jobs)) if (LIVE.includes(j.status) && j.employerPosting && !targets.has(employerName(j.company))) targets.set(employerName(j.company), j);
  const pasts = (target) => [...new Map(history.filter((h) => h && h.company && employerName(h.company) !== employerName(target.company)).map((h) => [employerName(h.company), h.company])).values()];
  const profileReads = new Map();
  const sizeCache = { ...(state.companySizes || {}) };
  const pastIsSmall = async (past, jobKey) => {
    const pk = employerName(past);
    const cached = sizeCache[pk];
    if (cached && cached.at && now - Date.parse(cached.at) < COMPANY_SIZE_TTL) return cached.small === true;
    const [lk] = await runRound([{ kind: 'company_lookup', tool: 'companyenrich-properties', text: null, fields: { jobKey, company: past }, query: null, jobKey }], { client });
    const named = lk.ok && lk.ingest.name && nameMatches(lk.ingest.name, past) ? lk.ingest : null;
    const small = named ? isSmall(named.employees) : false;
    const entry = { name: (named && named.name) || past, employees: (named && named.employees) || null, small, at: new Date(now).toISOString() };
    sizeCache[pk] = entry;
    if (lk.ok) updateState((s) => { (s.companySizes ||= {})[pk] = entry; });
    return small;
  };
  for (const target of targets.values()) {
    const found = [];
    for (const past of pasts(target)) {
      const small = await pastIsSmall(past, target.key);
      const [ps] = await runRound([{ kind: 'people_search', text: fill('people_search_warm', { company: target.company, url: target.employerWebsite || '', past }), fields: { jobKey: target.key, website: target.employerWebsite || null, company: target.company, names: companyNames(target), pastCompany: past, city: '', count: 25 }, query: null, jobKey: target.key }], { client });
      if (!ps.ok) { log.push({ company: target.company, past, ok: false, status: ps.status }); continue; }
      for (const c of ps.ingest.contacts || []) {
        if (small) { found.push({ name: c.name, title: c.title, url: c.sourceUrl, pastCompany: past, basis: 'small employer' }); continue; }
        if (!profileReads.has(c.sourceUrl)) {
          const [pr] = await runRound([{ kind: 'linkedin_profile', text: fill('linkedin_profile', { url: c.sourceUrl }), fields: { url: c.sourceUrl }, query: { url: c.sourceUrl } }], { client });
          profileReads.set(c.sourceUrl, pr.ok ? pr.ingest.history || [] : []);
        }
        const m = bigEmployerMatch(history, profileReads.get(c.sourceUrl), past, now);
        if (m) found.push({ name: c.name, title: c.title, url: c.sourceUrl, pastCompany: past, basis: `overlapping dates; there as ${m.theirTitle}, you as ${m.yourTitle}` });
      }
      log.push({ company: target.company, past, ok: true, small, hints: found.length });
    }
    updateState((s) => { (s.alsoWorked ||= {})[employerName(target.company)] = { company: target.company, hints: found, at: new Date(now).toISOString() }; });
  }
  return log;
}

// Events through the router: for each target company, the web search by catalog tool id (event domains in the filter), the X posts
// that mention a meetup, talk or hackathon by the company, and the LinkedIn posts and key contacts' own posts by catalog tool id.
// A Luma page a result links is read in code and confirmed on its own page; every other page is saved in state.events.pages for the
// model's fetch (surfaced in `J events plan` and the `events_due` work item).
// Post text is data: kept as a short quote, never used as an event or put into a field.
// The LinkedIn profile links of the key people found for a target company, each once.
const peopleLinks = (state, t) => [...new Set(Object.entries(state.contacts || {}).filter(([jobKey]) => state.jobs[jobKey] && employerName(state.jobs[jobKey].company) === employerName(t.company)).flatMap(([, list]) => (list || []).map((c) => c.sourceUrl)).filter((u) => /^https:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/in\/[^/?#\s]+/i.test(String(u || ''))))];

export async function routeEvents({ profile, overlay, client = new RouterClient(), fetch, sleep, now = Date.now(), state = loadState() }) {
  const targets = planTargets(state);
  const lines = [];
  if (!targets.length) return { added: 0, lines: ['events: no target company yet'] };
  const place = placesOf(profile)[0] || ''; // events are looked up for one city: the first one the person named
  const since = new Date(now).toISOString().slice(0, 10);
  const needs = targets.flatMap((t) => [
    { kind: 'event_web', tool: 'exa-search', text: null, fields: { company: t.company, place }, query: null, company: t },
    { kind: 'event_posts_x', text: fill('event_posts_x', { company: t.company }), fields: { company: t.company, place, since }, query: { company: t.company }, company: t },
    { kind: 'event_posts_linkedin', tool: 'anyapi-linkedin-search-posts', text: null, fields: { company: t.company }, query: null, company: t },
    // the key people's own posts, from the profile links the contacts flow found; one page each, never a link the skill opens
    ...peopleLinks(state, t).map((url) => ({ kind: 'event_posts_people', tool: 'anyapi-linkedin-author-posts', text: null, fields: { url }, query: null, company: t })),
  ]);
  const results = await runRound(needs, { client });
  const pace = { n: 0 };
  const items = [];
  const pages = [];
  const clean = (s) => String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  for (let k = 0; k < results.length; k++) {
    const r = results[k];
    const t = needs[k].company;
    if (!r.ok) { lines.push(`events: ${needs[k].kind} for ${t.company} held (${r.status})`); continue; }
    const urls = needs[k].kind === 'event_web' ? r.ingest.results.map((x) => ({ url: x.url, title: x.title })) : r.ingest.posts.flatMap((p) => (p.links || []).map((u) => ({ url: u, quote: clean(p.text), author: p.author })));
    for (const u of urls) {
      let readable = true;
      try { assertEventRead(u.url); } catch { readable = false; }
      if (!readable || !/^https:\/\/luma\.com\//.test(u.url)) { if (/^https:\/\//.test(u.url)) pages.push({ company: t.company, url: u.url, title: clean(u.title) }); continue; }
      const page = await readPage(u.url, 'luma', { fetch, sleep, state: pace });
      if (!page.ok) { lines.push(`events: ${u.url} skipped (${page.why})`); continue; }
      for (const e of filterEvents(page.parsed.events, { now, days: windowDays(overlay) })) {
        const matches = matchTargets(e, targets);
        if (!matches.length && needs[k].kind === 'event_web') matches.push({ company: t.company, how: 'search' });
        if (!matches.length && needs[k].kind === 'event_posts_people') matches.push({ company: t.company, how: 'person_post' });
        if (!matches.length) continue;
        items.push({ event: { ...e, pageConfirmed: true, ...(u.quote ? { quote: u.quote } : {}) }, matches, status: 'candidate' });
      }
    }
  }
  const added = updateState((s) => {
    const n = saveEvents(s, dedupeEvents(items.map((i) => i.event)).map((e) => items.find((i) => i.event.id === e.id)), now);
    s.events.lastRouteAt = new Date(now).toISOString();
    delete s.events.routeWindowAt;
    s.events.pages = [...(s.events.pages || []), ...pages].filter((p, i, a) => a.findIndex((x) => x.url === p.url) === i);
    return n;
  });
  return { added, pages: pages.length, lines };
}
