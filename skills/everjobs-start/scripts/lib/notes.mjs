// What changed in an update, for a person whose state is older than it. A running watcher stops when the code changes (this file
// too), and `J watch` does not start again until the agent has said the notes and run `J notes seen`; `J report` and `J work` in the
// person's turn show them too. A new state starts with every note seen (store.mjs). When an update changes what a person should
// check, or what the skill does for them, add a note with the next id.
export const NOTES = [
  { id: 1, lines: [
    'I now answer visa and work-permit questions for each job using your note and the job’s location. Answers about the right to work or a visa now hold for one job only; I removed any saved ones that were reused across jobs.',
    'Minimum pay is no longer a setting. Tell me your minimum pay and I’ll add it to your note, which I read when I review each job.',
    'Fully auto apply now agrees to privacy notices and terms, including arbitration, without asking first.',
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
    'I now use five short writing defaults and tailor each draft to the job. A draft you approve stays with that application.',
    'Your old writing samples stay private. If you approve excerpts, up to 200 of your words can go to Claude Opus or, with paid writing, to Tenjin’s writer. You can ask me to stop sharing at any time.',
  ] },
];
export const LATEST_NOTE = NOTES[NOTES.length - 1].id;
export const NOTES_NEXT = 'Say this list in the chat first, as printed, then run J notes seen.';
export const notesUnseen = (state) => NOTES.some((n) => n.id > (state.notesSeen || 0));

export function notesText(state) {
  const lines = NOTES.filter((n) => n.id > (state.notesSeen || 0)).flatMap((n) => n.lines);
  return lines.length ? ['What changed in this update:', ...lines.map((l) => `- ${l}`)].join('\n') : null;
}
