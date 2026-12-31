import { wantsForm } from './wants.mjs';
import { readProfile } from './profile.mjs';
import { askedAs } from './fields.mjs';
import { WANTED_PAY, placeText, several } from './sheet.mjs';

// What the forms being prepared still have open, each question whole and under its own form. Code never words, cuts, merges or answers one: the
// main session knows what the person said (J ask facts).
const LIVE = ['shortlisted', 'prepared', 'apply_ready'];
export const PAY_QUESTION = 'What pay do you want, and in which currency? If a form requires pay, I\'ll follow your instructions for that job. By default I use your target or the midpoint of the posted range for that office, whichever is higher, staying within the advertised limits. With only a starting rate or a ceiling, I respect that limit. You can tell me to handle any job, company or location differently. I\'ll keep a private minimum private unless you ask me to share it.';
export function openForms(state) {
  const profile = readProfile();
  return Object.values(state.jobs).filter((j) => LIVE.includes(j.status) && j.sheet && !j.fillReady && wantsForm(j, profile)).map((job) => ({
    key: job.key,
    job: [job.company, job.title, placeText(job)].filter(Boolean).join(', '),
    open: (job.sheet.unanswered || []).filter((u) => !u.ack && !u.file).map((u) => {
      const q = { ...u, ...(job.questions || []).find((x) => x.id === u.id) };
      return { id: u.id, question: u.factKey === WANTED_PAY ? PAY_QUESTION : askedAs(q), ...(u.factKey ? { fact: u.factKey } : {}), ...(q.options?.length ? { options: q.options } : {}), ...(several(q) ? { several: true } : {}), ...(q.parts ? { parts: q.parts } : q.type === 'date' ? { type: 'date' } : {}), ...(q.maxLength ? { limit: q.maxLength } : {}), ...(u.about ? { about: u.about } : {}) };
    }),
  })).filter((f) => f.open.length);
}
export const openCount = (state) => openForms(state).reduce((n, f) => n + f.open.length, 0);

const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 3)}...` : String(s));
// The Referrals card: the companies of the jobs being got ready, at most 3 a page with "None of them", and several picks allowed. The
// person can also type companies with who can refer them. `sends` is false when the person sends nothing through the skill (they fill or
// open the forms themselves): a referral is then noted beside the job, never waited for. The question tool takes 4 pages in a call.
export function referralCards(companies, { sends = true } = {}) {
  const pages = [];
  for (let i = 0; i < companies.length; i += 3) {
    pages.push({ header: pages.length ? `Referrals ${pages.length + 1}` : 'Referrals', question: `Can you get a referral at any of these? A referral often helps most. ${sends ? 'I\'ll wait for it before I send that one.' : 'I\'ll note it next to that job.'} Or type the companies, with who can refer you.`, multiSelect: true, options: [...companies.slice(i, i + 3).map((c) => ({ label: clip(c, 60), description: `Someone at ${clip(c, 60)} can refer you.` })), { label: 'None of them', description: 'No referral at these companies.' }] });
  }
  return Array.from({ length: Math.ceil(pages.length / 4) }, (_, i) => ({ questions: pages.slice(i * 4, i * 4 + 4) }));
}
