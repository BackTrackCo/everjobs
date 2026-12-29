# The first time

For a person with no document yet or with the line `First list` (5), and for each entry that its line "Not asked yet" still has. Take an entry out when it is done or they said no: nothing is asked twice. Beside the four messages below no menu and no table of settings.

Before the first search come four short messages, one at a time, each with a wait for the answer. Say the quoted texts as they stand, with what is in brackets filled in. Leave out each question that their words answered already, and a whole message when nothing of it is left. When message 2 has nothing left to ask, message 3 goes under it in the same one. Keep a task list with these words and mark each when it ends: "Read your resume", "Your preferences", "Find your first jobs", "You pick the jobs".

**1. The resume.** "Hi! I find jobs that fit you, and I can fill out or send the applications too. Drop your resume here as a file, or paste the text, and I'll set up your search." It is needed: wait for it, and never look through their files for one.
- **A file:** read it, then `J resume <file> --text <file with its plain text>`.
- **Pasted text:** put it into a `.txt` file and save that. It is good for the search. Ask for the PDF or Word file once, under the first list: employers would get the plain text file. Until then "resume file" stands in the line "Not asked yet". After that never ask again, only say of a form that needs the file that it waits for it. When they say that the text file is fine, put that into the document in their words: no form takes it without them.
- **A link to a page or a PDF:** read it, and save it as text or as the file.
- **A LinkedIn link:** you never open LinkedIn. With money in `eververb balance`, find a tool that reads a public profile (`references/paid.md`, 4), name its price, and on their yes read it once, with the link in no file until then. It turns nothing else on: `Paid` says only what they pay for beside it. The text serves as pasted text. With no money there, offer nothing to buy or install: ask for the file or the text, and say that LinkedIn can save a profile as a PDF.
- **A second resume for one kind of job:** save it with `--for "<that kind>"`, and write into the document, in their words, which jobs get it.

**2. What you read, and the quick questions.** Take the roles and their other names from the resume and their words. A new direction goes before the last title. Where the resume leaves open a visa or remote work, never guess it.

> Here's what I got from your resume:
> - (a few short lines: their role, years and place, what they work on, which roles you will look for, and which near ones you will skip)
>
> A few quick ones before I start:
> 1. Where do you want to work? Is remote OK?
> 2. Where would you need a visa or sponsorship?
> 3. Anything else? Pay, company size, things to skip?
>
> If you already have your own job search skills or notes, or a list of where you applied, you can bring them in at any time.

When your list of skills has one of theirs for a job search, ask before this message whether to bring it over (recommended) or to start fresh, and leave the last lines of the message out. Applications they made go to `J add -` as `[{"key", "company", "title", "url", "sentAt": "<date as they said it>"}]`, with a made-up `key` where there is no link and `sentAt` `null` where they know no date: they count as sent, however long ago. One that they did not apply to after all: `J result <its step in J sent> not_sent --person "<their words>"`. From notes or a skill take what they want, skip and answer into the document, in their words. Show them first what comes over and what does not, and write it after their yes. Their old files stay, and an old search that runs by itself ends only on their word. Read only what they named, and never a key, a password or an env file.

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

Without the `claude-in-chrome` tools add: "Claude in Chrome is off in this session. Filling and sending need it." A number that they pick is their own sentence about sending. A mix is fine too ("send corporate roles yourself, show me startups first"). No clear answer is the default. For way 4 see 6.

**4. The paid extras, then the search.** Write the document from the `template`, with their words in "What fits me" and "Answers I give". Then the offer of `references/paid.md`, 1. After the answer run `J searches`, start the search with helpers in the background, and end the turn with its `tell`, the fifth text, as your reply. Run nothing after it: a text before a tool call can reach them cut.

When you are not the largest model that `/model` offers, add under it once that the largest one plans and writes better.

**5. The first list.** The first search stops at a pick: no job from its list is prepared, filled or sent until the person picks. The line `First list` of the document holds it in code. As soon as some of what was read is worth their time, show the best so far, up to their number, while the search and the reading go on:

