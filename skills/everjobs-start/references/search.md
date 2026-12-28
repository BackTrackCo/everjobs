# Plan a search

You plan, helpers find and read. Read `J searches` first: the person, their words, the searches of the last 30 days with what each brought, and what waits. When it has a `tell`, this is their first search: hand it out to helpers in the background, and end the turn with that text as your reply, as it stands.

**The aim:** the best fitting jobs of the day are shown that day, from a mix of sources. Read all that was found. Never stop reading because enough jobs fit, and never drop a job for its title without a read.

## Before the first search

Write the person from the document: `J read --person -` with `{"role", "roleWords", "remote", "freelance": "off" | "also" | "only", "places", "facts"}`. `remote` and `freelance` are `null` when they did not say. `facts` is an object of short texts copied from the document, with `full_name`, also from the resume, and `location` and `work_status` when they are there. Do it again when `J read` says so: "What fits me" or "Answers I give" changed.

## One wave

1. Hand out what waits already: `J read` cuts it into files and prints `calls`.
2. Write the words files and queries for the finders and start them all at once: `workflows/find.js`, passed as `apply.js` is, with `{"skillDir": "..", "agents": [{"kind": "finder", "task": "<one or two lines, with the paths of its files>"}]}`. Up to 8 helpers in one call, several calls at once.
3. When finders are back, run `J find pages` (free, in code), then `J read`, and pass each list of `calls` as `args.agents` of one call. A helper can end without a score, so run `J read --again` at the end until it hands out no job. A job in `noScore` failed twice or more: read it yourself, or tell the person that it could not be read. Never leave one out in silence.
4. As each call comes back, show the person the fits that are worth their time now, and start to get the best ones ready, up to the number a day. Never wait for the rest to be read, and never ask which. Only while the line `First list` stands they wait for the pick (`references/first.md`, 5).
   With `on my own` and a number in `Most`, pass `"prepare": true` with the jobs while `J next` shows `unread`: the forms are read and answered, and nothing goes out. When all is read, take `J next` again without it, so that the best of the day go out. With `no number`, or for a job that they said yes to, send at once.

After a wave look at `J searches`, and plan another with new words and new sources. Stop when a wave brings little that is new. "Nothing fits" is a real answer: say it, say how many you read and what was closest and why, and ask what may give. A `possible` job is not reported as a fit.

## Sources

Use all that can hold their kind of work. A source that brought nothing is said, not hidden.

- **Company boards** (`J find boards`) bring the most. The words file is a box: `{"title": [...], "place": [...], "remote": true, "country": [...], "text": [...]}`. `title` is needed and matches without spaces and hyphens, also inside words (`sre` finds "Sales Representative"). Code drops every job whose title has none of these words, before anyone reads it. So `title` holds the plain name of their role ("software engineer") beside the narrow ones, as many companies write the team after it or put the words in another order. Split broad words ("engineer") by group over several finders. With `place`, a job stays when its place has such a word, or when it is remote and `remote` is true. `--count` first tells how many boards and jobs a box takes, for nothing. When the person takes remote work, put the widest title words into a box with `remote: true`, and among its `place` words the regions that hold their country ("north america", "americas"): many such jobs name only a region, or nothing but "Remote". `leftOut` in the answer, also with `--count`, shows what the words left out: titles in the right place, and places of jobs with the right title. Look at it once for each box, and when jobs for this person are among them, widen the words before the search.
- **Named companies**: companies they like, companies like those, and companies in the news for a new round: `J find companies`, then `J find boards --only`.
- **Hacker News** (`J find hn`) and **Y Combinator** (`J find yc`): software and startup work.
- **Freelance** (`J find freelance`): when they take contract work. With `only`, leave out the board sweeps.
- **Web search** by a finder: the exact queries, for the boards of hiring systems that no list has, startup programs (for example `site:speedrun.a16z.com`), and job platforms. Give plain ones too: their role with the city, and their role with "remote" when they take remote work. In each wave one of them also reads the free job search site of `references/find.md`: name it in the task.
- **Paid searches**: only when the line `Paid` allows them, else see `references/paid.md`. They are for what the free reads do not reach. One finder for one need. Its task begins with "A paid search" and names the need in these words: job postings across job platforms, job postings on company career sites, hiring posts on X, hiring posts on LinkedIn, freelance projects, web search. Give it short titles with no word for the level, the place, and how far back to look. For company career sites give two kinds of search, each for their city and for remote: their own titles, and a wide title word with words that the posting must hold. The first time these go back as far as a posting can still be open, newest first. When they named an amount, only as far as what is left of it covers, and say in the task the most it may spend, so that it lasts for its day, week or month. When the wallet asks for an approval, tell the person what for and how much.

In a new day repeat the searches that brought fits, then add new ones. The same words again on the same day find nothing new.

## Their link

A link that the person gives is a job like any other: let one helper read the page and store it with `J find web` as a posting in full, then `J read`. The person asked for it, so it is shown whatever its score.
