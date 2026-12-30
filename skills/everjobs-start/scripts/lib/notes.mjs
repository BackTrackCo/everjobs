import { FROM_THEIR_WORDS } from './modes.mjs';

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
    'I now apply in sets of 8, best first, instead of 10. The total stays the same.',
  ] },
  { id: 10, lines: [
    'Before I send a form, I now read it back and fix what is wrong. If a required field is still blank, I do not send it.',
    'The pay you want now lives in your note. If a form requires pay, I follow your instructions for that job. By default I use your target or the midpoint of the posted range for that office, whichever is higher, staying within the advertised limits. With only a starting rate or a ceiling, I respect that limit. You can tell me to handle any job, company or location differently. I keep a private minimum private unless you ask me to share it. The writer (Claude Opus or, with paid writing, Tenjin’s writer) now gets your whole note about the search with every form.',
    'My report now shows the values I chose or wrote on each form that went out. Ask me what an application said, and I show every field and where it came from. If I cannot tell whether one went out, I say so and never send it again on my own. Say "pause" and nothing goes out, no form and no intro email, until you tell me to start again.',
  ] },
  { id: 11, lines: [
    'With no saved job count, I look for up to 20 jobs in the first round and 5 each round after that. If you saw 24 and 8 before, that default is 20 and 5 again. These numbers also limit how many applications I can send automatically. A number you saved, or your choice of no limit, stays in place.',
    'Hiring managers start at your 5 best jobs each week. If you saw 8 before, that default is 5 again. A weekly number that is already saved stays, also an 8 I saved for you as the default. Tell me the number you want to change it.',
    'I still apply in sets of 8, best first.',
  ] },
  { id: 12, lines: [
    'Your own words now decide what I do with each job: apply on my own, get it ready for your review, only show it to you, or skip it. Say it as you would to a person, such as "apply in Toronto, prepare San Francisco for my review, just show me New York". Before I apply on my own to a job I saved earlier, I read it again with your words.',
    'If I send automatically for you, I now do it while we talk too, not only when you are away. Say "pause" to stop, or "show me every one first" to go back to a yes for each.',
    `If I send automatically for you, this is new: ${FROM_THEIR_WORDS} Tell me if you want me to ask you first. Nothing changes for texts I write, like "Why us?".`,
    'If I only find jobs for you, I now list each one with its link and my reason. I write no answers and open no page for a job unless you pick it.',
  ] },
  { id: 13, lines: [
    'Once a day I now check that the boards of your saved jobs still list them, and I take a job out if it closed. If you picked it or I asked you about it, I tell you why, and you can ask me to try it anyway.',
  ] },
  { id: 14, lines: [
    'With no saved job count, I now bring you 5 jobs at the start and 5 each round, and each search looks as far as it can, however many are waiting. A number you saved, or your choice of no limit, stays in place.',
    'I no longer stop at a first list for you to pick from. Jobs you did not pick then can come back. Nothing is sent without your yes unless you turned on sending automatically.',
  ] },
];
export const LATEST_NOTE = NOTES[NOTES.length - 1].id;
export const NOTES_NEXT = 'Say this list in the chat first, as printed, then run J notes seen.';
// The lines an upkeep step said (state.upkeepSaid) join the same list, under the release notes, and `J notes seen` clears them too.
export const notesUnseen = (state) => NOTES.some((n) => n.id > (state.notesSeen || 0)) || (state.upkeepSaid || []).length > 0;

export function notesText(state) {
  const lines = [...NOTES.filter((n) => n.id > (state.notesSeen || 0)).flatMap((n) => n.lines), ...(state.upkeepSaid || [])];
  return lines.length ? ['What changed in this update:', ...lines.map((l) => `- ${l}`)].join('\n') : null;
}
