# Plan a search

You plan, helpers find and read. Read `J searches` first: the person, their words, the searches of the last 30 days with what each brought, and what waits.

**The aim:** the best fitting jobs of the day are shown that day, from a mix of sources. Read all that was found. Never stop reading because enough jobs fit, and never drop a job for its title without a read.

## Before the first search

Write the person from the document: `J read --person -` with `{"role", "roleWords", "remote", "freelance": "off" | "also" | "only", "places", "facts"}`. `remote` and `freelance` are `null` when they did not say. `facts` is an object of short texts copied from the document, with `location` and `work_status` when they are there. Do it again when `J read` says so: "What fits me" or "Answers I give" changed. Old scores stop counting when the words, the person, where they live or their right to work changed.

## One wave

1. Hand out what waits already: `J read` cuts it into files and prints `calls`.
2. Write the words files and queries for the finders and start them all at once: `workflows/find.js`, passed as `apply.js` is, with `{"skillDir": "..", "agents": [{"kind": "finder", "task": "<one or two lines, with the paths of its files>"}]}`. Up to 8 helpers in one call, several calls at once.
3. When finders are back, run `J find pages` (free, in code), then `J read`, and pass each list of `calls` as `args.agents` of one call. A helper can end without a score, so run `J read --again` at the end until it hands out no job. A job in `noScore` failed twice or more: read it yourself, or tell the person that it could not be read. Never leave one out in silence.
4. Show the person the fits that are worth their time now, as each call comes back.

After a wave look at `J searches`. When the wave brought fewer jobs than they want, plan another with new words and new sources. Stop when a wave brings little that is new, or when it brought what they asked for today. "Nothing fits" is a real answer: say it, say how many you read and what was closest and why, and ask what may give. Never call a `possible` job a fit to fill a number.

## Sources

Use all that can hold their kind of work. A source that brought nothing is said, not hidden.

- **Company boards** (`J find boards`) bring the most. The words file is a box: `{"title": [...], "place": [...], "remote": true, "country": [...], "text": [...]}`. `title` is needed and matches without spaces and hyphens, also inside words (`sre` finds "Sales Representative"). Split broad words ("engineer") by group over several finders. With `place`, a job stays when its place has such a word, or when it is remote and `remote` is true. `--count` first tells how many boards and jobs a box takes, for nothing. When the person takes remote work, put the widest title words into a box with `remote: true`, so that no remote job is missed for its title.
- **Named companies**: companies they like, companies like those, and companies in the news for a new round: `J find companies`, then `J find boards --only`. This has the highest share of fits.
- **Hacker News** (`J find hn`) and **Y Combinator** (`J find yc`): software and startup work.
- **Freelance** (`J find freelance`): when they take contract work. With `only`, leave out the board sweeps.
- **Web search** by a finder: the exact queries, for the boards of hiring systems that no list has, startup programs (for example `site:speedrun.a16z.com`), and job platforms. A result on a platform is only a hint of a job.
- **Paid searches**: only when the line `Paid` allows them. `J searches` lists each with its id, what it finds and its price. They are for what the free reads do not reach: job platforms, posts on social sites, freelance marketplaces. Short queries, never the person's name. Write them as a file for `J paid searches`, one finder for one file: `[{"tool": "<id>", "input": {"query": "..", "remote": true, "days": 7}}]`. `days` is how far back it looks, and `host` and `country` go only with the tools that name them. `not_run` was not paid. `held` may have been paid and is not sent again. When the wallet asks for an approval, tell the person what for and how much.

In a new day repeat the searches that brought fits, then add new ones. The same words again on the same day find nothing new.

## Their link

A link that the person gives is a job like any other: let one helper read the page and store it with `J find web` as a posting in full, then `J read`. The person asked for it, so it is shown whatever its score.
