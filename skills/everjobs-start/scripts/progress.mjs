// The open batch of forms and where each of its jobs stands, for the line in the chat (hooks/register.js). It writes nothing.
import * as batch from './lib/batch.mjs';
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

const state = loadState();
const open = batch.isActive(Date.now(), state);
const keys = open ? [...new Set((state.handouts || []).filter((h) => h.at >= state.batch.openedAt).map((h) => h.key))] : [];
process.stdout.write(`${JSON.stringify({ batch: open, jobs: keys.filter((k) => state.jobs[k]).map((k) => ({ key: k, stage: stageOf(state.jobs[k]) })) })}\n`);
