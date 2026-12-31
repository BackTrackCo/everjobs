# Changes

## Unreleased

- A list on a form that still holds your typed words, with nothing picked, now reads as empty, so the form is not sent with that list blank.
- A saved job is closed when its board no longer lists it or its application page says it is closed. Boards are read once a day, when the work list runs, and a board that is down removes nothing. A job that its board lists again comes back when a search or a pasted link finds it there, or the daily read does for one you picked or were asked about. You can also ask for it. The report names one you picked or were asked about, with the reason. A form that is being filled, or may be out, is left alone.
- Long forms are read whole: a long school list no longer hides the questions after it, and in a city or school box a suggestion gets clicked. When a list does not hold your school, the form's own "Other" or "Not listed" is taken.
- A form that is read again keeps the choices of a list it did not open again, so you are not asked for the same agreement twice.
- `--help` and `-h` on any `J` command print its usage and change nothing: a command such as `start record --help` no longer saves a setup, and no state or update check is written.
- The search guide now says that the free search keeps only jobs whose title contains one of its title entries as a whole.
- Say in your own words what to do with each kind of job: "apply in Toronto, prepare San Francisco for my review, just show me New York". Sending automatically now also works while you chat. Your old limits (title words, sites, lowest score) go into your note, and saved jobs are read again before anything goes out on its own. Picking a job means you want it: it goes out on its own only when the review says send, and otherwise it waits for your yes. Newly found recruiter posts and unnamed companies no longer wait for you unless you ask for that. With "Find the jobs", you get a list with links. Picking a job opens its page, and no form is written.
- When you review intro emails, you can choose none. Drafts you leave unchecked stay skipped even if you turn on automatic sending later.
- Say what you want in your own words, at any time. When your words can be read two ways, everjobs asks. When it cannot do what you want, it says so and names the closest thing it can do.
- everjobs picks which saved jobs are worth reading for what you want, and tells you how many it did not read. It no longer reads every stored job.
- The first list is written from everything saved about each job: the date it was posted, the pay as the posting gives it, full-time or contract, warnings, and whether it is only a possible fit.
- When something new waits for you, everjobs decides if it is worth a notification and says what it is, in place of a ready-made line.
- everjobs writes your report itself, and what it says after a pick, a yes or a send. These are no longer ready-made lines.
- Messages to a hiring manager or a poster are written when you ask for one, not for every contact it finds.
- Filling a form no longer copies the whole form out twice: the check names only what is blank or different.
- Say you will attach the resume or fill in a field yourself, and a form that you submit is left ready with that open. A form that everjobs submits never goes out with a required field blank, or with a field blank that has an answer you approved, also when the site calls it optional.
- Forms are answered from everything you said: your note, your facts and your resume. You are asked only what they don't settle. Say you live in Toronto and want jobs in San Francisco, and a form's relocation question is answered. Correct what you said, and every form that is not sent yet gets the new answer first. With automatic sending, these answers go out without asking again, and an unclear one holds that application. After this update, each form that waits is filled out once more before it goes out, and the texts you approved stay.
- Two changes to your profile at the same moment are both kept: a fact you give while your resume link loads is no longer lost.
- Ask for "6 jobs for now" and only this round changes: later rounds keep your number, or the usual 5.
- With no saved number, the first round takes up to 20 jobs and each round after it up to 5 (not 24 and 8), and hiring managers start at the 5 best jobs each week (not 8). The setup choices are 20 and 5, 40 and 10, and 80 and 20. A saved number stays. Applications still go in sets of 8.
- Setup starts with your resume, with no checks before it, and asks nothing you already answered. The jobs come in one list when the search is done, each with its link and a short reason, and "all" means the jobs you see there. The others stay saved: ask to see them on any later day, also the ones it dropped, and pick any of them.
- What you say once is used on every form, also the ones that already wait: a visa, moving, a start date, your words for voluntary demographic questions. You get the whole question with every choice, and only when what you said does not settle it.
- No question or answer on a form is blocked for its words. A form that needs your driver's license, birth date or an ID number asks you like any other question.
- Setup offers freelance and contract work, off unless you ask for it, and no question about it comes later. Ask for it at any time.
- A form that is filled, or that stopped for you (a login, a missing fact), no longer uses up a place in the next rounds, so new forms keep being prepared, and sending automatically keeps going until your number is sent.
- The watcher no longer wakes your session every 20 minutes for the same unchanged work.
- A hiring post is no longer dropped for its words: "my DMs are open" or "for hire" in a real job offer hid it from you. One post missed in a review no longer sends the whole batch back.
- A form that shows an error after submit is reported as not sent and held, also through later rebuilds, and a required question the page names is asked. Only a clear success page counts as submitted.
- Read forms with one fixed read-only page script: see the required star on forms that draw it with styling only, such as Ashby, get long questions and options whole, ask about a field whose mark could not be seen (a choice question with no star counts as optional once another choice question on the form shows one), except a voluntary demographic one, which stays empty unless your saved words answer it.
- Both writers use the same five removable defaults and guidance for each type of writing. The bundled rewriting guide and separate style summary call are gone.
- Letters can end on the contribution. Outreach makes one simple request. Project stories stop at the result, and technical answers focus on one example and how you checked it.
- Review the actual words a writer can see before sharing any sample, including one saved in a previous version.
- Read every filled form back in its own tab before it is sent. A required field that is still blank stops the send, and so does a page that is not this job's own posting.
- Keep a record of each application that went out: every field with its source, the file, the letter and the employer's confirmation. An application with an unknown outcome is said as unknown and never sent again on its own. "Pause" stops all sending, intro emails too.
- Take your yes only for forms that were on a card: "send all" covers the cards shown so far, not the rest.
- Pick the pay for each form that requires one from your note and the posting, and show it with the reason. When you send automatically, a clear pay goes out without your yes, and an unclear one waits. The pay saved for all forms moves into your note. The agent reads its currency from your words and asks only when it is unclear.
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

The search sources, the search rounds and the contact rules build on [vraspar/find-jobs](https://github.com/vraspar/find-jobs).
