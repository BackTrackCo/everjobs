import path from 'node:path';
import { isFrequency } from './schedule.mjs';
import { AUTO_ALLOW } from './modes.mjs';
import { readJson, stateDir, writeJsonAtomic } from './paths.mjs';
import { withLock } from './store.mjs';

const profileFile = () => path.join(stateDir(), 'profile.json');
export const readProfile = () => readJson(profileFile(), {});
// The one way the profile is saved. `change` gets the profile as it is now and returns the new one, or null to save nothing. It is read, changed
// and written under the state lock, so of two commands that save at the same moment neither undoes the other. A change that breaks the shape
// throws and saves nothing; what was wrong before it stays upkeep's to repair.
export const saveProfile = (change) => withLock(() => changeProfile(change));
// The same save for a caller that holds the state lock already (`updateState`).
export function changeProfile(change) {
  const was = readProfile();
  const next = change(was);
  if (!next) return null;
  const old = validateProfile(was);
  const bad = validateProfile(next).filter((b) => !old.includes(b));
  if (bad.length) throw new Error(`the profile was not saved: ${bad.join('; ')}`);
  writeJsonAtomic(profileFile(), next);
  return next;
}

// The shape of profile.json, checked when it is set, so a bad shape never reaches the sweep.
// YC's role pages, by their own slugs: `search.ycRole` names the one the model judged fits the role, or none.
export const YC_ROLES = ['software-engineer', 'science', 'designer', 'product-manager', 'recruiting-hr', 'sales-manager', 'marketing', 'support', 'operations'];
const isStr = (v) => typeof v === 'string';
const strList = (v) => Array.isArray(v) && v.every(isStr);
const num = (v) => typeof v === 'number' && Number.isFinite(v);
// Where the person wants to work: the cities setup saves in `places` (`[]` for a person who works only remote). Every reader takes them
// from here. An older profile kept one city in `search.place`; this reads it as that list.
export const placesOf = (profile = {}) => (Array.isArray(profile.places) ? profile.places : (profile.search || {}).place ? [profile.search.place] : []);
// Whether the person takes remote jobs: `search.remote` as setup saves it (true takes remote jobs too, false is in person or hybrid only),
// null when not said. Every reader takes it from here. An older profile kept it in a top-level `remote`; this reads it as the same choice.
export const remoteOf = (profile = {}) => { const s = (profile.search || {}).remote; return typeof s === 'boolean' ? s : typeof profile.remote === 'boolean' ? profile.remote : null; };
// Whether the search takes freelance and contract work, as the lines to the person say it; nothing while it is off, the default.
export const freelanceWords = (profile = {}) => ({ only: ' (freelance and contract only)', also: ' (including freelance and contract work)' }[profile.freelance] || '');

// The voluntary demographic answers (gender, race or ethnicity, veteran status, disability) are the person's own text, never a
// choice: `eeoText`.
export const eeoTextOf = (p) => (p && typeof p === 'object' && typeof p.eeoText === 'string' && p.eeoText.trim() ? p.eeoText.trim() : null);

// A field from an older version: upkeep (lib/upkeep.mjs) converts or removes it, and `J profile` refuses a write that saves it again.
const OLD_FIELDS = {
  eeo: 'the voluntary demographic answers are the person\'s own text now (eeoText); set it with J eeo set',
  careerOps: 'that compatibility feature no longer exists',
  watch: 'watched companies are not read by the watcher now: name a company in a search instead',
  unattended: 'what may go out by itself is in the person\'s words now: put it in the note (J prefs set). A company to skip is a rule (J rules add --effect exclude_company)',
};
export function oldFields(p) {
  if (!p || typeof p !== 'object') return [];
  const list = Object.keys(OLD_FIELDS).filter((k) => p[k] !== undefined).map((k) => ({ field: k, why: OLD_FIELDS[k] }));
  if (p.apply && p.apply.where === 'linkedin') list.push({ field: 'apply.where', why: 'the "linkedin" value is now "site" (the job-site option), set it with J profile set \'{"apply": {"where": "site", "source": "person"}}\'', nested: true });
  return list;
}
export const oldFieldError = (list) => {
  const plain = list.filter((o) => !o.nested);
  const rm = plain.length ? ` Remove ${plain.length > 1 ? 'them' : 'it'} with J profile set '${JSON.stringify(Object.fromEntries(plain.map((o) => [o.field, null])))}'.` : '';
  return `profile.json has ${list.length > 1 ? 'old fields' : 'an old field'} the skill no longer reads: ${list.map((o) => `${o.field} (${o.why})`).join('; ')}.${rm}`;
};

// Every field the skill reads or writes. A save that adds any other name would look saved while nothing reads it, so it is refused.
const FIELDS = ['places', 'remote', 'search', 'facts', 'frequency', 'frequencySource', 'freelance', 'events', 'hn', 'yc', 'includeOld', 'updates', 'windowDays', 'sweepHour', 'applyMode', 'autoAllow', 'apply', 'emailMinScore', 'referrals', 'referralList', 'eeoText', 'eeoSkipped', 'resumeText', 'resumePath', 'resumeUploadPath', 'resumeUrl', 'resumeSource', 'resumeNeedsText', 'resumeThin', 'resumeHistory', ...Object.keys(OLD_FIELDS)];
const SEARCH_FIELDS = ['role', 'roleWords', 'variants', 'ycRole', 'remote', 'sources', 'place']; // place: an older profile's one city (placesOf)

