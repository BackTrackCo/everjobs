# Search

Goal: enough good jobs for this round, with no search wasted. You plan, finders search, you pick what is worth reading, slices judge. Code stores each job once, counts, and reads the boards. No search runs while an unattended apply batch is open.

## The round

A round comes once each period.

1. Read `J search facts`: the note, the person, `need`, `history`, the paid tools with prices, what the free sources still hold, and how many saved jobs and hiring posts nobody has read (`counts.awaitingCheck`). In `history`, `new` counts jobs, `posts` counts posts that went to the post review, and `fromPosts` the jobs made from them.
2. Run a wave of finders, have slices judge the best of what is saved and unread, and read the facts again.
3. Go on until they have strong jobs for everything they said they want, up to their number, or until more reading and searching finds little better. End with `J search round --done [--waves <n>]`: until then the round counts as open, and the next wake goes on from `history`.

`need.need` is their number for the round (`need.sizeFrom`: where it comes from; `"all"` is no number) less the jobs that already wait, possible fits included.

When the person is there, say one line per wave.

**Paid or free:** `search_plan` means paid sources are on. On `search_due`, or when they ask for free only, it is the same round with no `J search paid`, and one finder runs the web queries: write what `J search plan` prints to a file and give it the path.

## Plan a wave

- Put all the useful finders in the first wave, up to `harness.subagentsAtOnce` (a limit for all running helpers together, not a target). A wave takes as long as its slowest finder.
- In a new period, first repeat what found good jobs (`J search input <id>` prints the whole search), then try new ones. In the same period a repeat finds nothing: change titles, companies or words. Never resend a search whose status is `held`.
- **Company boards** are free. The sweep also takes jobs from a public daily list of other career sites. `--only <file>` narrows a sweep to a list of companies you name. A sweep of more than 13,000 boards needs `--past-limit`: narrow the words first.
- **Hacker News and Y Combinator** are free. Run each again while its `remaining` is above 0. They are off with `hn` or `yc` false.
- **Paid searches** reach jobs that the free reads do not. The LinkedIn post search is worth it for startups, the X post search for startups and freelance. Beside each `openwebninja-jsearch` search, plan a `linkedin-job-search` search for the same role: it is one more search and takes no other search's place. The pair costs you none of the others: a role's search in their city and its remote search bring different jobs, and the web searches bring others again. When a finder reports `needs_approval`, tell the person and start no other paid search until they answer.

### What you write for a finder

Give a finder one or two lines: what to run, and the path of the file you wrote. A limit from the person that every helper must follow goes in `args.rules`. One finder can also read unemployment.center, a free job search site: name it in its task.

- **Words for a sweep:** `{"title": [...], "place": [...], "remote": true, "country": ["US"], "text": [...]}`. `title` is required. It matches substrings across spaces and hyphens, so `backend` finds "Back-End" and `sre` also finds "Sales Representative". Code keeps only jobs whose title contains one of these entries as a whole, before anyone reads the rest. With `place`, a job stays when its place has one of the words, or when it is remote and `remote` is true. With only `remote: true`, remote jobs stay. `text` must be in the posting. The index behind a sweep may miss a second location of a job. `country` (two letters, `GB`) adds jobs that name only the country. In the daily list it also drops remote jobs tied to another one. For remote work, also add their regions to `place` ("north america", "americas", "emea").
- **Companies:** a list of names, or `{"name", "board"}`.
- **Paid searches:** `[{"tool": "<id from paid.tools>", "input": {"query": "...", "host": "boards", "remote": true, "country": "us", "days": 7}}]`. `host` (a host, a list or `"boards"`) is for `exa-search`, `country` (two letters) for `openwebninja-jsearch`, `location` (one place name) for `linkedin-job-search`, and `anyapi-upwork-jobs` takes only `query`. Keep queries short: a long JSearch query comes back empty and still costs. A query never names the person: no name, email, phone or handle.

### Freelance and contract (`person.freelance` is `also` or `only`)

One finder runs `J freelance read`, which covers We Work Remotely and Himalayas, so never pay to search those. With `only`, skip board sweeps and searches for permanent roles.

- **JSearch:** keep the role and contract terms short; the place goes in `"jobs in <city>"`, `remote` or `country`.
- **Exa:** name the hosts that hold open contract work in their field, or no host for smaller sites. Leave out the hosts that the sweep reads, Reddit and `upwork.com`.
- **Upwork:** the cost estimate assumes one or two searches per round. Search by skill.
- **X:** keep to one or two searches per round.

## Helpers

`${CLAUDE_SKILL_DIR}/workflows/wave.js` holds each helper's prompt, model and effort. For the first Workflow call, read it and pass its contents as `script` (a `scriptPath` in the skill folder is refused); after that, pass the `Script file:` path it returned as `scriptPath`. `args` is a JSON object: `{"skillDir": "<real path of the skill folder>", "agents": [...]}`. It returns one `{label, report}` per agent, in order.

- **Finders:** `{"kind": "finder", "spec": "<your one or two lines>"}`.
- **Slices:** `{"kind": "slice", "file": "<path>"}`.
- **Post reviews and pages to apply on:** `J work --commit` prints them ready in `calls`: each list is the `args.agents` of one call.
- **Contacts:** `{"kind": "raw", "label", "prompt"}` ([contacts.md](contacts.md)).

At most 8 agents per call. Start all the calls of a wave in one message and fill spare places with other work. Start an item once, also when a later `J work` still lists it. With no Workflow tool, make parallel Agent calls with the prompts from `wave.js`, the real path of the skill folder in them, and the models of gate 10.

**Slices** judge the saved jobs you pick for this person, and each `review_due` item. You write the file: a JSON list of up to 20 job keys. Tell the person how many jobs you did not read.

**A job link they paste** goes in as one posting (`J ingest`, the format in [find.md](find.md)) and is judged the same way.

**No web search tool:** `J leave search web --reason no_web_search`.
