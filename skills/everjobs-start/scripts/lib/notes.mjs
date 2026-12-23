import { PAY_SENDS, allows } from './modes.mjs';
import { WANTED_PAY } from './sheet.mjs';

// What changed in an update, for a person whose state is older than it. `J report` and `J work` in the person's turn show them until
// the agent runs `J notes seen`; an unattended run gets none, so they wait for the person. A new state starts with every note seen (store.mjs). When an update changes what a person should
// check, or what the skill does for them, add a note with the next id.
export const NOTES = [
  { id: 1, lines: [
    'I now answer visa and work-permit questions for each job using your note and the job’s location. Answers about the right to work or a visa now hold for one job only; I removed any saved ones that were reused across jobs.',
    'Minimum pay is no longer a setting. Tell me your minimum pay and I’ll add it to your note, which I read when I review each job.',
    'When I send applications on my own, I agree to privacy notices and terms, arbitration too, only if you said I can.',
  ] },
  { id: 2, lines: [
    'I now apply in sets of 10, best first, so the first goes in early. The sets only pace the work; the total stays the same.',
    'I now write intros and emails only to people hiring for your kind of role.',
  ] },
  { id: 3, lines: [
    'I now greet a person by name only when their post or record gives it, and I sign every email with your first name.',
    'You can remove individual writing rules. Your own rules have no size limit.',
  ] },
  { id: 4, lines: [
    'When I ask you to add money, I now show your balance and ask only for what you need on top of it.',
    'I now show your saved search plan at the start. It is information, so there is nothing to answer.',
    'I now take your name, email, phone number, LinkedIn and GitHub from your saved resume before I ask.',
    'Long searches and lookups now run in the background while we talk.',
  ] },
  { id: 5, lines: [
    'Job Search now lives in its own repository, BackTrackCo/everjobs, as a Claude Code plugin, and new versions come from there. To get a new version, ask me to update the everjobs plugin.',
  ] },
  { id: 6, lines: [
    'I now fill more applications at once: one at a time for each company, not one at a time for each hiring site.',
    'When a bot check stops a form I filled, I leave the form open in Chrome for you: finish the check, press submit and tell me. I wait at least 30 minutes before I apply on that site again, and other sites go on.',
  ] },
  { id: 7, lines: [
    'On forms I read from now on, I never confirm on my own that you did not use AI. The first time a form requires it, I ask you once how to answer, and I keep your answer for every form.',
  ] },
  { id: 8, lines: [
    'I now use five short writing defaults and tailor each draft to the job. A draft you approve stays with that application.',
    'Your old writing samples stay private. If you approve excerpts, up to 200 of your words can go to Claude Opus or, with paid writing, to Tenjin’s writer. You can ask me to stop sharing at any time.',
  ] },
  { id: 9, lines: [
    'With no saved job count, I now look for up to 24 jobs in the first round and 8 each round after that, up from 20 and 5. These numbers also limit how many applications I can send automatically. Your saved number or choice of no limit stays in place.',
    'I now apply in sets of 8, best first, instead of 10. The total stays the same.',
    'If you already chose a number of jobs for hiring managers each week, it stays. Only a new choice starts at 8.',
  ] },
  { id: 10, lines: [
    'Before I send a form, I now read it back and compare every field with what you approved. A site may write your city its own way, such as with its country: I send it only when both name the same place. If anything else differs, or I could not read all of it, I do not send it.',
    'The pay you want now lives in your note. If a form requires pay, I follow your instructions for that job. By default I use your target or the midpoint of the posted range for that office, whichever is higher, staying within the advertised limits. With only a starting rate or a ceiling, I respect that limit. You can tell me to handle any job, company or location differently. I keep a private minimum private unless you ask me to share it. When a form requires the pay you want, the writer (Claude Opus or, with paid writing, Tenjin’s writer) now gets your whole note about the search.',
    'My report now shows the values I chose or wrote on each form that went out. Ask me what an application said, and I show every field and where it came from. If I cannot tell whether one went out, I say so and never send it again on my own. Say "pause" and nothing goes out, no form and no intro email, until you tell me to start again.',
    `If I send automatically for you, this is new: ${PAY_SENDS} Tell me if you want me to ask you first. Nothing changes for the other answers I write.`,
  ] },
];
export const LATEST_NOTE = NOTES[NOTES.length - 1].id;
// Before note 10 every new answer waited for a yes, so a pay the skill picked waits, in sending automatically, until the person was told. Someone
// who lets new answers go out was never promised that wait.
const PAY_NOTE = 10;
export const PAY_UNTOLD = 'pay_change_unseen';
export const PAY_UNTOLD_LINE = 'Applications with a pay answer wait until you see what changed about pay: open a chat with me and I show you.';
export const payUntold = (state, profile, job) => (state.notesSeen || 0) < PAY_NOTE && profile.applyMode === 'auto_no_new' && !allows(profile, 'answers') && ((job.sheet || {}).fields || []).some((f) => f.src === WANTED_PAY);
export const payNewsWaits = (state, profile) => Object.values(state.jobs || {}).some((j) => j.status === 'apply_ready' && payUntold(state, profile || {}, j));
export const NOTES_NEXT = 'Say this list in the chat first, as printed, then run J notes seen.';
// The lines an upkeep step said (state.upkeepSaid) join the same list, under the release notes, and `J notes seen` clears them too.
export const notesUnseen = (state) => NOTES.some((n) => n.id > (state.notesSeen || 0)) || (state.upkeepSaid || []).length > 0;

export function notesText(state) {
  const lines = [...NOTES.filter((n) => n.id > (state.notesSeen || 0)).flatMap((n) => n.lines), ...(state.upkeepSaid || [])];
  return lines.length ? ['What changed in this update:', ...lines.map((l) => `- ${l}`)].join('\n') : null;
}
