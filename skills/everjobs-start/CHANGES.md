# Changes

## Unreleased

The job search is rebuilt. It keeps its name and the command `/everjobs-start`.

When you update:

- A session that was open during the update stops its job search. Start a new session. Applications that the old session has in work are waited for.
- Your jobs, your resume and what you sent come over, and the old files stay as they are. Nothing is sent until your moved settings are checked.
- If it sent applications on its own before, it still does, at your number for each period, and shows you first what it showed you first before. Where you applied on job sites yourself, or asked to be asked about them, that stays. It stops and shows you each form when you never confirmed a first one, or when your earlier limits did not match your search. One sentence from you changes that. Emails are shown to you first.
- Saved jobs are read and scored again. Forms that waited keep their answers, and a yes you gave holds when the form still takes the same answers.
- A search that ran by itself goes on at the same pace while a session is open.
- Saved contacts, events, hiring posts and their drafts come over. A referral that you wait for still holds that company.
- The company job boards that you follow and your past searches come over.

What is different:

- What you want is one document in your own words. There are no settings menus and no consent record: the first setup and later questions, such as the yes for a form, ask with question cards, and your answers go into the document. You can always answer a card in your own words. Lines at its top (how to send, how many, who never, who to ask about) are checked by code before each send.
- The first time is four short messages. Then the best jobs are shown and you pick the ones it goes after, unless you ask it to fill or send from the start. The default is up to 20 jobs on the first day, then 5 a day.
- Setup asks nothing you already answered, and offers freelance or contract work, off unless you ask for it. Up to 6 jobs come in one list when the search is done, each with its link and a short reason, and "all" means the jobs you see there.
- A job you pick is made ready, also one that was set aside, and past your number a day. Sending keeps that number.
- No question or answer on a form is blocked for its words. A form that needs your driver's license, birth date or an ID number asks you like any other question. A password is never filled.
- It searches each day while a session is open, unless you say otherwise, such as "only when I ask" or "every 2 hours". To search while no session is open, tell it when, and it sets up a scheduled search on your computer.
- A form is checked before and after it is filled, and each send keeps a record of what went out.
- Paid sources are offered once, and EverVerb's own spending limits hold for them. What you paid for before stays on. A LinkedIn profile link can be read as your resume, after your yes to its price.
- A second resume can serve one kind of job, and a form that asks for a cover letter file gets one.
- The paid writer is gone. Text samples go into your document as examples of how you write.
- Forms are answered from everything you said, in your document and your resume. You are asked only what they don't settle. Correct what you said, and every form that is not sent yet gets the new answer first.
- A list on a form that still holds your typed words, with nothing picked, now reads as empty, so the form is not sent with that list blank.
- Long forms are read whole: a long school list no longer hides the questions after it. When a list does not hold your school, the form's own "Other" or "Not listed" is taken.
- A saved job is closed when its board no longer lists it or its application page says it is closed. Boards are read once a day, before jobs are listed, and a board that is down removes nothing. A job that its board lists again comes back when a search or a pasted link finds it there, or the daily read does for one you picked or were asked about. You can also ask for it. The report names one you picked or were asked about, with the reason. A form that is being filled, or may be out, is left alone.
- A form that is read again keeps the choices of a list it did not open again, so you are not asked for the same agreement twice.
- `--help` and `-h` on any `J` command print its usage and change nothing: no state or update check is written.

## 0.1.0

First release of Job Search.

- Find and review jobs from company boards, Hacker News and the web, with optional paid sources through Tenjin. Add your pay preferences to your note.
- Applications go in sets of 10, best first, so the first one goes in early; the sets pace the work and never lower the total.
- Choose whether to apply yourself, have the skill fill forms, approve each application or let it send on its own, and whether it may agree to terms or send answers it writes.
- Find hiring contacts and draft introductions, only with people hiring for your kind of role. You send referral messages yourself, or ask the agent to send them.
- Track applications and opt in to company event updates.
- Write emails that greet by name only when the post or your record gives it and sign with your first name. The writer reads the whole post, follows a guide to sounding less like AI with default rules you can remove, and can match the style of a writing sample you give it.

The search sources, the search rounds and the contact rules build on [vraspar/find-jobs](https://github.com/vraspar/find-jobs).
