// When the next search is due. The model chooses that time and saves it (`J wake`); code never chooses it while a saved time is there.
// How often the person wants a search is words in their note now. A profile from before holds an interval too (`frequency`, kept for one
// version): code reads it only for the person's saved most (apply.mjs) and for a search with no saved time.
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

export const frequencyOf = (profile) => {
  const f = profile && profile.frequency;
  return isFrequency(f) ? f : 'daily';
};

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
// From when a search is due, or null for never. With no time saved since the last search, a person still gets one the next day (from
// their `sweepHour`, when they set one), or after the interval of their profile when that is shorter than a day. A longer interval does
// not put it off: their words about how often may have changed since it was saved. A state that has never searched is due at once.
export function searchDueAt(state, profile = {}) {
  const planned = plannedSearch(state);
  if (planned !== null) return planned === 'none' ? null : planned;
  const last = lastSearchAt(state);
  if (last === null) return 0;
  const every = intervalMsOf(frequencyOf(profile));
  if (every < DAY) return last + every;
  const d = new Date(dayAfter(last));
  d.setHours(profile.sweepHour ?? 0);
  return d.getTime();
}
export function searchIsDue(state, profile, now = Date.now()) {
  const at = searchDueAt(state, profile);
  return at !== null && now >= at - EARLY_MS;
}
