# Search

Goal: enough good jobs for this round, with no search wasted. You plan, finders search, slices judge. Code stores each job once, counts, and reads the boards. No search runs while an unattended apply batch is open.

## The round

A round comes once each period, whatever already waits.

1. Judge what already waits (Slices, below).
2. Read `J search facts`: the note, the person, `need`, `history`, the paid tools with prices, what the free sources still hold. In `history`, `new` counts jobs, `posts` counts posts that went to the post review, and `fromPosts` the jobs made from them.
3. Run a wave of finders, judge what they stored, and read the facts again. While `need.need` is above 0, run another.
4. Stop when the need is met or the latest wave finds little new. End with `J search round --done [--waves <n>]`: until then the round counts as open, and the next wake goes on from `history`.

`need.need` is their number for the round (`need.sizeFrom` says where it comes from) less the good jobs that already wait. With `sizeFrom: "all"` there is no number: plan wide, and stop when searches find nothing new.

When the person is there, say one line per wave, and show the matches worth their time now, with links, as each batch of judged jobs comes back. If they choose a job before the pick, note it and go on: `J keep` closes the list, so run it once, after they answered the pick, with that job in it.

**Paid or free:** `search_plan` means paid sources are on. On `search_due`, or when they ask for free only, it is the same round with no `J search paid`, and one finder runs the web queries: write what `J search plan` prints to a file and give it the path.

## Plan a wave

- Put all the useful finders in the first wave, up to `harness.subagentsAtOnce` (a limit for all running helpers together, not a target). A wave takes as long as its slowest finder.
- In a new period, first repeat what found good jobs (`J search input <id>` prints the whole search), then try new ones. In the same period a repeat finds nothing: change titles, companies or words. Never resend a search whose status is `held`.
- **Company boards** (`J boards sweep`) are free. The same sweep stores postings from public daily files for hiring systems that are not read live (Workday, SuccessFactors, Personio and about 100 more): each is marked "not confirmed open" and can be some days old. `--count` first tells how many file postings a box takes, and stores nothing. `--only <file>` narrows a sweep to a list of companies you name. A sweep of more than 13,000 boards needs `--past-limit`: narrow the words first.
- **Hacker News and Y Combinator** are free. Run each again while its `remaining` is above 0. They are off with `hn` or `yc` false.
- **Paid searches** reach jobs that the free reads do not. Run the sweep first. The LinkedIn post search is worth it for startups, the X post search for startups and freelance. When a finder reports `needs_approval`, tell the person and start no other paid search until they answer.

### What you write for a finder

Give a finder one or two lines: what to run, and the path of the file you wrote. A limit from the person that every helper must follow goes in `args.rules`. One finder can also read unemployment.center, a free job search site: name it in its task.

- **Words for a sweep:** `{"title": [...], "place": [...], "remote": true, "country": ["US"], "text": [...], "days": 30}`. `title` is required. It matches substrings across spaces and hyphens, so `backend` finds "Back-End" and `sre` also finds "Sales Representative". With `place`, a job stays when its place has one of the words, or when it is remote and `remote` is true. With only `remote: true`, remote jobs stay. `text` must be in the posting. The index behind a sweep may miss a second location of a job. `country` takes two-letter codes (`GB`, not `UK`). With it, a file posting also stays when its place is only that country, or it is remote there; a remote posting with no country is counted and not stored. When they take remote work, add the regions that hold their country to `place` ("north america", "americas", "emea"): many remote jobs name only a region. `days` keeps file postings that new, or with no date; give it only when they want recent postings.
- **Companies:** a list of names, or `{"name", "board"}`.
- **Paid searches:** `[{"tool": "<id from paid.tools>", "input": {"query": "...", "host": "boards", "remote": true, "country": "us", "days": 7}}]`. `host` (a host, a list or `"boards"`) is for `exa-search`, `country` (two letters) for `openwebninja-jsearch`, and `anyapi-upwork-jobs` takes only `query`. Keep queries short: a long JSearch query comes back empty and still costs. A query never names the person: no name, email, phone or handle.

### Freelance and contract (`person.freelance` is `also` or `only`)

One finder runs `J freelance read`, which covers We Work Remotely and Himalayas, so never pay to search those. With `only`, skip board sweeps and searches for permanent roles.

- **JSearch:** keep the role and contract terms short; the place goes in `"jobs in <city>"`, `remote` or `country`.
- **Exa:** name the hosts that hold open contract work in their field, or no host for smaller sites. Leave out the hosts that the sweep reads, Reddit and `upwork.com`.
- **Upwork:** the cost estimate assumes one or two searches per round. Search by skill.
- **X:** keep to one or two searches per round.

## Helpers

`${CLAUDE_SKILL_DIR}/workflows/wave.js` holds each helper's prompt, model and effort. For the first Workflow call, read it and pass its contents as `script` (a `scriptPath` in the skill folder is refused); after that, pass the `Script file:` path it returned as `scriptPath`. `args` is a JSON object: `{"skillDir": "<real path of the skill folder>", "agents": [...]}`. It returns one `{label, report}` per agent, in order.

- **Finders:** `{"kind": "finder", "spec": "<your one or two lines>"}`.
- **Slices, post reviews and pages to apply on:** `J work --commit` prints them ready in `calls`: each list is the `args.agents` of one call.
- **Contacts:** `{"kind": "raw", "label", "prompt"}` ([contacts.md](contacts.md)).

At most 8 agents per call. Start all the calls of a wave in one message and fill spare places with other work. Start an item once, also when a later `J work` still lists it. With no Workflow tool, make parallel Agent calls with the prompts from `wave.js`, the real path of the skill folder in them, and the models of gate 10.

**Slices** judge every job that is new, or whose posting or wants changed: `J work --commit --groups` cuts them into files of up to 20 jobs. When the last one is back, run it once more with `--retry` for the jobs that no slice judged. What is left waits for the next round.

**A job link they paste** goes in as one posting (`J ingest`, the format in [find.md](find.md)) and is judged the same way.

**No web search tool:** `J leave search web --reason no_web_search`.
