// How often the person said they want a search, and when the next one is due. The model chooses that time and saves it (`J wake`);
// code never chooses it while a saved time is there.
// A frequency is stored as an interval. The three older values stay as names for their intervals, so a saved profile still
// reads: `daily` is 24 hours, `twice_daily` 12 and `weekly` 168. Any other interval is stored as `every_<minutes>m`, from every
// hour to every 30 days (`every_180m` is every 3 hours).
const HOUR = 3600000;
const MINUTE = 60000;
const DAY = 24 * HOUR;
export const INTERVAL_MS = { daily: 24 * HOUR, twice_daily: 12 * HOUR, weekly: 168 * HOUR };
export const MIN_INTERVAL_MS = HOUR;
export const MAX_INTERVAL_MS = 30 * 24 * HOUR;

const CUSTOM = /^every_(\d{1,6})m$/;
// The interval of a stored frequency, in milliseconds, or null when it is not one.
export function intervalMsOf(freq) {
  if (Object.prototype.hasOwnProperty.call(INTERVAL_MS, freq)) return INTERVAL_MS[freq];
  const m = typeof freq === 'string' ? CUSTOM.exec(freq) : null;
  if (!m) return null;
  const ms = Number(m[1]) * MINUTE;
  return ms >= MIN_INTERVAL_MS && ms <= MAX_INTERVAL_MS ? ms : null;
}
export const isFrequency = (freq) => intervalMsOf(freq) !== null;

// What the person types: a stored name, or "every 3 hours", "3h", "90m" (too short), "2 days", "2d", "twice a day", "every hour".
// Returns the stored frequency, or null when the words name no interval from every hour to every 30 days.
export function parseInterval(text) {
  const t = String(text === undefined || text === null ? '' : text).trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!t) return null;
  if (t === 'daily' || t === 'every day' || t === 'once a day' || t === 'a day') return 'daily';
  if (t === 'twice daily' || t === 'twice a day') return 'twice_daily';
  if (t === 'hourly' || t === 'every hour') return 'every_60m';
  if (t === 'weekly' || t === 'every week' || t === 'once a week' || t === 'a week') return 'weekly';
  const stored = /^every (\d{1,6})m$/.exec(t);
  let minutes = null;
  if (stored) minutes = Number(stored[1]);
  else {
    const times = /^(\d+|once|twice|three times|four times) (?:times )?(?:a|per) (day|hour|week)$/.exec(t);
    const every = /^(?:every )?(?:(\d+(?:\.\d+)?) ?)?(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|d|day|days|w|week|weeks)$/.exec(t);
    if (times) {
      const n = { once: 1, twice: 2, 'three times': 3, 'four times': 4 }[times[1]] ?? Number(times[1]);
      const span = { hour: 60, day: 1440, week: 10080 }[times[2]];
      if (n > 0) minutes = span / n;
    } else if (every) {
      const n = every[1] === undefined ? 1 : Number(every[1]);
      const unit = every[2][0];
      minutes = n * (unit === 'm' ? 1 : unit === 'h' ? 60 : unit === 'd' ? 1440 : 10080);
    }
  }
  if (minutes === null || !Number.isFinite(minutes) || !Number.isInteger(minutes)) return null;
  const ms = minutes * MINUTE;
  if (ms < MIN_INTERVAL_MS || ms > MAX_INTERVAL_MS) return null;
  const name = Object.keys(INTERVAL_MS).find((k) => INTERVAL_MS[k] === ms);
  return name || `every_${minutes}m`;
}

export const frequencyOf = (profile) => {
  const f = profile && profile.frequency;
  return isFrequency(f) ? f : 'daily';
};

// "every 3 hours", "twice a day": the interval in words, for the price lines and the questions.
export function intervalWords(freq) {
  if (freq === 'daily') return 'once a day';
  if (freq === 'twice_daily') return 'twice a day';
  if (freq === 'weekly') return 'once a week';
  const ms = intervalMsOf(freq);
  if (ms === null) return 'once a day';
  const minutes = ms / MINUTE;
  const unit = (n, one, many) => `every ${n === 1 ? one : `${n} ${many}`}`;
  if (minutes % 10080 === 0) return unit(minutes / 10080, 'week', 'weeks');
  if (minutes % 1440 === 0) return unit(minutes / 1440, 'day', 'days');
  if (minutes % 60 === 0) return unit(minutes / 60, 'hour', 'hours');
  return `every ${minutes} minutes`;
}

// The alarm's time, as `J work` prints it and `J wake` takes it: a local time with no zone, to the minute.
const two = (n) => String(n).padStart(2, '0');
export const localTime = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };
export function timeOfLocal(text) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(String(text));
  if (!m) return null;
  const t = new Date(m[1], m[2] - 1, m[3], m[4], m[5]).getTime();
  return localTime(t) === text ? t : null;
}
// Is a saved check still ahead, or did the person's session say that none is wanted?
export const alarmSet = (wake, now = Date.now()) => Boolean(wake && (wake.next === 'none' || timeOfLocal(wake.next) > now));

// The start of a day and of a week (Monday), in local time: what the person's own most counts in, and what a search with no saved time
// falls back to.
export const dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const dayAfter = (ms, days = 1) => { const d = new Date(dayStart(ms)); d.setDate(d.getDate() + days); return d.getTime(); };
export const weekStart = (ms) => { const d = new Date(dayStart(ms)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };

// A time this close ahead counts as reached: a one-time task can start a little early.
export const EARLY_MS = 2 * MINUTE;
export function lastSearchAt(state) {
  const times = [Date.parse((state.routed || {}).lastSearchAt), ...((state.search || {}).rounds || []).map((r) => Date.parse(r.at))].filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}
// The time of the next search as the model saved it, while no search ran since: ms, 'none' (the person wants no more searches until
// they write) or null.
export function plannedSearch(state) {
  const saved = (state.wake || {}).search;
  if (saved === 'none') return 'none';
  const at = saved ? timeOfLocal(saved) : null;
  return at !== null && !(lastSearchAt(state) >= at - EARLY_MS) ? at : null;
}
// From when a search is due, or null for never. With no time saved since the last search, a person still gets one: the next day
// (from their `sweepHour`, when they set one), or after the interval they saved when it is not a day. A state that has never searched
// is due at once.
export function searchDueAt(state, profile = {}) {
  const planned = plannedSearch(state);
  if (planned !== null) return planned === 'none' ? null : planned;
  const last = lastSearchAt(state);
  if (last === null) return 0;
  const every = frequencyOf(profile);
  if (every !== 'daily') return last + intervalMsOf(every);
  const d = new Date(dayAfter(last));
  d.setHours(profile.sweepHour ?? 0);
  return d.getTime();
}
export function searchIsDue(state, profile, now = Date.now()) {
  const at = searchDueAt(state, profile);
  return at !== null && now >= at - EARLY_MS;
}
