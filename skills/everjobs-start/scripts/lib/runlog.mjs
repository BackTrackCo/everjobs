// A day's record of what ran: subagent runs (each model step, logged where its result is recorded).
const KEEP = 300;
export function logWake(state, counts, now = Date.now()) {
  (state.wakes ||= []).push({ at: new Date(now).toISOString(), counts });
  if (state.wakes.length > KEEP) state.wakes.splice(0, state.wakes.length - KEEP);
}
export function logRun(state, kind, items = 1, now = Date.now()) {
  (state.runs ||= []).push({ at: new Date(now).toISOString(), kind, items });
  if (state.runs.length > KEEP) state.runs.splice(0, state.runs.length - KEEP);
}
