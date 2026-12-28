# The first time

For a person with no document yet, and for each entry that its line "Not asked yet" still has. Take an entry out when it is done or they said no: nothing is asked twice. Beside the four messages below no menu and no table of settings.

Before the first search come four short messages, one at a time, each with a wait for the answer. Say the quoted texts as they stand, with what is in brackets filled in. Leave out each question that their words answered already, and a whole message when nothing of it is left. When message 2 has nothing left to ask, message 3 goes under it in the same one. Keep a task list with these words and mark each when it ends: "Read your resume", "Your preferences", "Find your first jobs", "You pick the jobs".

**1. The resume.** "Hi! I find jobs that fit you, and I can fill out or send the applications too. Drop your resume here as a file, or paste the text, and I'll set up your search." It is needed: wait for it, and never look through their files for one.
- **A file:** read it, then `J resume <file> --text <file with its plain text>`.
- **Pasted text:** put it into a `.txt` file and save that. It is good for the search. Ask for the PDF or Word file once, with the questions after their pick: employers would get the plain text file. Until then "resume file" stands in the line "Not asked yet". After that never ask again, only say of a form that needs the file that it waits for it. When they say that the text file is fine, put that into the document in their words: no form takes it without them.
- **A link to a page or a PDF:** read it, and save it as text or as the file.
- **A LinkedIn link:** you never open LinkedIn. With money in `eververb balance`, find a tool that reads a public profile (`references/paid.md`, 4), name its price, and on their yes read it once: `Paid: at most 0.05 USD a month on contacts` in the document, and the link in no file until then. Afterwards the line goes back to `free only` unless they want more. The text serves as pasted text. With no money there, offer nothing to buy or install: ask for the file or the text, and say that LinkedIn can save a profile as a PDF.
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
> - I'll look every day that you open this: up to 20 jobs now, then up to 5 new ones a day. If you want me to also look while you're away, tell me when.
>
> Please let me know what you prefer and if you like to change any default behavior

Without the `claude-in-chrome` tools add: "Claude in Chrome is off in this session. Filling and sending need it." A number that they pick is their own sentence about sending. A mix is fine too ("send corporate roles yourself, show me startups first"). No clear answer is the default. For way 4 see 6.

**4. The paid extras, then the search.** Write the document from the `template`, with their words in "What fits me" and "Answers I give". Unless they named a number, `Most` is `20 a day` today, and "My goal and pace" says that it is 5 a day from tomorrow. Then the offer of `references/paid.md`, 1. After the answer run `J searches`, say its `tell` to the person as the fifth text, and in that same turn start the search.

When you are not the largest model that `/model` offers, add once that the largest one plans and writes better.

**5. The pick.** Until they pick, get no job of the first list ready. While the search and the reading go on, show the matches that are worth their time, with links. When all is read, say this with nothing before or after it, the best 6 or fewer, each job once:

> Done. Here are the (6) jobs I like most for you:
> 1. (company, title · place · pay)
>
> (4 more strong fits and 9 possible ones) are saved. Ask to see them anytime.
>
> Which ones should I go after? Say "all" for all (19), or name them.

- **Nothing fits:** "I found no good fits yet. Most of what I saw was (what most of the skipped jobs were). Want me to (one change that would find more)?"
- **Their answer:** the numbers stay as shown. Take the fits and possible ones that they did not pick out with `J leave <key> ... --why "not picked from the first list"` (`--back` when they ask for one), then `J next <key> ...` with the ones they picked, all of them, also beyond the number a day. Say "On it. I'm getting these (3) ready:", each with what happens now, and what comes next in their way of working. Then "the pick from the first list" goes from the line "Not asked yet". With no answer by the next day it goes too, and those jobs stay saved in the same way.
- **After the pick,** when those forms are read, ask in one message which companies can refer them, or none (for `Ask first`), and then what the forms still need.
- **No pick** for way 4, or when they want you to fill or send from the very start: the first jobs go on as on every later day. For way 1 show the list and leave out the question: no form and no search that comes back. In both, "the pick from the first list" goes from "Not asked yet" at once.
- Jobs that are found later follow their way of working. What they like or dislike changes the document, said back in one line.

**6. Sending on your own from the start.** Before the first form goes out, one message: say back which jobs, where, how many and with which exceptions, that you answer open questions in your own words, ask where if no place is known, ask what pay to put where a form requires one, and advise them to see the first filled form before the rest goes out. One yes covers it, and words that said all this already are that yes. `Send` turns to `on my own` when they have seen that form, or when their words skip it ("skip the preview", "start, I am away until tonight"). "Do not interrupt me" alone skips nothing.

**7. The browser.** Forms are filled in their own Chrome. Look for the `claude-in-chrome` tools before the first form. Without them start no form, search and show jobs meanwhile, and tell them: install the Claude in Chrome extension, then `/chrome` in this session, or leave and run `claude --chrome --resume`. Once they say that it is on, jobs that stopped with `browser` come back with `J ok <key> ... --again --words "<their words>"`.

**8. Each once, when it matters:**
- After the first application went out: the offer of `references/people.md`.
- With the first text that you wrote for them: "I wrote this answer myself. Send me something you wrote, and the next ones will sound like you." What they give goes under "How I write".
- When the first forms are ready for them: "Should new versions install by themselves?" On a yes set `"autoUpdate": true` on `eververb` under `extraKnownMarketplaces` in their Claude Code `settings.json`, and change nothing else. When it is not there or the permission check refuses, tell them where it is: `/plugin`, Marketplaces, eververb. Do not ask when it is set already, to true or false.
