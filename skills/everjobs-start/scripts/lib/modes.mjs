// The four ways the skill applies, each described once. The setup message, the question that changes it, the saved plan and the line
// said back after setup read these. `name` labels the option in the question; `say(allow)` finishes "I ..." and lists the way in the setup
// message; `back` is how the line said back after setup tells the person what happens next; `kept` ends the reply to the pick ("On it.
// I'm getting these 3 ready: ..."). `ownSite` is true when they apply on the
// employer's own site; `pick` is true when setup ends at a pick, false when they skipped it (`J start record --no-pick`) and null on a
// later change; `testForm` is true while no test form (dry run) is confirmed; `allow` is what sending automatically may also do (below).
const OWN_SITE = ", on the company's own site";
// What sending automatically may also do without showing the person first, as they answered `J ask auto` (`profile.autoAllow`): 'terms'
// ticks the legal checkboxes a form requires (privacy notices, terms, arbitration), 'answers' sends the answers it writes to new questions: the
// card's answer is the yes, with no other consent. The card's default answer is terms alone; a profile with no `autoAllow` has neither. Each
// counts only while the mode is auto_no_new.
export const AUTO_ALLOW = ['terms', 'answers'];
export const AUTO_DEFAULT = ['terms'];
export const allows = (profile = {}, what) => profile.applyMode === 'auto_no_new' && (profile.autoAllow || []).includes(what);
// What sending automatically does with pay, visa and work permit answers, whatever they picked: they come from the person's own words, and
// an unclear one waits.
export const FROM_THEIR_WORDS = "I can send pay, visa and work permit answers based on what you told me without asking again. If one is unclear, I'll hold that application and keep going.";
const ALONE = 'send every job that fits what you told me on my own';
// Those permissions in words, as every screen says them: what it also does (`also` follows ALONE), then those answers and what waits for the
// person (`rest`, whole sentences).
export const permits = (allow = []) => {
  const terms = allow.includes('terms');
  const answers = allow.includes('answers');
  const waits = answers ? (terms ? '' : ' Legal checkboxes wait for your approval.') : terms ? ' Other new answers I write wait for your approval.' : ' Legal checkboxes and other new answers I write wait for your approval.';
  return {
    also: answers ? `, with answers I write${terms ? ', and tick the legal checkboxes for you' : ''}` : terms ? ' and tick the legal checkboxes for you' : '',
    rest: `${FROM_THEIR_WORDS}${waits}`,
  };
};
export const MODES = {
  open_only: {
    name: 'Find the jobs',
    say: () => 'find the jobs that fit and show them to you',
    back: () => "I'll find jobs and show them to you, and I won't bring up applying again. Just ask when you want me to.",
    kept: () => "I'll open each one's page for you, and you apply there.",
  },
  fill_only: {
    name: 'Fill them, you press submit',
    say: () => 'fill out the forms in your browser, and you press submit',
    back: ({ ownSite }) => `I'll fill each form in your browser${ownSite ? " on the company's own site" : ''} and stop before submit. You check it and press submit.`,
    kept: () => "I'll fill each one in your browser and stop before submit.",
  },
  attended: {
    name: 'Fill and send after your yes',
    say: () => 'fill them out, show you, and send each one after your yes',
    back: ({ ownSite }) => `I'll fill each one in, show you, and send it after your yes${ownSite ? OWN_SITE : ''}.`,
    kept: () => "I'll show you each one before I send it.",
  },
  // auto_no_new. A job goes out with no yes when the reader answered `send`, and only when its form needs nothing
  // the permissions leave to the person (a new answer, a legal term); every other form waits for them. Before the first
  // such send there is a test form (a dry run). `say()` with no permissions yet is the way as the setup message lists it.
  auto: {
    name: 'Send automatically',
    say: (allow) => { if (!allow) return ALONE; const p = permits(allow); return `${ALONE}${p.also}. ${p.rest}`; },
    back: ({ pick, testForm, allow }) => { const p = permits(allow); return `${pick === true ? "After you pick, I'll" : pick === false ? "I'll skip the pick and" : "I'll"} ${pick === true ? ALONE.replace('job', 'job you keep') : ALONE}${p.also}. ${p.rest}${testForm ? " Before the first one goes out, I'll show you one filled form so you can see how I answer." : ''}`; },
    // `waits` names the kept jobs that wait for the person's yes ("Acme and Beta"), `all` is true when every kept job does. The send it
    // promises names what the permissions leave to the person, as `back` does.
    kept: ({ testForm, waits = '', all = false, allow = [] }) => {
      if (all) return "I'll show you each one before I send it.";
      const p = permits(allow);
      return `${waits ? `${waits} will wait for your yes. ` : ''}${testForm ? "Before the first one goes out, I'll show you one filled form." : `I'll send ${waits ? 'the others' : 'each one'} on my own${p.also}. ${p.rest}`}`;
    },
  },
};
// The order the setup message lists them in, numbered so the person can answer with a number: the least first.
export const MODE_ORDER = ['open_only', 'fill_only', 'attended', 'auto'];
// What `J start record --mode` takes for each one.
export const RECORD_MODE = { open_only: 'open_only', fill_only: 'fill_only', attended: 'attended', auto: 'auto_no_new' };
export const modeKey = (applyMode) => (String(applyMode || '').startsWith('auto') ? 'auto' : MODES[applyMode] ? applyMode : 'attended');
export const modeOf = (applyMode) => MODES[modeKey(applyMode)];
