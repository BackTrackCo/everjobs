import { graph } from './graph.mjs';
import { withPerson, yesNeeded } from './apply.mjs';
import { verdictStale, wantsForm, wantsVersion } from './wants.mjs';

// Sets of 8: pacing, never a cap. Code moves at most `prepare.setSize` planned jobs into prepare at a time, best first. A job holds one
// slot from its shortlist until it is done or waits on the person, and a freed slot is filled by the next best planned job. Every planned
// job is shortlisted in the end; the sets only decide when.
export const setSize = () => graph().prepare.setSize;

const IN_SET = ['shortlisted', 'prepared', 'apply_ready'];

// Whether a job in the set still holds its slot. It frees it when it is submitted, skipped, closed or stopped (it has left the set's
// statuses), when only the person can move it on (`withPerson`), when the person's words no longer ask for its form, or when it waits for their yes after they were asked once.
export function holdsSlot(state, job, profile = {}, overlay = { rules: [] }) {
  if (!IN_SET.includes(job.status)) return false;
  if (withPerson(state, job, profile, overlay) || !wantsForm(job)) return false;
  if (job.status === 'shortlisted') return true; // still being prepared: no sheet to ask about yet
  const asked = Boolean(job.approvalShown) || Boolean(state.shownApprove && state.shownApprove.sheets && job.key in state.shownApprove.sheets);
  return !(asked && yesNeeded(state, profile, job, overlay));
}

export const slotsTaken = (state, profile, overlay) => Object.values(state.jobs).filter((j) => holdsSlot(state, j, profile, overlay)).length;

// The planned jobs that may be shortlisted now: reviewed and not parked, best first (the order of `planned`), as many as the set has room for.
// A job whose words or posting changed since it was read keeps its place in the plan and waits for the new read, so no form is started for a job
// the person may now only want to see.
export function nextSet(state, planned, profile, overlay) {
  const room = Math.max(0, setSize() - slotsTaken(state, profile, overlay));
  const version = wantsVersion(profile);
  return planned.filter((j) => j.status === 'reviewed' && !j.parked && !verdictStale(j, profile, version)).slice(0, room);
}
