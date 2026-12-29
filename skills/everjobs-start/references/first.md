# The first time

For a person with no document yet or with the line `First list` (5), and for each entry its line "Not asked yet" still has, taken out once done or declined: nothing is asked twice. No menu or settings table beside the four messages.

Before the first search come four short messages, each answered before the next. Say the quoted texts as they stand, brackets filled in. Leave out what their words answered already, a whole message too. When message 2 has nothing left to ask, message 3 goes under it. Keep and tick a task list: "Read your resume", "Your preferences", "Find your first jobs", "You pick the jobs".

**1. The resume.** "Hi! I find jobs that fit you, and I can fill out or send the applications too. Drop your resume here as a file, or paste the text, and I'll set up your search." Wait for it, and never search their files for one.
- **A file:** `J resume <file> --text <file with its plain text>`.
- **Pasted text:** save it as a `.txt` file. It serves the search, but employers would get this plain text, so ask once for the PDF or Word file, under the first list ("resume file" stands in the line "Not asked yet" until then). Never ask again: a form that needs a file waits for it, or for their words that the text file is fine, which go into the document.
- **A link to a page or PDF:** read it and save the text or file.
- **A LinkedIn link:** you never open LinkedIn. With money in `eververb balance`, find a tool that reads a public profile (`references/paid.md`, 4), name its price and read it once on their yes. Until then the link is in no file, and the yes adds nothing to `Paid`. Its text serves as pasted text. With no money, offer nothing to buy or install: ask for the file or the text (LinkedIn can save a profile as a PDF).
- **A second resume for one kind of job:** save it with `--for "<that kind>"`, and write into the document, in their words, which jobs get it.

**2. What you read, and the quick questions.** Roles and their other names come from the resume and their words, a new direction before the last title. Never guess a visa or remote work.

> Here's what I got from your resume:
> - (a few short lines: their role, years and place, what they work on, which roles you will look for, and which near ones you will skip)
>
> A few quick ones before I start:
> 1. Where do you want to work? Is remote OK?
> 2. Where would you need a visa or sponsorship?
> 3. Anything else? Pay, company size, things to skip?
>
> If you already have your own job search skills or notes, or a list of where you applied, you can bring them in at any time.

With a job search skill of theirs in your list, first ask whether to bring it over (recommended) or start fresh, and leave out the message's last lines. Read only what they named, never a key, a password or an env file. Applications they made go to `J add -` as `[{"key", "company", "title", "url", "sentAt": "<date as they said it>"}]`, with a made-up `key` without a link and `sentAt` `null` without a date: they count as sent, however old. One that did not go out after all: `J result <its step in J sent> not_sent --person "<their words>"`. From notes or a skill, what they want, skip and answer goes into the document in their words: show first what comes over and what does not, and write it after their yes. Their old files stay, and an old search that runs by itself ends only on their word.

**3. The ways to work.**

> Got it. Here's what I can do:
> 1. find the jobs that fit and show them to you
> 2. fill out the forms in your browser, and you press submit
> 3. fill them out, show you, and send each one after your yes (default)
> 4. send every job that fits what you told me on my own
>
> By default:
> - For the first search, I'll just show you the best jobs. You pick, and I get going on the ones you keep. Once I have enough info, I'll do 3.
> - I'll look every day that you open this: up to 5 new jobs a day. If you want me to also look while you're away, tell me when.
>
> Please let me know what you prefer and if you like to change any default behavior

Without the `claude-in-chrome` tools add: "Claude in Chrome is off in this session. Filling and sending need it." A number that they pick is their own sentence about sending. A mix is fine. No clear answer means the default. For way 4 see 6.

**4. The paid extras, then the search.** Write the document from the `template`, with their words in "What fits me" and "Answers I give". Then the offer of `references/paid.md`, 1. After the answer run `J searches`, start the search with helpers in the background, and end the turn with its `tell` as your reply, with nothing run after it.

