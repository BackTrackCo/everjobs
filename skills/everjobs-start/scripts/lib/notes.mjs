// What changed in an update, for a person whose state is older than it. A running watcher stops when the code changes (this file
// too), and `J watch` does not start again until the agent has said the notes and run `J notes seen`; `J report` and `J work` in the
// person's turn show them too. A new state starts with every note seen (store.mjs). When an update changes what a person should
// check, or what the skill does for them, add a note with the next id.
export const NOTES = [
  { id: 1, lines: [
    'I now answer visa and work-permit questions for each job using your note and the job’s location. Answers about the right to work or a visa now hold for one job only; I removed any saved ones that were reused across jobs.',
    'Minimum pay is no longer a setting. Tell me your minimum pay and I’ll add it to your note, which I read when I review each job.',
    'Legal terms on a form, such as privacy notices and arbitration, always wait for your own yes.',
  ] },
  { id: 2, lines: [
    'I now apply in sets of 10, best first, so the first goes in early. The sets only pace the work; the total stays the same.',
    'I now write intros and emails only to people hiring for your kind of role.',
  ] },
  { id: 3, lines: [
    'I now greet a person by name only when their post or record gives it, and I sign every email with your first name.',
    'My writing now follows six default rules, one of them a guide to sounding less like AI. You can ask me to turn off any of them, and your own rules have no size limit.',
    'Give me a sample of your own writing and I’ll match its style. I use only how it sounds, never its facts.',
  ] },
  { id: 4, lines: [
    'When I ask you to add money, I now show your balance and ask only for what you need on top of it.',
    'I now take your name, email, phone number, LinkedIn and GitHub from your saved resume before I ask.',
    'You can now use your resume as a writing sample, so the writer matches its words and tone.',
    'Long searches and lookups now run in the background while we talk.',
  ] },
  { id: 5, lines: [
    'Job Search now lives in its own repository, BackTrackCo/everjobs, as a Claude Code plugin, and new versions come from there. To get a new version, ask me to update the everjobs plugin.',
  ] },
  { id: 6, lines: [
    'Setup is now two short messages you answer in your own words, and I say back what I understood before the first search. If you only work remote, you can skip the city.',
    'The first search now stops so you can pick the jobs you want. Nothing is filled in or sent before you pick. Then one set of questions covers referrals and any answers the forms need.',
    'Jobs ready for your yes now come in one question, with what goes out in your name. After a few you okayed with no changes, I may offer to send the next ones on my own.',
    'If you had me send applications with answers I wrote, you now have Send automatically: it sends only applications that use answers you’ve already okayed, and asks you about anything new.',
    'If you stay free, I ask about paid extras at most twice: once at setup, and once after your first pick.',
    'After the first report, each message tells you only what is new since the last one, and a day with nothing new gets no message. Your phone gets at most one push a day, only when something needs you.',
    'If I stop because the session closed, Chrome closed or a site blocked me, I tell you once and say what to do.',
    'When you tell me a company has not replied yet, I ask you again 14 days later.',
  ] },
];
export const LATEST_NOTE = NOTES[NOTES.length - 1].id;
export const NOTES_NEXT = 'Say this list in the chat first, as printed, then run J notes seen.';
export const notesUnseen = (state) => NOTES.some((n) => n.id > (state.notesSeen || 0));

export function notesText(state) {
  const lines = NOTES.filter((n) => n.id > (state.notesSeen || 0)).flatMap((n) => n.lines);
  return lines.length ? ['What changed in this update:', ...lines.map((l) => `- ${l}`)].join('\n') : null;
}
