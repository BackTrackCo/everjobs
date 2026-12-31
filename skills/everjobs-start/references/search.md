# Plan a search

You plan, helpers find and read. Read `J searches` first. A `tell` in it means their first search: say that text with every bracket filled from their document, never a bracket itself, and in that same turn hand the search to helpers in the background.

**The aim:** the best fitting jobs of the day are shown that day, from a mix of sources. Read all that was found, also when enough jobs fit, and never drop a found job for its title without a read.

## Before the first search

Write `J read --person -` with `{"role", "roleWords", "remote", "freelance": "off" | "also" | "only", "places", "facts"}`. `remote` and `freelance` are `null` when they did not say. `facts` is short texts copied from the document, with `full_name` (also from the resume), and `location` and `work_status` when there. Do it again when `J read` says so.

## One pass

1. Hand out what waits already: `J read` cuts it into files and prints `calls`.
2. Write the finders' words files and queries, and start them all at once: `workflows/find.js`, passed as `apply.js` is, with `{"skillDir": "..", "agents": [{"kind": "finder", "task": "<one or two lines, with the paths of its files>"}]}`. Up to 8 helpers a call, several calls at once.
3. When finders are back, run `J find pages` (free), then `J read`, and pass each list of `calls` as `args.agents` of one call. At the end run `J read --again` until it hands out no job. Read a job in `noScore` (failed twice or more) yourself, or say that it could not be read. Never drop one silently.
4. As each call comes back, get the best ready, up to the number a day, without waiting for the rest or asking which. Show the fits once, when the search is done. Only while the line `First list` stands they wait for the pick (`references/first.md`, 5).
   With `on my own` and a number in `Most`, pass `"prepare": true` with the jobs while `J list` shows `unread`: the forms are read and answered, and nothing goes out. When all is read, take `J list` and `J pick` once more without it, so that the best of the day go out. With `no number`, or a job they said yes to, send at once.

Then look at `J searches` and plan another pass with new words and sources, until one brings little that is new. "Nothing fits" is a real answer: say how many you read and what was closest and why, and ask what may give. Never report a `possible` job as a fit.

## Sources

Use all that can hold their kind of work, and say when one brought nothing.

- **Company boards** (`J find boards`) bring the most. The words file: `{"title": [...], "place": [...], "remote": true, "text": [...]}`.
  - `title` is needed. Before anyone reads them, code drops jobs whose title has none of its words. Spaces and hyphens do not count, and a word matches inside words (`sre` finds "Sales Representative"). Put the plain name of their role ("software engineer") beside the narrow ones, and split broad words ("engineer") by group over several finders.
  - With `place`, a job stays when its place has such a word, or it is remote and `remote` is true. When the person takes remote work, make a words file with the widest title words, `remote: true` and, among its `place` words, the regions that hold their country ("north america", "americas"): many such jobs name only a region, or nothing but "Remote".
  - `--count` tells for nothing how many boards a words file takes. `leftOut`, also with `--count`, shows titles and places that the words left out. Check it once per words file, and widen the words when jobs for this person are in it.
- **Named companies** (ones they like, ones like those, ones in the news for a new round): `J find companies`, then `J find boards --only`.
- **Hacker News** (`J find hn`) and **Y Combinator** (`J find yc`): software and startup work.
- **Freelance** (`J find freelance`): for contract work, only when they asked for it. With `only`, leave out the boards.
- **Web search** by a finder, with exact queries: hiring systems that no list has, startup programs (`site:speedrun.a16z.com`), job platforms, and plain ones such as their role with the city, or with "remote" when they take remote work.
- **Paid searches**: only as the line `Paid` allows, else `references/paid.md`. They are for what free reads miss, one finder for each need. Its task begins "A paid search" and names the need as: job postings across job platforms, job postings on company career sites, hiring posts on X, hiring posts on LinkedIn, freelance projects, web search. Give it short titles without level words, the place and how far back. For company career sites give two searches, each for their city and for remote: their own titles, and a wide title word with words that the posting must hold. First time: as far back as a posting can still be open, newest first. With an amount of theirs, go only as far as what is left of it covers, and give the task the most it may spend, so that it lasts its day, week or month. When the wallet asks for an approval, tell them what for and how much.

On a new day repeat the searches that brought fits, then add new ones: the same words on one day find nothing new.

## Their link

Let one helper read a link that they give and store it with `J find web` as a posting in full, then `J read`. They asked for it, so it is shown whatever its score.
