import { graph } from './graph.mjs';
import fs from 'node:fs';
import { SKILL_DIR } from './paths.mjs';
import { loadState, updateState } from './store.mjs';

// The batch: a record in state.json, under the store's lock. There is no hook. What stays in code:
//  - an apply batch must be open for `apply next` to hand out a job;
//  - while a batch is open the CLI refuses the commands that record a yes to something (BATCH_DENIED), and with nobody there also those that change an answer,
//    a rule or a setting (UNATTENDED_DENIED). What the person says while forms are filled is saved at once: a form that no longer matches stops at its last check;
//  - an unattended batch closes in code at the end of its round (see jobs.mjs apply next and stop);
//  - a batch with two hours of no activity counts as closed, and the next `work` call cleans it up.
// The rest is a rule in the browser subagent's task (SKILL.md gate 8, references/fill.md); nothing in code sees its clicks.

// A batch that saw no call for two hours is abandoned. One application takes minutes and a round of 20 about two hours
// of work in total, and every `apply next` and every batch-aware command refreshes the record, so only a batch with no
// activity at all goes stale.
export const STALE_MS = 2 * 60 * 60 * 1000;

// Commands refused while a batch is open, whoever calls them: [command, sub-command or null for any].
export const BATCH_DENIED = [['consent', 'record'], ['writing', 'approve'], ['dryrun', 'confirm'], ['batch', 'open'], ['email', 'approve'], ['email', 'mode']];
// Also refused while an unattended batch is open: nobody is there, so nothing may record a yes, loosen a stop or change an answer that goes out.
export const UNATTENDED_DENIED = [
  ['rules', 'add'], ['rules', 'remove'], ['answer', 'add'], ['fact', 'set'], ['profile', 'set'], ['frequency', 'set'], ['start', 'record'],
  ['intros', 'save'], ['contacts', 'count'], ['leads', 'save'], ['leads', 'mark'],
  ['approve', null], ['ask', 'approval'], ['writing', 'sample'], ['referral', null], ['fillonly', null], ['unpark', null], ['chrome', 'set'],
  ['import', null], ['resume', 'job'], ['sheet', 'build'], ['eeo', 'set'], ['eeo', 'add'], ['agree', null], ['resume', 'set'], ['sending', 'resume'],
];
// A take-back (`approve --withdraw`, also with `--skip`) only holds a job or takes it out: it records no yes. An unattended round lets it
// through, so the person can stop a form until its last submit check.
const takesJobOut = (cmd, flags) => cmd === 'approve' && flags.withdraw === true;
// The setup record that turns on sending automatically is a yes too.
const turnsOnSending = (cmd, sub, flags) => cmd === 'start' && sub === 'record' && flags.mode === 'auto_no_new';
// "Copy message" and "Not yet" on a referral only set the follow-up clock, and `referral message` only reads: none releases a job.
const referralClock = (cmd, sub) => cmd === 'referral' && ['asked', 'notyet', 'message'].includes(sub);
export const isBatchDenied = (cmd, sub, mode = null, flags = {}) => turnsOnSending(cmd, sub, flags) || BATCH_DENIED.some(([c, s]) => c === cmd && (s === null || s === sub)) || (mode === 'unattended' && !takesJobOut(cmd, flags) && !referralClock(cmd, sub) && UNATTENDED_DENIED.some(([c, s]) => c === cmd && (s === null || s === sub)));

export const batchOf = (state = loadState()) => state.batch || null;
export const batchExists = (state) => Boolean(batchOf(state));
export function isStale(now = Date.now(), state) {
  const b = batchOf(state);
  return Boolean(b && now - Date.parse(b.touchedAt) >= STALE_MS);
}
export function isActive(now = Date.now(), state) {
  return batchExists(state) && !isStale(now, state);
}
export const batchMode = (state) => (batchOf(state) || {}).mode || null;

// The folder of the plugin version that opened the batch. After an update the old `J` hands calls to the new version, except in a batch that
// the old version opened: that one finishes there. A batch opened by the new version stays with it, so one batch never runs on two versions.
const here = (dir = SKILL_DIR) => { try { return fs.realpathSync(dir); } catch { return dir; } };
export const batchOwnedHere = (state = loadState(), dir = SKILL_DIR) => { const b = batchOf(state); return Boolean(b) && b.opener === here(dir); };

// Hosts only from graph.json, so a page cannot widen them.
export function openBatch({ mode = 'attended', uploadPath = null, now = Date.now() } = {}) {
  const g = graph();
  const batch = { mode, uploadPath, denied: g.neverHosts, opener: here(), openedAt: new Date(now).toISOString(), touchedAt: new Date(now).toISOString() };
  updateState((s) => { s.batch = batch; });
  return batch;
}
export function closeBatch() {
  updateState((s) => { s.batch = null; });
}
export function touchBatch(now = Date.now()) {
  updateState((s) => { if (s.batch) s.batch.touchedAt = new Date(now).toISOString(); });
}
// Called by `work`: a stale batch is closed in code.
export function cleanupStale(now = Date.now()) {
  if (batchExists(loadState()) && isStale(now, loadState())) {
    closeBatch();
    return true;
  }
  return false;
}
