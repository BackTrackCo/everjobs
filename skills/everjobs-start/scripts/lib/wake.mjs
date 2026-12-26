// The earliest time at which something becomes due by itself, with no turn of the person and no result of a subagent: the model sets
// one alarm for it (SKILL.md, "The alarm"). Code knows each such time in advance. It takes each one, reads the work list as it will be
// then, and answers with the first at which there is something new to do or to tell.
import { graph } from './graph.mjs';
import { loadState } from './store.mjs';
import { loadOverlay, ruleValue } from './overlay.mjs';
import { readProfile } from './profile.mjs';
import { frequencyOf, intervalMsOf, localTime, periodStart, searchIsDue, dueLead } from './schedule.mjs';
import { CLAIM_MS, buildWorkList, claimActive, notifyLine, weeklyContacts } from './work.mjs';
import { pausedSites, siteOf } from './apply.mjs';
import { STALE_MS, batchMode, isActive } from './batch.mjs';
import { referralWaiting } from './referral.mjs';
import { itemWords } from './report.mjs';

const MINUTE = 60000;
const HOUR = 3600000;
const DAY = 86400000;

// The next moment at which the period of `now` ends, to the minute.
function periodEnd(now, frequency) {
  const cur = periodStart(now, frequency);
  let lo = now;
  let hi = now + (intervalMsOf(frequency) ?? DAY);
  while (periodStart(hi, frequency) === cur) { lo = hi; hi += HOUR; }
  while (hi - lo > 1000) { const mid = Math.floor((lo + hi) / 2); if (periodStart(mid, frequency) === cur) lo = mid; else hi = mid; }
  return Math.floor(hi / MINUTE) * MINUTE;
}
const atHour = (from, hour, days) => { const d = new Date(from); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };

// Each time at which the clock alone can change the work list or the message about what waits.
function times(state, profile, overlay, now) {
  const at = [];
  const frequency = frequencyOf(profile);
  const hour = profile.sweepHour ?? graph().sweep.defaultHour;
  let end = now;
  for (let n = 0; n < 3; n++) {
    end = periodEnd(end, frequency);
    at.push(end, atHour(end, hour, 0));
  }
  at.push(atHour(now, hour, 0), atHour(now, hour, 1));
  const last = Date.parse((state.routed || {}).lastSearchAt);
  if (Number.isFinite(last)) {
    const interval = intervalMsOf(frequency) ?? DAY;
    at.push(last + interval - dueLead(interval), last + interval + Math.min(2 * HOUR, interval / 2));
    if (searchIsDue({ lastAt: last, now: last + interval, frequency, hour })) at.push(last + interval);
  }
  for (const c of Object.values(state.claims || {})) at.push(Date.parse(c.at) + CLAIM_MS);
  at.push(Date.parse((state.events || {}).lastAt) + graph().events.recheckDays * DAY);
  at.push(periodEnd(now, `every_${graph().events.recheckDays * 1440}m`));
  at.push(Date.parse((state.contactsPlan || {}).lastAt) + 7 * DAY);
  at.push(...referralWaiting(state, profile, overlay, now).later);
  for (const sent of Object.values((state.emails || {}).sent || {})) at.push(Date.parse(sent) + 90 * DAY);
  if (state.batch) at.push(Date.parse(state.batch.touchedAt) + STALE_MS);
  const quiet = /^(\d{1,2})-(\d{1,2})$/.exec(String(ruleValue(overlay, 'notify_quiet_hours') || ''));
  if (quiet) at.push(atHour(now, Number(quiet[2]), 0), atHour(now, Number(quiet[2]), 1));
  return at;
}

const version = (i) => `${i.key}|${i.reason}|${String(i.v || '').replace(/~\d+$/, '')}`;
function listAt(state, overlay, profile, at) {
  const s = structuredClone(state);
  if ((s.contactsPlan || {}).on) weeklyContacts(s, overlay, at);
  const unattendedOpen = isActive(at, s) && batchMode(s) === 'unattended';
  return { s, items: buildWorkList(s, overlay, at, profile, { unattendedOpen }).items };
}

// The first time after `now`, as a time in ms, with what is new then. Null when nothing becomes due by itself.
export function earliestDue(state, profile, overlay, now = Date.now()) {
  const { items } = listAt(state, overlay, profile, now);
  const known = new Set(items.map(version));
  // A form that waits for the end of a bot check's pause is listed already: the end of the pause is its news.
  const paused = pausedSites(state, now);
  const held = items.filter((i) => i.reason === 'apply_ready' && !i.waitsForPerson && paused.has(siteOf((state.jobs[i.key].employerPosting || {}).url)));
  const ends = paused.size && held.length ? (state.stops || []).filter((s) => s.kind === 'captcha' && s.url).map((s) => Date.parse(s.at) + graph().captchaPauseMinutes * MINUTE) : [];
  const candidates = [...new Set([...times(state, profile, overlay, now), ...ends])].filter((t) => Number.isFinite(t) && t > now).sort((a, b) => a - b);
  for (const at of candidates) {
    const then = listAt(state, overlay, profile, at);
    const counts = {};
    for (const i of then.items) {
      if (i.waitsForPerson) continue;
      // Handed out and not finished: due once more when the claim runs out, and never again with nothing new about it (settleClaims).
      const claim = (state.claims || {})[`${i.key}|${i.reason}`];
      const again = claim && !claimActive(state, i, at) && (state.claimBase || {})[`${i.key}|${i.reason}`] !== version(i).split('|').slice(2).join('|');
      if (!known.has(version(i)) || again) counts[i.reason] = (counts[i.reason] || 0) + 1;
    }
    const what = Object.entries(counts).map(([k, n]) => itemWords(k, n));
    if (ends.includes(at) && held.some((i) => !pausedSites(state, at).has(siteOf(state.jobs[i.key].employerPosting.url)))) what.push('the pause after a bot check ends');
    if (notifyLine(then.s, overlay, at).line) what.push('a message about what waits for you');
    if (what.length) return { at, why: what.join(', ') };
  }
  return null;
}

// What `J work` prints as `wake`. The time is the next whole minute, and never minute 0 or 30: Claude Code can start a one-time task
// for those up to 90 seconds early. `cron` is the same time for CronCreate.
export function nextWake(now = Date.now()) {
  const due = earliestDue(loadState(), readProfile(), loadOverlay(), now);
  if (!due) return { next: 'none', why: 'nothing becomes due by itself' };
  let at = Math.ceil(due.at / MINUTE) * MINUTE;
  if (new Date(at).getMinutes() % 30 === 0) at += 2 * MINUTE;
  const d = new Date(at);
  return { next: localTime(at), why: due.why, cron: `${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *` };
}
