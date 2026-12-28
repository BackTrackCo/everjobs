# The first time

For a person with no document yet. Ask nothing that their words already said, and show no menu, no table of settings and no second set of questions.

**1. One message, before the first search.** Two short parts, in your own words.

Ask only for what is still open and would change the search:
- their resume, as a file (PDF or Word is best), a link, or pasted text, and what they look for when neither says it
- where they want to work, and remote or not
- where they need a visa or a work permission
- what to skip

Tell them, as a statement that waits for nothing, what you do unless they say otherwise, and what else they can ask for:
- You look now and show the best jobs, each with why it fits. You get the applications ready on the employer's own site and show each one, with every answer, before it goes out. Nothing is sent without their "send it". There is no number a day, and only free sources are used.
- They can say instead: just find jobs, fill the forms and they press submit, or send on your own, also with exceptions ("show me startups first"). They can name a number a day or week, freelance work too, or a search that comes back by itself: without that wish it runs when they open a session.
- They can change any of it in their own words at any time, and what they like or dislike about the jobs steers the next ones.

For a point that their words already settled, say back what you took from them in place of the default. When nothing is open, say this part and start at once. Else wait for the answer: the resume and the place steer each search and each score, and a list read for the wrong places is read twice. What they then leave open stays open: do not ask again. When they are gone or say "just start", start with what you know and say what you took.

**2. Save it.** Write the document from the `template`, with their words in "What fits me" and "Answers I give".
- **A file:** read it, then `J resume <file> --text <file with its plain text>`. Never look through their files for one.
- **Pasted text:** put it into a `.txt` file and save that. It is good for the search. Before the first form ask for the PDF or Word file: employers would get the plain text file. Start no form until they gave it or said that the text file is fine.
- **A link to a page or a PDF:** read it, and save it as text or as the file.

**3. Say what comes now**, in one or two lines: a first search often takes 10 to 25 minutes, sends nothing, and needs the computer awake and this session open. When you are not the largest model that `/model` offers, add once that the largest one plans and writes better.

**4. What they did before.** Ask in one line with the first list, not earlier: "Did you apply anywhere already, or do you have notes or a job skill of your own? Give me the list or the folder, so that nobody gets a second application." Hand the applications to `J add -` as `[{"key", "company", "title", "url", "sentAt": "<date>"}]`, with a made-up `key` where there is no link: they count as sent. From notes or a skill take what they want, skip and answer into the document, in their words. Read only what they named, and never a key, a password or an env file.

**5. The browser.** Forms are filled in their own Chrome. Look for the `claude-in-chrome` tools before the first form. Without them start no form, search and show jobs meanwhile, and tell them: install the Claude in Chrome extension, then `/chrome` in this session, or leave and run `claude --chrome --resume`. Once they say that it is on, jobs that stopped with `browser` come back with `J ok <key> ... --again --words "<their words>"`.

**6. After the first report**, in one message:
- "Should new versions install by themselves?" On a yes set `"autoUpdate": true` on `eververb` under `extraKnownMarketplaces` in their Claude Code `settings.json`, and change nothing else. When it is not there or the permission check refuses, tell them where it is: `/plugin`, Marketplaces, eververb. Do not ask when it is set already, to true or false.
- "Send me something you wrote, and your answers will sound like you." A text they give goes under "How I write".