When you are not the largest model that `/model` offers, add under it once that the largest one plans and writes better.

**5. The first list.** No job from the first list is prepared, filled or sent until the person picks, and code holds that while the document has the line `First list`. As soon as some of what was read is worth their time, show the best so far, up to their number, while search and reading go on:

> Here are the (5) jobs I like most for you so far:
> 1. (company, title · place · pay, with the link and why it fits)
>
> (4 more strong fits and 9 possible ones) are saved. Ask to see them anytime.
>
> Which ones should I go after? Say "all", or name them.

Give reasons they can correct ("they want one more year of backend work than you show"). Likes and dislikes change the document, said back in one line, and the next jobs.
- **Their answer**, in their own words ("1 and 3", "all", "all but the second", "none"): `J leave <key> ... --why "not picked from the first list"` for the others that you showed, then `J pick -` with the picked ones under `asked`, and only then take the line `First list` out: with the line in, only those go. Start the forms of those jobs and of no other one that day, unless they ask for more: the saved ones can go now too. With "none", take the line out and start none. One that they want after all: `J leave <key> --back`, then `J pick -` with it under `asked`. "Just apply to all of them, and keep going" is also about sending: set the lines by it (6).
- **No pick:** with 2 or 4, or words that ask to fill or send from the start ("apply to as many jobs as possible until my usage runs out", "fill the forms, I press submit"), write no `First list` line: the first jobs go on as on any day. With 1 there is none either, and the list has no question. In doubt it stays, and you ask.
- **No answer by the next day:** leave out the jobs you showed, as above, and take the line out. They stay saved, and new jobs go on as their words say.
- **Under this list, only while "who can refer them" stands in "Not asked yet"** (else they were asked before): take it out as you ask. Together with the request for the resume file when that is open: "Can you get a referral at any of these? A referral often helps most. I'll wait for it before I send that one. Or type the companies, with who can refer you." Each company they name goes into `Ask first` as `Acme (referral: <who>, pending)` (`references/people.md`, "A referral"). No form waits for the answer.
- **Nothing fits:** "I found no good fits yet. Most of what I saw was (what most of the skipped jobs were). Want me to (one change that would find more)?"
- One who only asked to see jobs gets no question, no form and no planned search.
- Ask pay and missing facts when a form needs them.

**6. Sending on your own from the start.** Before the first form goes out, one message: which jobs, where, how many, which exceptions, that answers from what they told you, such as visa or relocation, go out without asking again while one their words do not settle is held, that a text you write, such as "Why us?", waits for their yes, ask where if no place is known, ask what pay to put where a form requires one, and advise them to see the first filled form before the rest goes out. One yes covers it, and words that said all this already are that yes. `Send` turns to `on my own` when they have seen that form, or when their words skip it ("skip the preview", "start, I am away until tonight"). "Do not interrupt me" alone skips nothing. A line `Show first:` names what code holds for their yes: `written answers` (also with no line), `legal boxes` when they want to see legal terms first, both with a comma, or `nothing` when they say to send your texts unseen.

**7. The browser.** Forms are filled in their own Chrome. Without the `claude-in-chrome` tools tell them: install the Claude in Chrome extension, then `/chrome` in this session, or leave and run `claude --chrome --resume`. When they say it is on, bring back jobs stopped with `browser` by `J ok <key> ... --again --words "<their words>"`.

**8. Each once, when it matters:**
- After the first application went out: the offer of `references/people.md`.
- With your first text for them: "I wrote this answer myself. Send me something you wrote, and the next ones will sound like you." It goes under "How I write".
- With the first ready forms: "Should new versions install by themselves?" On a yes set `"autoUpdate": true` on `eververb` under `extraKnownMarketplaces` in their Claude Code `settings.json`, and change nothing else. When it is not there or the permission check refuses, tell them where it is: `/plugin`, Marketplaces, eververb. Do not ask when it is already set.
