# Changes

## Unreleased

- The skill's own watcher is gone, with `J watch` and `J arm`. Claude now sets up what wakes your search, from your words on how often, in the way that fits where it runs, and tells you what it needs to run. A chat that was open during the update gets one line that says so. An open chat now waits for work itself, unless you said to act only when asked.
- Work that one chat is doing, a search or anything else, is no longer handed to a second one for 20 minutes.
- Ask for a daily search that starts by itself at a set time: Claude sets it up on your yes, in the way that fits where it runs, and tells you what must be running for it.
- No more referral follow-up: nobody asks after 7 days whether a referral is in, and `J referral message` and `draft` are gone. Jobs at a company you listed still wait until you say the referral is in, or to apply without it. Ask for a message to your referrer in chat at any time.
- With paid sources on, a job search can also search LinkedIn, about 0.3¢ a search, when the router has that search. When the free search for an employer's page finds none, the posting is asked for its apply link, about 0.3¢. A LinkedIn listing is read by the posting tool, and by the page reader only while the router does not offer it. The month estimate counts the added searches, and an older setup is told once. The review lists saved jobs and past applications that could be the same job.
- The search of company boards also reads Teamtailor, Workable, Recruitee and Pinpoint.
- The free search can also read unemployment.center, a job search site.
- The free search also stores postings from company career sites on about 100 more hiring systems (Workday, SuccessFactors, Personio and others), from a public daily list. They are marked "not confirmed open". The free search downloads more: a first one about 300 to 360 MB with narrow search words and about 1.3 GB with wide ones, and one on a later day about 200 to 400 MB, where it was about 50 to 175 MB. Node 20 cannot read that list.
- A list on a form that still holds your typed words, with nothing picked, now reads as empty, so the form is not sent with that list blank.
- A saved job is closed when its board no longer lists it or its application page says it is closed. Boards are read once a day, when the work list runs, and a board that is down removes nothing. A job that its board lists again comes back when a search or a pasted link finds it there, or the daily read does for one you picked or were asked about. You can also ask for it. The report names one you picked or were asked about, with the reason. A form that is being filled, or may be out, is left alone.
- Long forms are read whole: a long school list no longer hides the questions after it, and in a city or school box a suggestion gets clicked. When a list does not hold your school, the form's own "Other" or "Not listed" is taken.
- A form that is read again keeps the choices of a list it did not open again, so you are not asked for the same agreement twice.
- `--help` and `-h` on any `J` command print its usage and change nothing: a command such as `start record --help` no longer saves a setup, and no state or update check is written.
- The search guide now says that the free search keeps only jobs whose title contains one of its title entries as a whole.
- Say in your own words what to do with each kind of job: "apply in Toronto, prepare San Francisco for my review, just show me New York". Sending automatically now also works while you chat. Your old limits (title words, sites, lowest score) go into your note, and saved jobs are read again before anything goes out on its own. Picking a job means you want it: it goes out on its own only when the review says send, and otherwise it waits for your yes. Newly found recruiter posts and unnamed companies no longer wait for you unless you ask for that. With "Find the jobs", you get a list with links. Picking a job opens its page, and no form is written.
- When you review intro emails, you can choose none. Drafts you leave unchecked stay skipped even if you turn on automatic sending later.
- Say what you want in your own words, at any time. When your words can be read two ways, everjobs asks. When it cannot do what you want, it says so and names the closest thing it can do.
- A job that your search stored is read before it is set aside, also when its title looks wrong.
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
