import { employerName, employerWords } from './employer.mjs';
import { keptLive } from './store.mjs';

// Referrals: the person lists once, at the start, the companies where they can get a referral (a plain question, never a choice). A job
// at a listed company is not sent, in any apply mode, before the person has had the chance to get it; a company not on the list is never
// asked about. The skill never reads LinkedIn connections. The list is profile.referralList = {answeredAt, words}; one record per listed
// company is kept in profile.referrals: {company, status, referrer, listedAt}.
//   pending: someone can refer the person, who waits for it    in: the referral is in, apply now    without: apply without it
const LEGAL_WORDS = new Set(['inc', 'incorporated', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'plc', 'gmbh', 'ag', 'sa', 'bv', 'oy', 'ab', 'pte', 'pty']);
function refWords(company) {
  const w = [...employerWords(company)];
  while (w.length > 1 && LEGAL_WORDS.has(w[w.length - 1])) w.pop();
  return w;
}
// The same company: equal words once legal suffixes are set aside ("Acme, Inc." is "Acme"). Used for anything that fills or acts.
export function sameReferralCompany(a, b) {
  const wa = refWords(a);
  const wb = refWords(b);
  return wa.length > 0 && wa.join(' ') === wb.join(' ');
}
// Maybe the same company: one name's words begin the other's ("Meta" and "Meta Platforms"). Only a hold uses it, because a hold fails
// closed and the person sees which listed company it is for; nothing is filled or sent on it.
export function referralCompanyMayMatch(a, b) {
  const wa = refWords(a);
  const wb = refWords(b);
  if (!wa.length || !wb.length) return false;
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  return short.every((w, i) => w === long[i]);
}
export const referralKey = (company) => employerName(company);
export function referralEntry(profile, company, { loose = false } = {}) {
  const map = (profile && profile.referrals) || {};
  const exactKey = referralKey(company);
  if (exactKey && map[exactKey]) return { key: exactKey, record: map[exactKey] };
  for (const [key, record] of Object.entries(map)) if (record && sameReferralCompany(record.company || key, company)) return { key, record };
  if (loose) for (const [key, record] of Object.entries(map)) if (record && referralCompanyMayMatch(record.company || key, company)) return { key, record };
  return null;
}
// The record for a company, exactly (a referral field is filled from it); `mayBe` is the loose one, for holds and notes only.
export const recordOf = (profile, company) => (referralEntry(profile, company) || {}).record || null;
export const mayBeRecordOf = (profile, company) => (referralEntry(profile, company, { loose: true }) || {}).record || null;
export const referralListAnswered = (profile) => Boolean(profile && profile.referralList && profile.referralList.answeredAt);
// The question is the Referrals page of the card after the pick (J ask after-pick, facts.mjs referralPages). It asks about the companies
// of the jobs being got ready: the kept ones once the pick is answered; with no pick (`--no-pick`, or a person from before the pick),
// every planned one. No job waits for the answer.
const unanswered = (profile) => String((profile && profile.applyMode) || '').startsWith('auto') && !referralListAnswered(profile);
const pickAnswered = (state) => ((state.start || {}).pick || {}).status === 'done';
export const referralListWaiting = (state, profile) => unanswered(profile) && (!pickAnswered(state) || keptLive(state).length > 0);
export const REFERRAL_LIST_LINE = 'One question is still open: which companies can refer you, or none?';

// The list the model read from the person's own words: [{company, referrer}] with the referrer's name only when they gave one, and []
// for none. Which part of their message is a company and which a name is the model's reading; code checks the shape and dedupes.
export function referralListOf(given) {
  if (!Array.isArray(given)) throw new Error('the referral list is a JSON list of {"company", "referrer"}: [] for none');
  const out = new Map();
  for (const it of given) {
    if (!it || typeof it !== 'object' || typeof it.company !== 'string' || !it.company.trim()) throw new Error('each listed company needs its name: {"company", "referrer"}');
    if (it.referrer !== undefined && it.referrer !== null && typeof it.referrer !== 'string') throw new Error('a referrer is the name the person gave, as text');
    const key = employerName(it.company);
    if (!key || out.has(key)) continue;
    out.set(key, { company: it.company.trim(), ...(typeof it.referrer === 'string' && it.referrer.trim() ? { referrer: it.referrer.trim() } : {}) });
  }
  return [...out.values()];
}

// What holds a job: a listed company whose referral is pending, never a company not listed. referralHeld (apply.mjs) says which jobs.
export function referralHold(profile, job) {
  const r = mayBeRecordOf(profile, job.company);
  return r && r.status === 'pending' ? 'referral_pending' : null;
}

// A pending referral shown beside a job the person submits or opens themselves (fill-only, just open the pages, a job site): it never blocks.
export const referralNote = (profile, job) => { const r = mayBeRecordOf(profile, job.company); return r && r.status === 'pending' ? `referral pending at ${r.company || job.company}${r.referrer ? `: ${r.referrer}` : ''}` : null; };
