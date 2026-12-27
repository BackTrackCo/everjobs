# Changes

## Unreleased

- Say how long applications wait after a bot check and whether the whole hiring site or only that company waits, and whether an application that went out unchecked stops all sending or holds only its company. Without a word from you both stay as before.
- A job that your search stored is read before it is set aside, also when its title looks wrong.
- Two changes to your profile at the same moment are both kept: a fact you give while your resume link loads is no longer lost.
- With no saved number, you get up to 5 jobs a day, and hiring managers start at the 5 best jobs each week (not 8). A saved number stays. Applications still go in sets of 8.
- While you wait for a search, see good matches with their links as each group of jobs is checked, before the full list.
- A form that is filled, or that stopped for you (a login, a missing fact), no longer uses up a place on later days, so new forms keep being prepared, and sending automatically keeps going until your number is sent.
- No watcher runs in the background any more. When the work is done, one scheduled task of Claude Code is set for the next time something is due, and you are told when. It runs only while the session is open.
- The time of the next search and the number of new jobs it brings are chosen by Claude inside what you said, not by a fixed schedule. A number you saved is the most for each day, or for each week when you search less often than daily. Without other words from you, there is at least one search each day. The number of subagents at once can change from one search to the next.
- The setup no longer asks how often to search or how many jobs to bring: say it in your own words, or nothing. A saved interval and count are written into your note once, as one sentence. You can also say how much of your Claude usage may be used.
- Say how much may be spent on paid work, in all or on one kind of it ("only $2 a month on searches"). A paid call whose expected price would take you over your amount is not made, and you are told once. With no amount said, nothing changes.
- A hiring post is no longer dropped for its words: "my DMs are open" or "for hire" in a real job offer hid it from you. One post missed in a review no longer sends the whole batch back.
- A form that shows an error after submit is reported as not sent and held, also through later rebuilds, and a required question the page names is asked. Only a clear success page counts as submitted.
- Read forms with one fixed read-only page script: see the required star on forms that draw it with styling only, such as Ashby, get long questions and options whole, ask about a field whose mark could not be seen (a choice question with no star counts as optional once another choice question on the form shows one), except a voluntary demographic one, which stays empty unless your saved words answer it. Every check now compares the whole question: an answer saved under a question that was cut at 100 characters no longer counts for it, so it is asked once more.
- Both writers use the same five removable defaults and guidance for each type of writing. The bundled rewriting guide and separate style summary call are gone.
- Letters can end on the contribution. Outreach makes one simple request. Project stories stop at the result, and technical answers focus on one example and how you checked it.
- Review the actual words a writer can see before sharing any sample, including one saved in a previous version.
- Check generated answers and messages for unsupported figures and copied passages.
- Read every filled form back in its own tab before it is sent. A required field that is still blank stops the send, and so does a page that is not this job's own posting.
- Keep a record of each application that went out: every field with its source, the file, the letter and the employer's confirmation. An application with an unknown outcome is said as unknown and never sent again on its own. "Pause" stops all sending, intro emails too.
- Take your yes only for forms that were on a card: "send all" covers the cards shown so far, not the rest.
- Pick the pay for each form that requires one from your note and the posting, and show it with the reason. When you send automatically, a clear pay goes out without your yes, and an unclear one waits. The pay saved for all forms moves into your note. The agent reads its currency from your words, says which one it took, and asks only when it is unclear.
- Estimate paid calls using the current instructions, approved excerpts and contact posting text.
- When you start the skill, it reads its own guide files without asking you.
- A form page that the skill does not trust, such as one that asks for money, stops that job, and you are told why.

## 0.1.0

First release of Job Search.

- Find and review jobs from company boards, Hacker News and the web, with optional paid sources through Tenjin. Add your pay preferences to your note.
- Applications go in sets of 10, best first, so the first one goes in early; the sets pace the work and never lower the total.
- Choose whether to apply yourself, have the skill fill forms, approve each application or let it send on its own, and whether it may agree to terms or send answers it writes.
- Find hiring contacts and draft introductions, only with people hiring for your kind of role. You send referral messages yourself, or ask the agent to send them.
- Track applications and opt in to company event updates.
- Write emails that greet by name only when the post or your record gives it and sign with your first name. The writer reads the whole post, follows a guide to sounding less like AI with default rules you can remove, and can match the style of a writing sample you give it.

The search sources, the search steps and the contact rules build on [vraspar/find-jobs](https://github.com/vraspar/find-jobs).
