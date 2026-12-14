// The four ways the skill applies, each described once. The setup message, the question that changes it, the saved plan and the line
// said back after setup read these. `name` labels the option in the question; `say` finishes "I ..." and lists the way in the setup
// message; `back` is how the line said back after setup tells the person what happens next; `kept` ends the reply to the pick ("On it.
// I'm getting these 3 ready: ..."). `ownSite` is true when they apply on the
// employer's own site; `pick` is true when setup ends at a pick, false when they skipped it (`J start record --no-pick`) and null on a
// later change; `testForm` is true while no test form (dry run) is confirmed.
const OWN_SITE = ", on the company's own site";
export const MODES = {
  open_only: {
    name: 'Find the jobs',
    say: 'find the jobs that fit and show them to you',
    back: () => "I'll find jobs and show them to you, and I won't bring up applying again. Just ask when you want me to.",
    kept: () => "I'll open each one's page for you, and you apply there.",
  },
  fill_only: {
    name: 'Fill them, you press submit',
    say: 'fill out the forms in your browser, and you press submit',
    back: ({ ownSite }) => `I'll fill each form in your browser${ownSite ? " on the company's own site" : ''} and stop before submit. You check it and press submit.`,
    kept: () => "I'll fill each one in your browser and stop before submit.",
  },
  attended: {
    name: 'Fill and send after your yes',
    say: 'fill them out, show you, and send each one after your yes',
    back: ({ ownSite }) => `I'll fill each one in, show you, and send it after your yes${ownSite ? OWN_SITE : ''}.`,
    kept: () => "I'll show you each one before I send it.",
  },
  // auto_no_new. Only a strong fit (a fit job at the unattended bar) inside the rules, whose form uses no new answer and no legal term, goes
  // out with no yes; every other job waits for the person, a picked one too. Before the first unattended send there is a test form (a dry run).
  auto: {
    name: 'Send automatically',
    say: 'send strong fits on my own, and ask you about anything new',
    back: ({ ownSite, pick, testForm }) => `${pick === true ? "After you pick, I'll send the ones you keep that are strong fits" : `I'll ${pick === false ? 'skip the pick and ' : ''}send strong fits for the roles and places you gave me`}${ownSite ? OWN_SITE : ''}, when they only use answers you've already okayed. The rest wait for your yes.${testForm ? " Before the first one goes out, I'll show you one filled form so you can see how I answer." : ''}`,
    // `waits` names the kept jobs that wait for the person's yes ("Acme and Beta"), `all` is true when every kept job does.
    kept: ({ testForm, waits = '', all = false }) => (all
      ? "I'll show you each one before I send it."
      : `${waits ? `${waits} will wait for your yes. ` : ''}${testForm ? "Before the first one goes out, I'll show you one filled form." : `I'll send ${waits ? 'the others' : 'each one'} on my own, and ask you first when a form needs something I don't know.`}`),
  },
};
// The order the setup message lists them in: the least first.
export const MODE_ORDER = ['open_only', 'fill_only', 'attended', 'auto'];
// What `J start record --mode` takes for each one.
export const RECORD_MODE = { open_only: 'open_only', fill_only: 'fill_only', attended: 'attended', auto: 'auto_no_new' };
export const modeKey = (applyMode) => (String(applyMode || '').startsWith('auto') ? 'auto' : MODES[applyMode] ? applyMode : 'attended');
export const modeOf = (applyMode) => MODES[modeKey(applyMode)];
