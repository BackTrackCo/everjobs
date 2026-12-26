import { graph } from './graph.mjs';
import { withPerson } from './apply.mjs';
import { yesNeeded } from './report.mjs';

// Sets of 8: pacing, never a cap. Code moves at most `prepare.setSize` planned jobs into prepare at a time, best first. A job holds one
// slot from its shortlist until it is done or waits on the person, and a freed slot is filled by the next best planned job. Every planned
// job is shortlisted in the end; the sets only decide when.
export const setSize = () => graph().prepare.setSize;

const IN_SET = ['shortlisted', 'prepared', 'apply_ready'];

// Whether a job in the set still holds its slot. It frees it when it is submitted, skipped, closed or stopped (it has left the set's
// statuses), when only the person can move it on (`withPerson`), or when it waits for their yes after they were asked once.
export function holdsSlot(state, job, profile = {}, overlay = { rules: [] }) {
  if (!IN_SET.includes(job.status)) return false;
  if (withPerson(state, job, profile, overlay)) return false;
  if (job.status === 'shortlisted') return true; // still being prepared: no sheet to ask about yet
  const asked = Boolean(job.approvalShown) || Boolean(state.shownApprove && state.shownApprove.sheets && job.key in state.shownApprove.sheets);
  return !(asked && yesNeeded(state, profile, job, overlay));
}

// `inRound` (work.mjs roundList) leaves a job that lost its place out of the set, so it blocks no other job.
export const slotsTaken = (state, profile, overlay, inRound = null) => Object.values(state.jobs).filter((j) => (!inRound || inRound.has(j.key)) && holdsSlot(state, j, profile, overlay)).length;

// The planned jobs that may be shortlisted now: reviewed and not parked, best first (the order of `planned`), as many as the set has room for.
export function nextSet(state, planned, profile, overlay, inRound = null) {
  const room = Math.max(0, setSize() - slotsTaken(state, profile, overlay, inRound));
  return planned.filter((j) => j.status === 'reviewed' && !j.parked).slice(0, room);
}
