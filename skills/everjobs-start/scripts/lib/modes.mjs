// The four ways the skill applies, each described once. The setup message, the question that changes it, the saved plan and the line
// said back after setup read these. `name` labels the option in the question; `say(allow)` finishes "I ..." and lists the way in the setup
// message; `back` is how the line said back after setup tells the person what happens next. `ownSite` is true when they apply on the
// employer's own site; `pick` is true when setup ends at a pick, false when they skipped it (`J start record --no-pick`) and null on a
// later change; `testForm` is true while no test form (dry run) is confirmed; `allow` is what sending automatically may also do (below).
const OWN_SITE = ", on the company's own site";
// What sending automatically may also do without showing the person first, as they picked it on `J ask auto` (`profile.autoAllow`):
// 'terms' agrees to legal terms (privacy notices, terms, arbitration), 'answers' sends the answers it writes to new questions (with the
// writing consent). Either, both or neither; each counts only while the mode is auto_no_new.
export const AUTO_ALLOW = ['terms', 'answers'];
export const allows = (profile = {}, what) => profile.applyMode === 'auto_no_new' && (profile.autoAllow || []).includes(what);
// Those permissions in words: what it also does, what it still asks about, and which strong fits go out with no yes.
const permits = (allow = []) => {
  const terms = allow.includes('terms');
  const answers = allow.includes('answers');
  return {
    also: [answers && 'with answers I write to new questions', terms && 'and agree to legal terms for you'].filter(Boolean),
    asks: answers ? (terms ? '' : 'legal terms') : terms ? 'new questions' : 'anything new',
    when: answers ? (terms ? '' : 'when they have no legal terms') : "when they only use answers you've already okayed",
  };
};
export const MODES = {
  open_only: {
    name: 'Find the jobs',
    say: () => 'find the jobs that fit and show them to you',
    back: () => "I'll find jobs and show them to you, and I won't bring up applying again. Just ask when you want me to.",
  },
  fill_only: {
    name: 'Fill them, you press submit',
    say: () => 'fill out the forms in your browser, and you press submit',
    back: ({ ownSite }) => `I'll fill each form in your browser${ownSite ? " on the company's own site" : ''} and stop before submit. You check it and press submit.`,
  },
  attended: {
    name: 'Fill and send after your yes',
    say: () => 'fill them out, show you, and send each one after your yes',
    back: ({ ownSite }) => `I'll fill each one in, show you, and send it after your yes${ownSite ? OWN_SITE : ''}.`,
  },
  // auto_no_new. Only a strong fit (a fit job at the unattended bar) inside the rules goes out with no yes, and only when its form needs nothing
  // the permissions leave to the person (a new answer, a legal term); every other job waits for the person, a picked one too. Before the first
  // unattended send there is a test form (a dry run).
  auto: {
    name: 'Send automatically',
    say: (allow) => { const p = permits(allow); return `send strong fits on my own${p.also.length ? ` ${p.also.join(', ')}` : ''}${p.asks ? `, and ask you about ${p.asks}` : ''}`; },
    back: ({ ownSite, pick, testForm, allow }) => { const p = permits(allow); return `${pick === true ? "After you pick, I'll send the ones you keep that are strong fits" : `I'll ${pick === false ? 'skip the pick and ' : ''}send strong fits for the roles and places you gave me`}${ownSite ? OWN_SITE : ''}${[...p.also, p.when].filter(Boolean).map((x) => `, ${x}`).join('')}. The rest wait for your yes.${testForm ? " Before the first one goes out, I'll show you one filled form so you can see how I answer." : ''}`; },
  },
};
// The order the setup message lists them in, numbered so the person can answer with a number: the least first.
export const MODE_ORDER = ['open_only', 'fill_only', 'attended', 'auto'];
// What `J start record --mode` takes for each one.
export const RECORD_MODE = { open_only: 'open_only', fill_only: 'fill_only', attended: 'attended', auto: 'auto_no_new' };
export const modeKey = (applyMode) => (String(applyMode || '').startsWith('auto') ? 'auto' : MODES[applyMode] ? applyMode : 'attended');
export const modeOf = (applyMode) => MODES[modeKey(applyMode)];
