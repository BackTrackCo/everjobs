import { graph } from '../graph.mjs';
import { listingUrl } from '../platforms.mjs';

// The paid search tools, called by catalog tool id (a free spec first, then the run). The tool ids, their kinds and their fixed inputs
// are data in graph.json (`rows.tools`); this file only builds each call's inputs from one search's own fields. A search's fields:
// {query, hosts, remote, country, days, since}. Every answer goes through the one generic reader (reader.mjs).
const tool = (id) => graph().rows.tools[id];
const text = (q, id) => String(q || '').replace(/\s+/g, ' ').trim().slice(0, tool(id).maxQuery);
const need = (f, id) => { const q = text(f.query, id); if (!q) throw new Error('the row has no query'); return q; };
const datePosted = (days) => (days <= 1 ? 'today' : days <= 3 ? '3days' : days <= 7 ? 'week' : 'month');

// The board search: the three board hosts, a list of other job hosts, or no host filter. `boards` stands for the three board hosts.
export const hostsOf = (hosts) => [...new Set((hosts || []).flatMap((h) => (h === 'boards' ? graph().rows.boardHosts : [h])))];
export const exa = {
  HOST: 'api.exa.ai',
  KIND: 'web_search',
  TOOL: 'exa-search',
  RECORDED: true,
  NO_CACHE: true,
  mapper: (f) => ({ query: need(f, 'exa-search'), ...tool('exa-search').fixed, ...(hostsOf(f.hosts).length ? { includeDomains: hostsOf(f.hosts).slice(0, tool('exa-search').maxHosts) } : {}) }),
};

// The read of one posting page by its link: the page's text, for a job the slice could not read.
export const postingRead = {
  HOST: 'api.exa.ai',
  KIND: 'posting_read',
  TOOL: 'exa-contents',
  RECORDED: false,
  NO_CACHE: true,
  mapper: (f) => { if (!/^https?:\/\//.test(f.url || '')) throw new Error('the job has no link to read'); return { urls: [f.url], ...graph().rows.postingRead.fixed }; },
};

// The job listing search: short queries, twenty pages for one price, the person's country, the search's own remote flag.
export const jsearch = {
  HOST: 'x402.openwebninja.com',
  KIND: 'job_postings',
  TOOL: 'openwebninja-jsearch',
  RECORDED: true,
  mapper: (f) => ({ query: need(f, 'openwebninja-jsearch'), ...tool('openwebninja-jsearch').fixed, date_posted: datePosted(f.days || 30), ...(f.remote === true ? { work_from_home: true } : {}), ...(f.country ? { country: String(f.country).toLowerCase() } : {}) }),
};

// X posts: the query with the X `since:` operator for the look-back, newest first.
export const xPosts = {
  HOST: 'api.getanyapi.com',
  KIND: 'job_posts_x',
  TOOL: 'anyapi-x-search',
  RECORDED: false,
  mapper: (f) => { const q = need(f, 'anyapi-x-search'); return { query: /\bsince:/.test(q) || !f.since ? q : `${q} since:${String(f.since).slice(0, 10)}`, ...tool('anyapi-x-search').fixed }; },
};

// Upwork projects (the one paid freelance source; Upwork has no free path from code): the skill words as the query, newest first, the
// answer's best-quality source. The search takes no date input, so reader.mjs drops a job older than the search's look-back.
export const upworkJobs = {
  HOST: 'api.getanyapi.com',
  KIND: 'freelance_jobs',
  TOOL: 'anyapi-upwork-jobs',
  RECORDED: true,
  mapper: (f) => ({ query: need(f, 'anyapi-upwork-jobs'), ...tool('anyapi-upwork-jobs').fixed }),
};

// LinkedIn posts: the query with the recency filter that fits the look-back.
export const linkedinPosts = {
  HOST: 'api.getanyapi.com',
  KIND: 'job_posts_linkedin',
  TOOL: 'anyapi-linkedin-search-posts',
  RECORDED: false,
  mapper: (f) => ({ query: need(f, 'anyapi-linkedin-search-posts'), ...tool('anyapi-linkedin-search-posts').fixed, datePosted: (f.days || 30) <= 1 ? 'last-day' : (f.days || 30) <= 7 ? 'last-week' : 'last-month' }),
};

// The two LinkedIn job searches of the catalog and the read of one posting by its link. Each block is the whole input mapping of one tool.
// The answers' field names are in reads.json. The tool ids name no seller: the router's row fixes that.
const listingSearch = (id, mapper) => ({ HOST: null, ANY_HOST: true, KIND: 'job_listings_linkedin', TOOL: id, RECORDED: false, NO_CACHE: true, mapper });
// The smallest of the tool's posting-age values that covers the look-back; none for a longer one.
const windowOf = (values, days) => (values.find(([most]) => days <= most) || [])[1] || null;

// Code runs these as the twin of a planned job search (paid.mjs). The first page only: 10 postings, most with their text.
const DATE_POSTED = [[1, 'today'], [3, '3days'], [7, 'week'], [31, 'month']];
export const linkedinSearch = listingSearch('linkedin-job-search', (f) => ({
  query: need(f, 'linkedin-job-search'),
  ...(f.location ? { location: f.location } : {}),
  ...(windowOf(DATE_POSTED, f.days || 30) ? { date_posted: windowOf(DATE_POSTED, f.days || 30) } : {}),
  ...(f.remote === true ? { remote_jobs_only: true } : {}),
}));

// Run once when the first search fails. It gives no posting text and pages by a cursor, so it gives its first page.
const POSTED_LIMIT = [[1, '24h'], [7, 'week'], [31, 'month']];
export const linkedinIndexSearch = listingSearch('linkedin-job-index-search', (f) => ({
  query: need(f, 'linkedin-job-index-search'),
  ...tool('linkedin-job-index-search').fixed,
  ...(f.location ? { location: f.location } : {}),
  ...(f.remote === true ? { workplaceType: 'remote' } : {}),
  ...(windowOf(POSTED_LIMIT, f.days || 30) ? { postedLimit: windowOf(POSTED_LIMIT, f.days || 30) } : {}),
}));

export const linkedinPosting = {
  HOST: null,
  ANY_HOST: true,
  KIND: 'linkedin_posting',
  TOOL: 'linkedin-job-posting',
  RECORDED: false,
  NO_CACHE: true,
  // the tool takes the listing link with its last slash
  mapper: (f) => { if (!f.jobId) throw new Error('the job has no listing id'); return { url: `${listingUrl(f.jobId)}/` }; },
};
