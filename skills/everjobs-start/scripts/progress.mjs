// The open batch of forms and where each of its jobs stands, for the line and bar in the chat (hooks/register.js). It writes nothing.
import { applyNext } from './lib/apply.mjs';
import * as batch from './lib/batch.mjs';
import { loadOverlay } from './lib/overlay.mjs';
import { readProfile } from './lib/profile.mjs';
import { loadState } from './lib/store.mjs';

const ASK = ['needs_facts', 'unknown_field', 'same_label'];
const YES = ['new_answer_needs_yes', 'form_changed'];
function stageOf(job) {
  const why = (job.parked && job.parked.reasons) || [];
  const has = (list) => why.some((r) => list.includes(r));
  if (job.status === 'submitted') return 'sent';
  if (has(['sent_unknown'])) return 'unknown';
  if (job.fillReady) return 'submit';
  if (job.awaitingApproval || has(YES)) return 'approve';
  if (has(ASK)) return 'question';
  // a job the person waits on a referral for is their own choice, not a stop
  return why.length && !has(['referral_pending']) ? 'stopped' : 'open';
}

// The jobs of the batch: those handed out since it opened, and those `apply next` still has for it: now, when their board is free,
// or when the pause after a bot check ends.
function batchJobs(state) {
  const plan = applyNext({ state, profile: readProfile(), overlay: loadOverlay(), batchOpen: true, all: true, workingFolder: '.' });
  const waiting = new Set([...plan.handouts.map((h) => h.key), ...plan.queue.filter((q) => ['host_busy', 'site_paused'].includes(q.reason)).map((q) => q.key)]);
  const handed = (state.handouts || []).filter((h) => h.at >= state.batch.openedAt).map((h) => h.key);
  return [...new Set([...handed, ...waiting])].filter((k) => state.jobs[k]).map((key) => {
    const job = state.jobs[key];
    let stage = stageOf(job);
    // No helper holds it and none will get it: its helper ended. A filled test form waits for the person's look.
    if (stage === 'open' && !job.inFlight && !waiting.has(key)) stage = state.consent.dryRun.records.some((r) => r.key === key) ? 'approve' : 'stopped';
    return { key, stage };
  });
}

const state = loadState();
const open = batch.isActive(Date.now(), state);
process.stdout.write(`${JSON.stringify({ batch: open, jobs: open ? batchJobs(state) : [] })}\n`);