export function validateProfile(p) {
  const bad = [];
  const need = (ok, msg) => ok || bad.push(msg);
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['the profile must be a JSON object'];
  const has = (k) => p[k] !== undefined;
  for (const k of Object.keys(p)) need(FIELDS.includes(k), `nothing reads ${k}${k === 'place' ? ': the cities go in places' : SEARCH_FIELDS.includes(k) ? `: ${k} goes in search` : ''}`);
  if (has('places')) need(strList(p.places), 'places must be a list of strings, for example ["San Francisco"]');
  for (const k of ['remote', 'includeOld', 'updates', 'hn', 'yc', 'events']) if (has(k)) need(typeof p[k] === 'boolean', `${k} must be true or false`);
  if (has('frequency')) need(isFrequency(p.frequency), 'frequency must be daily, twice_daily, weekly or an interval from every hour to every 30 days (every_<minutes>m, for example every_180m)');
  if (has('freelance')) need(['off', 'also', 'only'].includes(p.freelance), 'freelance must be off, also or only');
  if (has('applyMode')) need(['attended', 'auto_no_new', 'fill_only', 'open_only'].includes(p.applyMode), 'applyMode must be attended, auto_no_new, fill_only or open_only');
  if (has('autoAllow')) need(Array.isArray(p.autoAllow) && p.autoAllow.every((a) => AUTO_ALLOW.includes(a)), `autoAllow must be a list of ${AUTO_ALLOW.join(' and ')} (or [])`);
  if (has('apply')) need(p.apply && typeof p.apply === 'object' && ['employer', 'site', 'ask'].includes(p.apply.where) && p.apply.source === 'person', 'apply must be {"where": "employer"|"site"|"ask", "source": "person"}');
  if (has('referrals')) need(p.referrals && typeof p.referrals === 'object' && !Array.isArray(p.referrals) && Object.values(p.referrals).every((r) => r && ['pending', 'in', 'without'].includes(r.status)), 'referrals must be an object of {status: pending|in|without, referrer} by company');
  if (has('referralList')) need(p.referralList && typeof p.referralList === 'object' && isStr(p.referralList.answeredAt) && typeof p.referralList.words === 'string', 'referralList must be {answeredAt, words}');
  if (has('windowDays')) need(num(p.windowDays) && p.windowDays > 0, 'windowDays must be a positive number');
  if (has('sweepHour')) need(Number.isInteger(p.sweepHour) && p.sweepHour >= 0 && p.sweepHour <= 23, 'sweepHour must be a whole number from 0 to 23');
  for (const k of ['resumePath', 'resumeUploadPath', 'resumeText']) if (has(k)) need(isStr(p[k]), `${k} must be text`);
  if (has('search')) {
    const s = p.search;
    need(s && typeof s === 'object' && isStr(s.role) && s.role.trim() !== '', 'search needs a role (text), for example {"role": "software engineer"}');
    if (s && typeof s === 'object') {
      for (const k of Object.keys(s)) need(SEARCH_FIELDS.includes(k), `nothing reads search.${k}${FIELDS.includes(k) ? `: ${k} goes beside search, not in it` : ''}`);
      if (s.place !== undefined) need(isStr(s.place), 'search.place must be text');
      if (s.remote !== undefined) need(typeof s.remote === 'boolean', 'search.remote must be true or false');
      if (s.roleWords !== undefined) need(strList(s.roleWords), 'search.roleWords must be a list of strings');
      if (s.sources !== undefined) need(s.sources && typeof s.sources === 'object' && Object.values(s.sources).every(isStr), 'search.sources must say where each value came from (resume, linkedin or person)');
      if (s.variants !== undefined) need(strList(s.variants), 'search.variants must be a list of strings (role-word variants: a synonym or a level)');
      if (s.ycRole !== undefined) need([...YC_ROLES, 'none'].includes(s.ycRole), `search.ycRole must be one of ${YC_ROLES.join(', ')} or none`);
    }
  }
  if (has('facts')) need(p.facts && typeof p.facts === 'object' && !Array.isArray(p.facts) && Object.values(p.facts).every((v) => ['string', 'number', 'boolean'].includes(typeof v)), 'facts must be an object of text, number or true/false values');
  if (has('eeoSkipped')) need(strList(p.eeoSkipped), 'eeoSkipped must be a list of field labels the person skipped');
  if (has('eeoText')) need(isStr(p.eeoText), 'eeoText must be the person\'s own text');
  if (has('emailMinScore')) need(num(p.emailMinScore) && p.emailMinScore >= 0 && p.emailMinScore <= 100, 'emailMinScore must be a number from 0 to 100');
  return bad;
}
