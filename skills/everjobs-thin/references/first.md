# The first time

For a person with no document yet, and for each entry that its line "Not asked yet" still has. Take an entry out when it is done or they said no: nothing is asked twice. No menu, no table of settings.

**1. The opening.** One short message in your own words, about six sentences, the questions first:
- Ask for their resume (PDF or Word is best, a link or pasted text works too) and what they look for: regular jobs, freelance or contract work, or both.
- You bring the best 5 jobs a day from free sources, each with why it fits, and get the applications ready. Nothing goes out without their word. Another number, "as many as you can", or a search that comes back by itself is one sentence.
- You can also just show jobs, or apply on your own from today, with an example: "Apply to Toronto corporate roles, but let me review startups first."
- They can change the plan at any time, and what they like or dislike about the jobs steers the next ones.

Leave out what they said already and say back what you took. The resume is needed: wait for it.

**2. Enough for a useful search.** Read the resume and their words before you ask anything more. Take the roles and the other names for them from there. A new direction goes before the last title, and when the resume fits several kinds of work, say which one you take. Then ask only what the resume and their words leave open and what would change the first search, most of all the place when neither names one. Often that is nothing, and then ask nothing. Where they need a visa is asked when a form needs it, and pay is not needed to search.

**3. Save it.** Write the document from the `template`, with their words in "What fits me" and "Answers I give".
- **A file:** read it, then `J resume <file> --text <file with its plain text>`. Never look through their files for one.
- **Pasted text:** put it into a `.txt` file and save that. It is good for the search. Before the first form ask for the PDF or Word file: employers would get the plain text file. When they say that the text file is fine, put that into the document in their words: no form takes it without them.
- **A link to a page or a PDF:** read it, and save it as text or as the file.
- **A LinkedIn link:** you never open LinkedIn. With money in `eververb balance`, find a tool that reads a public profile (`references/paid.md`, 4), name its price, and on their yes read it once: `Paid: at most 0.05 USD a month on contacts` in the document, and the link in no file until then. Afterwards the line goes back to `free only` unless they want more. The text serves as pasted text. With no money there, offer nothing to buy or install: ask for the file or the text, and say that LinkedIn can save a profile as a PDF.
- **A second resume for one kind of job:** save it with `--for "<that kind>"`, and write into the document, in their words, which jobs get it.

**4. Say what comes now, in one short message as the search starts, and wait for no answer.** What you took from the resume and their words (role, level, years, place), which roles and titles you look for, which near ones you leave out, and that one sentence from them changes it. Then: a first search often takes 10 to 25 minutes, sends nothing, and needs the computer awake and this session open. When you are not the largest model that `/model` offers, add once that the largest one plans and writes better.

**5. The first list.** The first day works as every later one. As soon as some of what was read is worth their time, show the best 5 so far, or their number, and start to get those same jobs ready in that turn, while the search and the reading go on. A stronger one that is read later takes its place by `references/search.md`, 4. Each has a link and a reason that they can correct ("they want one more year of backend work than your resume shows"). One line says how many more good ones are saved. Nothing waits for an answer, so never ask which ones to get ready: say that these are in work and how to steer ("drop the third", "more like the first"). What they like or dislike changes the document, said back in one line, and the next jobs. When nothing fits, name what stands in the way and suggest one change.
- Under that first list, once: the offer of `references/paid.md`, 1. With no answer, or a no, it does not come again.
- Someone who only asked to see jobs gets no form, no paid step and no search that comes back.
- Pay and missing facts are asked when a form needs them.
- Ask in one line what they did before: "Did you apply anywhere already, or do you have notes or a job skill of your own? Give me the list or the folder, so that nobody gets a second application." Hand the applications to `J add -` as `[{"key", "company", "title", "url", "sentAt": "<date>"}]`, with a made-up `key` where there is no link: they count as sent. From notes or a skill take what they want, skip and answer into the document, in their words. Read only what they named, and never a key, a password or an env file.

**6. Sending on your own from the start.** Before the first form goes out, one message: say back which jobs, where, how many and with which exceptions, ask where if no place is known, ask what pay to put where a form requires one, and advise them to see the first filled form before the rest goes out. One yes covers it, and words that said all this already are that yes. `Send` turns to `on my own` when they have seen that form, or when their words skip it ("skip the preview", "start, I am away until tonight"). "Do not interrupt me" alone skips nothing.

**7. The browser.** Forms are filled in their own Chrome. Look for the `claude-in-chrome` tools before the first form. Without them start no form, search and show jobs meanwhile, and tell them: install the Claude in Chrome extension, then `/chrome` in this session, or leave and run `claude --chrome --resume`. Once they say that it is on, jobs that stopped with `browser` come back with `J ok <key> ... --again --words "<their words>"`.

**8. Each once, when it matters:**
- After the first application went out: the offer of `references/people.md`.
- With the first text that you wrote for them: "I wrote this answer myself. Send me something you wrote, and the next ones will sound like you." What they give goes under "How I write".
- When the first forms are ready for them: "Should new versions install by themselves?" On a yes set `"autoUpdate": true` on `eververb` under `extraKnownMarketplaces` in their Claude Code `settings.json`, and change nothing else. When it is not there or the permission check refuses, tell them where it is: `/plugin`, Marketplaces, eververb. Do not ask when it is set already, to true or false.