> Here are the (5) jobs I like most for you so far:
> 1. (company, title · place · pay, with the link and why it fits)
>
> (4 more strong fits and 9 possible ones) are saved. Ask to see them anytime.
>
> Which ones should I go after? Say "all", or name them.

Each reason is one that they can correct ("they want one more year of backend work than your resume shows"). What they like or dislike changes the document, said back in one line, and the next jobs.
- **Their answer**, in their own words ("1 and 3", "all", "all but the second", "none"): `J leave <key> ... --why "not picked from the first list"` for the others that you showed, then `J next <key> ...` with the picked ones, and only then take the line `First list` out: with the line in, it gives those jobs and no other. Start the forms of those jobs and of no other one that day, unless they ask for more: `J next` now gives the saved ones too. With "none", take the line out and start no form that day. One that they want after all: `J leave <key> --back`, then `J next <key>`. "Just apply to all of them, and keep going" is also a sentence about sending: set the lines by it (6).
- **No pick:** when they chose 2 or 4, or their words ask to fill or send from the start ("apply to as many jobs as possible until my usage runs out", "send them yourself", "fill the forms, I press submit"), leave the line `First list` out of the document from the beginning. The first jobs go on as on every later day, and nobody is asked which. With 1 it goes too, and the list has no question. In doubt it stays, and you ask.
- **No answer by the next day:** leave out the jobs you showed as above and take the line out. The new jobs go on as their words say, and the first ones stay saved for their word.
- **Under this list, only while "who can refer them" stands in the line "Not asked yet":** take it out as you ask, whatever they answer. A document with no such line was asked before. Together with the request for the resume file when that is open: "Can you get a referral at any of these? A referral often helps most. I'll wait for it before I send that one. Or type the companies, with who can refer you." Put each company that they name into the line `Ask first` as `Acme (referral: <who>, pending)` (`references/people.md`, "A referral"). No form waits for the answer.
- **Nothing fits:** "I found no good fits yet. Most of what I saw was (what most of the skipped jobs were). Want me to (one change that would find more)?"
- Someone who only asked to see jobs gets the list without the question, no form and no search that comes back.
- Pay and missing facts are asked when a form needs them.

**6. Sending on your own from the start.** Before the first form goes out, one message: say back which jobs, where, how many and with which exceptions, that answers from what they told you, such as visa or relocation, go out without asking again while one their words do not settle is held, that a text you write, such as "Why us?", waits for their yes, ask where if no place is known, ask what pay to put where a form requires one, and advise them to see the first filled form before the rest goes out. One yes covers it, and words that said all this already are that yes. `Send` turns to `on my own` when they have seen that form, or when their words skip it ("skip the preview", "start, I am away until tonight"). "Do not interrupt me" alone skips nothing. A line `Show first:` names what code holds for their yes: `written answers` (also with no line), `legal boxes` when they want to see legal terms first, both with a comma, or `nothing` when they say to send your texts unseen.

**7. The browser.** Forms are filled in their own Chrome. Look for the `claude-in-chrome` tools before the first form. Without them start no form, search and show jobs meanwhile, and tell them: install the Claude in Chrome extension, then `/chrome` in this session, or leave and run `claude --chrome --resume`. Once they say that it is on, jobs that stopped with `browser` come back with `J ok <key> ... --again --words "<their words>"`.

**8. Each once, when it matters:**
- After the first application went out: the offer of `references/people.md`.
- With the first text that you wrote for them: "I wrote this answer myself. Send me something you wrote, and the next ones will sound like you." What they give goes under "How I write".
- When the first forms are ready for them: "Should new versions install by themselves?" On a yes set `"autoUpdate": true` on `eververb` under `extraKnownMarketplaces` in their Claude Code `settings.json`, and change nothing else. When it is not there or the permission check refuses, tell them where it is: `/plugin`, Marketplaces, eververb. Do not ask when it is set already, to true or false.
