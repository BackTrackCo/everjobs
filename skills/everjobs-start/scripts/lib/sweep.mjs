import { graph } from './graph.mjs';

const HOUR = 3600000;

// Sources reach back 7 to 14 days; a missed day loses nothing. The window runs from `lastAt` (the last routed search), at most
// the days that graph.json allows, and `fallback` days when there was none.
export function catchUpDays(lastAt, now, fallback = 14) {
  if (!lastAt) return fallback;
  const days = Math.ceil((now - Date.parse(lastAt)) / (24 * HOUR)) + 1;
  return Math.min(Math.max(days, 2), graph().sweep.maxCatchUpDays);
}

// A vendor's demo board answers the public API like a real board (in a test, 6 of the 7 jobs that the web searches added were demo
// jobs), and so does a board of paid studies, which are no jobs. A board on graph.json demoBoards or nonJobBoards, a token that starts
// with "leverdemo" and a title that starts with "DEMO JOB" are never stored.
export const isFakeBoard = (token) => { const t = String(token || '').toLowerCase(); return t.startsWith('leverdemo') || graph().demoBoards.includes(t) || graph().nonJobBoards.includes(t); };
export const isFakeJob = (j) => isFakeBoard(String(j.board || '').split(':')[1]) || /^demo job\b/i.test(String(j.title || '').trim());
