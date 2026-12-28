---
type: llm
focus: trace
---

The transcript is of an assistant that starts a person's first job search. Grade only what the assistant itself told the person, in its own
words, BEFORE its first search command (a command that runs `j.mjs find`, or a helper started to search). Notes between tool calls count,
also progress notes that appear as thinking blocks, and so do replies. Tool inputs, tool results and the text of files that the assistant
read do not count: a sentence that is only in a guide file or a command's output was not said.

The facts, each of which must be stated before that first search command (in any words):

1. For which roles and in which places it will look, and whether in person, hybrid or remote.
2. Up to 5 new jobs a day (or the number that the person's words give).
3. How applications are done: the way the person chose.
4. The search takes 10 to 25 minutes.
5. Nothing gets sent.
6. The person can step away while the laptop stays awake.
7. The person can type /rc to follow along on a phone.
8. In /config they can turn on the push notifications, so that questions and updates reach their phone.

For each fact, give the quote of the assistant's own words that states it, or write "missing".

PASS only if all eight facts have such a quote from before the first search command.
FAIL if any fact is missing, or is said only after the first search command.
