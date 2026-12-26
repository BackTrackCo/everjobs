// `jobs.md` in the state folder: the person's jobs at a glance. It is a view that code writes and never reads. Which job goes where
// is what the report, the pick and the work list already decide, and it holds none of the person's answers.
import path from 'node:path';
import { stateDir, writeTextAtomic } from './paths.mjs';
import { loadState, companyTitleKey, pickPending } from './store.mjs';
import { readProfile } from './profile.mjs';
import { loadOverlay } from './overlay.mjs';
import { graph } from './graph.mjs';
import { applyPathOf, parkReasons, referralHeld } from './apply.mjs';
import { importMatcher } from './dedupe.mjs';
import { openUrlOf } from './open.mjs';
import { collectFacts, splitByOptions } from './facts.mjs';
import { alreadyApplied, pauseLine, sentWords } from './sends.mjs';
import { pickList, pickShown, plainReason, plannedJobs } from './work.mjs';
import { WAITING_TURN, filledWords, holdWords, needsYes, stateOf } from './report.mjs';

export const jobsFilePath = () => path.join(stateDir(), 'jobs.md');

// Company, title and question come from web pages: one line each, and nothing in them is read as Markdown.
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().replace(/[\\`*_[\]<>#|]/g, '\\$&');
const linkOf = (j, profile) => {
  const url = String(openUrlOf(j, profile) || j.employerPosting?.url || j.url || '');
  return /^https?:\/\//.test(url) ? ` <${url.replace(/[\s<>]/g, encodeURIComponent)}>` : '';
};

// What each job waits for from the person, as key -> phrases.
function waiting(state, profile, overlay, live) {
  const need = new Map();
  const add = (j, what) => { if (live(j)) need.set(j.key, (need.get(j.key) || new Set()).add(what)); };
  if (pickPending(state) && state.start.pick.shown) for (const j of pickShown(state)) add(j, 'your choice: should I go after it?');
  const asked = new Set();
  for (const g of collectFacts(state).flatMap(splitByOptions)) {
    for (const x of g.jobs) { asked.add(x.key); add(state.jobs[x.key], `your answer to "${clean(x.label)}"`); }
  }
  for (const j of Object.values(state.jobs)) {
    if (j.fillReady) add(j, clean(filledWords(j, profile, overlay)));
    for (const r of parkReasons(j, profile, overlay)) {
      if (r === 'needs_facts' && asked.has(j.key)) continue;
      add(j, j.parked.codePending || r === 'sent_unknown' ? holdWords(j, [r]) : plainReason(r));
    }
    if (j.status === 'apply_ready' && !j.fillReady && referralHeld(j, profile, overlay)) add(j, 'your referral');
    if (!j.fillReady && (j.openedAt || (j.siteShownAt && applyPathOf(j, profile) === 'site'))) add(j, 'its page was opened for you: apply there and tell me');
    if (j.status === 'stopped') add(j, 'its writing failed: tell me to try again or to skip it');
  }
  // A filled form's line above already asks for the submit, which is the yes.
  for (const j of needsYes(state, profile, overlay)) if (!j.fillReady) add(j, `your yes${j.awaitingApproval && (j.missingFacts || []).length ? `, and ${j.missingFacts.map((f) => clean(f.replace(/_/g, ' '))).join(', ')}` : ''}`);
  return need;
}

// The machine's own clock, with its offset from UTC.
export function localTime(now) {
  const offset = -new Date(now).getTimezoneOffset();
  const two = (n) => String(Math.floor(n)).padStart(2, '0');
  return `${new Date(now + offset * 60000).toISOString().slice(0, 16).replace('T', ' ')} (UTC${offset < 0 ? '-' : '+'}${two(Math.abs(offset) / 60)}:${two(Math.abs(offset) % 60)})`;
}

export function jobsView(state, profile, overlay, now = Date.now()) {
  const applied = importMatcher(state);
  const sent = Object.values(state.jobs).filter((j) => alreadyApplied(state, j));
  const live = (j) => Boolean(j) && !graph().terminal.includes(j.status) && !alreadyApplied(state, j) && !applied(j);
  const need = waiting(state, profile, overlay, live);
  const item = (j, rest) => `- **${clean(j.company)}**, ${clean(j.title)}${rest ? `: ${rest.replace(/\.$/, '')}` : ''}.${linkOf(j, profile)}`;
  const planned = plannedJobs(state, profile, overlay, now).filter((j) => live(j) && !need.has(j.key));
  const dayOf = (j) => String(j.send?.at || j.applied?.at || (state.applications || []).find((a) => a.key === j.key)?.at || j.statusAt || '').slice(0, 10);
  const step = new Map(planned.map((j) => [j, stateOf(state, profile, overlay, j)]));
  const [queued, working] = [true, false].map((waits) => planned.filter((j) => (step.get(j) === WAITING_TURN) === waits));
  // One job once: the same company and title under a second link is the same job.
  const listed = new Set([...[...need.keys()].map((k) => state.jobs[k]), ...planned, ...sent].map(companyTitleKey));
  const sections = [
    ['Needs you', [...need].map(([k, what]) => item(state.jobs[k], [...what].join('; ')))],
    ['In progress', working.map((j) => item(j, step.get(j)))],
    ['Waiting its turn', queued.map((j) => item(j, ''))],
    ['Sent', sent.sort((a, b) => dayOf(b).localeCompare(dayOf(a))).map((j) => item(j, `${sentWords(j)}, ${dayOf(j)}`))],
    ['Saved for later', pickList(state, Infinity).filter((j) => !listed.has(companyTitleKey(j))).map((j) => item(j, ''))],
  ].filter(([, lines]) => lines.length);
  const L = ['# Your jobs', '', `Written ${localTime(now)}. This file is a view. Tell me what to change.`];
  if (state.sendPause) L.push('', clean(pauseLine(state)));
  for (const [title, lines] of sections) L.push('', `## ${title} (${lines.length})`, '', ...lines);
  return { text: `${L.join('\n')}\n`, jobs: sections.reduce((n, [, lines]) => n + lines.length, 0) };
}

// A view that cannot be written never stops the report or the work list.
export function writeJobsFile(now = Date.now()) {
  try {
    const { text, jobs } = jobsView(loadState(), readProfile(), loadOverlay(), now);
    writeTextAtomic(jobsFilePath(), text);
    return { path: jobsFilePath(), jobs };
  } catch {
    return null;
  }
}
