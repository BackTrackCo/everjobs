// The four ways the skill applies, each described once. Every surface reads these: the setup message and its question, the saved plan,
// the plan said back, the report, the notes and the board. `say` finishes "I ..."; `list` and `job` are the board's notes under a list
// of jobs and under one job; `track` is the steps a kept job goes through on the board; `ready` is how the report names a ready job
// that needs no yes.
export const MODES = {
  open_only: {
    board: 'open',
    name: 'Find the jobs',
    say: 'find the jobs that fit and show them to you',
    list: 'I open these for you with the answers ready to copy.',
    job: 'I’ll open it for you with the answers ready.',
    track: ['Kept', 'Answers', 'You apply'],
    ready: 'ready for you to apply',
  },
  fill_only: {
    board: 'fill',
    name: 'Fill them, you press submit',
    say: 'fill out the forms in your browser, and you press submit',
    list: 'I fill these in Chrome. You check each one and press Submit.',
    job: 'I’ll fill it in Chrome. You press Submit.',
    track: ['Kept', 'Answers', 'Filled', 'You submit'],
    ready: 'to be filled, you press submit',
  },
  attended: {
    board: 'ask',
    name: 'Fill and send after your yes',
    say: 'fill them out, show you, and send each one after your yes',
    list: 'I prepare these and ask you before I send any.',
    job: 'I’ll ask you before I send this one.',
    track: ['Kept', 'Answers', 'Your yes', 'Sent'],
    ready: 'applying next',
  },
  // auto_no_new; an older auto_write profile reads as this one too.
  auto: {
    board: 'auto',
    name: 'Send on my own',
    say: 'send them on my own whenever I can, and ask you when I\'m missing something',
    list: 'I send strong fits that match your rules. The others wait for your yes.',
    job: 'It goes out on its own only if it matches your rules.',
    // "Your yes" goes before "Sent" only on a job that waits for one.
    track: ['Kept', 'Answers', 'Sent'],
    ready: 'applying next',
  },
};
// The order the setup message lists them in: the least first.
export const MODE_ORDER = ['open_only', 'fill_only', 'attended', 'auto'];
// What `J start record --mode` takes for each one.
export const RECORD_MODE = { open_only: 'open_only', fill_only: 'fill_only', attended: 'attended', auto: 'auto_no_new' };
export const modeKey = (applyMode) => (String(applyMode || '').startsWith('auto') ? 'auto' : MODES[applyMode] ? applyMode : 'attended');
export const modeOf = (applyMode) => MODES[modeKey(applyMode)];
