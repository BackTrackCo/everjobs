# Search

Searches wait while an unattended apply batch is open. Runs when `J work` lists `search_due`. When Tenjin is ready and paid job sources are on (`routed: true`), you plan the round (section 1) and Haiku subagents run its slices (section 2). Otherwise (Tenjin not ready, no money pick yet, or paid job sources off), or when the person asks for free-only, run the same round without the paid sources (section 3). In attended runs, report one line per wave (for example, `wave 2: 14 new jobs, 6 marked 80+`).

## 1. Plan the round (with Tenjin and paid job sources on)

Start with `J search facts` for the note, profile, `need`, `counts.awaitingCheck`, `history`, `paid.tools` with prices, and `harness`.

### Need, check order and stop rules
- **Need:** `need.need` is the target for the round (the person's number for each round, or the recommended size when unset; `need.sizeFrom` says which) minus `need.fitWaiting`. It sizes the search; in unattended mode the person's own number also caps applying (the recommended size never does). **`sizeFrom: "all"`** ("As many as possible"): there is no number and `need.need` is null. Plan wider than a number would, sized by what the sources hold, and stop on the rule that ends every search: when a wave finds little that is new, or new searches find nothing new.
- **Check backlog first, then alternate waves:** `J work` hands out direct sources (`noNumberOther`: `J boards read`, a job with no number from an older setup) first, then numbered jobs highest-first, then unmarked slice jobs (`noNumberSlice`) last; `--check <n>` is the count of numbered and unmarked slice jobs, taken in that order (`--check auto` takes the jobs at 70 or more that wait, `atLeast80` + `from70to79`, and prints the count as `checkAuto`); the direct sources come in addition. With no `--check`, `J work` hands out only the direct sources. If `noNumberOther` or `atLeast80` jobs already wait, check them first (`J work --commit --check <n> --groups`) and search only for remaining `need`. After each search wave, run a check wave (at most 20 jobs per subagent, spread evenly, plus `post_review` in parallel), then `J search facts`: only the check confirms fit, so check before searching again. The check wave reads the jobs at 70 or more (`atLeast80` + `from70to79`): fit rates drop sharply below 70, so a new search wave beats digging under 70.
- **Stop:** a need of 0 means stop: `J search round --done` (add `--waves <n>` for the count). Also stop when a search wave finds little new (for example, fewer new jobs than half of the wave before, and `counts.awaitingCheck` at 70 or more did not grow); `--done` ends the round then too. Only a parent that is cut off leaves `search_due` open, and then the next wake resumes from `history`. `history` counts: `new` is jobs only, `posts` is posts or pages that went to the post review, `fromPosts` is the jobs made from them, `marked` is the marks its slices gave (counted under each search that found the job).

### Waves, slices and sources
- **Front-load wave 1:** wave latency is the slowest slice plus prompt time, not slice count. For a large `need`, launch all useful slices in wave 1 up to `harness.subagentsAtOnce` (shared across all active subagents; a limit, not a target).
- **Split bottlenecks:** split generic titles ("engineer", "developer") by title group up front so one sweep does not stall the wave. For 300+ kept jobs or unmarked slice output, split marking across parallel subagents via `J search jobs --search <id> --unmarked --offset <n> --limit <n>`, passing the box's `text` words in their prompt (output lines omit them).
- **Repeat what worked, then expand:** in a new period, repeat `history` searches that yielded `fit` jobs first (code never replays them; `J search input <id>` prints the full stored input of a search), then add new slices. Never resend a search whose history status is `held`, in a later period too. Same-period repeats find nothing new: vary titles, companies or queries (a repeated paid search reads only postings since its last good run, one day at least).
- **Source mix:** broad board sweeps (many title variants, the country or city in `place`) drive volume; targeted company lists (`J boards sweep --only <file>`; `J boards add` alone does not narrow a sweep) give the highest fit share. The index may omit secondary locations. The live board check reads all locations it gets. Paid searches reach jobs that are not on the three board hosts. Spread sweeps across waves if Greenhouse returns 429s; rerunning the same words retries only failed boards.
- **Freelance (`person.freelance` is `also` or `only`):** plan with "Freelance and contract work" below.

### Paid searches
Write the file for `J search paid --file <file>` as `[{"tool": "<id from paid.tools>", "input": {"query": "...", "host": "boards", "remote": true, "country": "us", "days": 7}}]`: `host` only for `exa-search` (a host, a list, or `"boards"`), `anyapi-upwork-jobs` takes only `query` (2 or 3 skill words), `country` only for `openwebninja-jsearch` (two letters), `days` for look-back. A query never names the person (no name, email, phone or handle).
- **Queries:** keep them short (long JSearch queries return empty and still charge). Use X and LinkedIn post searches only for startup or freelance hunts. Posts and pages go to `post_review`; board links are read directly.
- **Results:** `ok` (`keys`, `knownKeys`), `empty` (valid zero-hit), `not_run` (nothing paid; retry `router_busy` once), `held` (paid and failed), `needs_approval` (stops the file: tell the person and send no more paid searches).

## 2. Subagent prompts

Keep every prompt to 1-2 lines so parent generation does not stall the wave; full instructions live in `references/slice.md`, `references/review.md` and each post-review batch's `gate`. Start each wave (search slices, check groups, post review batches, employer page and contacts subagents) with the Workflow tool, not one Agent call per subagent: Claude Code wakes the main session once per finished background Agent, but once per Workflow. Never put more than 8 agents in one Workflow call (a ninth waits for a slot): start each list of `calls` that `J work` prints (items `{kind, file}` for check groups and post review batches; with `--commit` also `{kind: "employer", key, title, company, ...}`, one per gated `employer_page` item, at most 8 each) as one Workflow call with the list as `args.agents`, all calls of the wave in one message. Put the wave's other agents (slices, contacts) into a call with room, else into a new call of at most 8. `args` is a JSON object (never a JSON string) and holds only what changes, since `wave.js` holds the three prompts below word for word, the `employer` prompt (from the item's fields and its gate text) and each kind's pinned model and effort: `{"skillDir": "<real path of the skill folder>", "agents": [{"kind": "check", "file": "<path>"}, {"kind": "post", "file": "<path>"}, {"kind": "slice", "spec": "<the text after Slice: , without its final period>"}, {"kind": "raw", "label": "contacts 1", "prompt": "..."}]}`. A `raw` agent has no template (contacts): its `prompt` is written in full, `model` defaults to `haiku`, and `effort` is sent only when given. The first Workflow call of a session reads `${CLAUDE_SKILL_DIR}/workflows/wave.js` and passes its whole text as `script` (a `scriptPath` inside the skill folder is refused); the result names a `Script file:` path, which every later call passes as `scriptPath` with new `args`. It returns `{label, report}` for each agent in order. When the session has no Workflow tool, start each as an Agent call with the full prompt below and `model: "haiku"` (check: `effort: "medium"`), as before. Write the real path of the skill folder in the prompt in place of `${CLAUDE_SKILL_DIR}` (subagents cannot expand that variable).

**Search slice** (include paths to any words, company-names or paid JSON files you wrote). A slice changes state only through `J` commands; a web slice also uses the web search tool.

```
J is node ${CLAUDE_SKILL_DIR}/scripts/jobs.mjs. Read ${CLAUDE_SKILL_DIR}/references/slice.md and follow it.
Slice: <one or two lines naming the words file, company names file, paid file, or web search topic>.
```

**Check wave:** `J work --commit --check <n> --groups [dir]` writes even group files of at most 20 keys (`groups`; a group count above 8 rounds up to a multiple of 8) and prints `calls`; the jobs in them are not listed again in `items`. `--groups` may be added to a `J work --commit` that you already ran without it (items stay claimed; files cover the same list). Start one agent (`model: "haiku"`, `effort: "medium"`) per file:

```
J is node ${CLAUDE_SKILL_DIR}/scripts/jobs.mjs. Read ${CLAUDE_SKILL_DIR}/references/review.md, then run J review show --file <path>, read the whole file it names, mark each job and hand the result in with J ops.
```

**Post review:** each `post_review` item names its batch file (`file`, with the gate, the role of the person, the posts and, until the person answers the freelance question, `freelanceCheck`; `lines`, its line count) and its `count`.

```
J is node ${CLAUDE_SKILL_DIR}/scripts/jobs.mjs. Read the post review batch <path>, follow its gate, write one ingest file and run J ingest on it.
```

## Freelance and contract work (`person.freelance` is `also` or `only`)

- **Mode:** `also` and `only` add one slice that runs the free freelance boards (this section, "Freelance boards"). `also` adds the other slices to a normal round. `only` skips board sweeps (they return permanent roles that merely mention contract work) and permanent-role searches; one check wave with the number of jobs the round found as n (`J work --check <n>`: lists are small and most score 40 to 79). The count takes the highest-ranked jobs that wait for review, old or new; stop on low yield even if `need > 0`.
- **JSearch:** 2-3 role words + one contract word; set location only via `"jobs in <city>"` or `remote`/`country`.
- **Exa:** pick the `host` list yourself: sites that hold open freelance or contract postings for the person's field. You can also run a query with no `host`, which finds projects on smaller sites. Skip the three board hosts, Reddit and `upwork.com` (the Upwork bullet covers it); never apply on freelance marketplaces. We Work Remotely and Himalayas are read free in code; never pay to search them.
- **Upwork:** `anyapi-upwork-jobs`, one or two searches a round, with 2 or 3 skill words as the query. Code drops a job older than the search's look-back.
- **X:** one or two searches per round are enough; useful for design and product leads, low yield for backend roles. Use a client ask with a quoted role (`"looking for" (freelance OR contractor) "product designer"`) or skill + contract OR-groups (`(golang OR "go developer") (freelance OR contractor OR "contract role") remote`). Avoid `hiring <skill> contractor` phrasing.
- **LinkedIn posts:** low yield; skip them or use them sparingly.
- **Hacker News:** pair a contract word with a role word in one two-word entry (`"contract designer"`).

## Free sources run in code

- **Hacker News (`J hn --words <word...>`):** searches this month's "Ask HN: Who is hiring?" thread and reads the HN job stories (`--budget <seconds>`, 90 by default). Needs `--words`: each run is a search of its own with a search id and reads the thread from its start. A two-word entry (`"contract designer"`) runs as one query. Every hiring post goes to `post_review` in batches of up to 100 (fewer when the posts are long). Only a slice runs it, and again while `remaining` in `J search facts` is above 0.
- **Freelance boards (`J freelance read`, only when `person.freelance` is `also` or `only`):** one search subagent runs it (never the watcher). It reads We Work Remotely's category feeds and Himalayas' jobs feed, free, logged out, at a slow pace, and stores each project once by its link (Himalayas: only the jobs its own field marks as contract. We Work Remotely: not the posts its own type field marks Full-Time, and a post with no type is kept). Code drops no project by what it says: whether a project fits, or is contract work, is the review's call. Each run reads the whole look-back window (14 days by default) and skips the stored projects. A first read takes more than the default two-minute Bash timeout (about 40 seconds of pacing, plus the employer board probes of each new project): give it a long timeout (600000 ms) or run it in the background. The run is a search of its own and prints a `search` id and `kept` (the projects it added). List its unmarked projects with `J search jobs --search <id> --unmarked` and score them with `J search mark` (the rules of every slice, `references/slice.md`), so they reach the check in score order, and add `kept` to the check's n. Himalayas is a sample of its newest 60 jobs each run (3 pages of 20) and its jobs carry a link back to Himalayas. A source that fails or changes shape writes one `freelance:<source>` held line.
- **Y Combinator (`J yc`, off with `profile.yc: false`):** logged-out reads of the YC role page that `search.ycRole` names (and its exact-city page) and of company pages; never `workatastartup.com`, a sign-in or founder data. Each job resolves to an employer posting or stays "apply yourself" with its YC link. Only a slice runs it, scores what it prints with `J search mark`, and runs it again while `remaining` is above 0.

## Company boards by words (`J boards`, agent-triggered only, never scheduled)

The free search runs a sweep as its first step (section 3); a slice runs one when its prompt names a words file.

- **Box JSON:** `{"title": [...], "place": [...], "remote": true, "text": [...]}`. `title` is required; a title word matches with hyphens and spaces left out (`backend` finds "Back-End" and "Back End"). With `place`, a job stays when its place text holds a place word, or when it is remote and remote is allowed. With no `place` and `remote: true`, only remote jobs stay. With neither, any location stays. No country is judged here: the review gives the place verdict, and the finder's number orders the jobs for it. No count drops a job: a company with many postings keeps every one, and a job past the round's room waits for a later round. An old `perCompany` key is ignored. `text` matches the full posting before truncation.
- **`J boards sweep --words <file> [--show] [--past-limit]`:** selects matching boards and reads each live (free); over 13,000 boards needs `--past-limit`. With `--show` it prints one line per kept job, ending in its key. Same-period reruns skip already-read boards (`skipped`) and retry only failures; never removes or closes jobs. Give wide boxes a long timeout or run in background.
- **Other commands:** `J boards add --file <file>` adds companies (names or `{"name", "board"}`) and lists unmatched names; `J boards read <url>` reads and stores one live board job (stdout gives no posting text; the check reads it from `J review show`); `J boards list` counts `state.search.boards` (`data`, `model`, `found`). Recruiter boards (such as Clera, Jobgether and Hirehire) carry a warning: their employer and remote fields may be wrong. Code never stores a job of a vendor demo board (graph.json `demoBoards`, a Lever `leverdemo` board), of a board that lists no jobs (`nonJobBoards`, such as paid studies), or a job whose title starts with "DEMO JOB", from any read.
- **Index source:** a public dataset (Stapply), fetched at most once a day, selects boards by title, place and link only; each job is then read live from the employer's board.

## 3. The free round (when paid job sources are off or Tenjin is not ready)

It is the round of section 1 and the subagents of section 2, with the paid sources left out: no `J search paid`. Read `J search facts` for the need. Slices run the free board sweep (`J boards sweep --words <file> --show`, section "Company boards by words", not in the freelance `only` mode), `J hn --words <words>` and `J yc` (each again while `remaining` is above 0), and the free web searches below. When freelance is `also` or `only`, a slice also runs the free freelance boards (references/search.md, "Freelance boards"). Each slice scores what it found with `J search mark` (references/slice.md), so the check reads the best jobs first and never the first jobs in stored order. Then run the check wave (`J work --commit --check <n> --groups`, with the item's `check` as n), read `J search facts`, and search again only while the need is above 0. Then `J search round --done`: it closes the round for the period.

**Ask first:** in an attended turn with the paid extras card unanswered, `J search plan` and `J work` (`employer_page`) carry an `ask: "money"` object (`kind: "setup"`, `next`) before anything else. Follow its `next`; references/setup.md ("Money") has the rules. An unattended turn never asks and runs the free path.

A web slice is one `slice` agent with the exact queries from `J search plan`. It passes the raw results to `J ingest <file> --slice "<what you searched>"` and scores the jobs it found:

```json
{"need":"web_search","query":{"role":"..","place":"..","remote":false,"since":"2026-11-16"},
 "status":"fulfilled",
 "raw":[{"query":"site:jobs.lever.co ...","results":[
   {"url":"https://job-boards.greenhouse.io/acme/jobs/1","title":"..","snippet":".."},
   {"url":"https://www.linkedin.com/jobs/view/1","title":"..","snippet":"..","company":"..","city":"..","remote":false},
   {"url":"https://x.com/someone/status/1","title":"..","snippet":"<the post text from the result>","author":"someone"}]}]}
```

Its prompt says: fill `company`, `place` and `remote` for job-platform results from the snippet only (drop results without a company; invent nothing); never fetch a platform page or open a host on the deny list (copy gate 4's list into the prompt); never search or fetch YC sites directly.

## 4. Model fallback for an unmapped need (`need_due`)

Searches wait while an unattended apply batch is open. If the Tenjin or EverVerb `request` tool is unavailable, run `J routed skip <why>` or `J leave need:<kind> --reason no_web_search`. Otherwise state the need in plain words naming no seller (`job_postings`), leaving `needs_approval`, funding, limits and failures to the router. Never resend a need already paid by the router. Write one ingest file (reading `fullResultPath` if fields are missing), run `J ingest <file>`, then `J search done <kind>`:

```json
{"need":"job_postings","query":{"role":"..","place":"..","remote":false,"since":"2026-11-16"},
 "status":"<the envelope status word, copied exactly>","fullResultPath":"..","cost":"<cost as reported>",
 "postings":[{"title":"","employer":"","employerWebsite":"","city":"","region":"","country":"","remote":false,"postedAt":"2026-11-20T00:00:00Z",
   "employmentType":"","salary":{"min":0,"max":0,"currency":"USD","period":"year"},"applyLinks":[{"url":"","publisher":""}],
   "description":"at most 2000 characters","sourceUrl":""}]}
```

Use `"salary": null` when absent. Reviewed post batches (`post_review`) use:

```json
{"need":"hn_hiring_posts","status":"fulfilled","query":{"role":"..","place":"..","remote":false,"since":"2026-11-16"},
 "batch":["<every post link in the batch>"],
 "outcomes":[{"url":"..","outcome":"job|lead|not_hiring|no_fit","reason":"unreadable|other_role|duplicate","role":"<the opening's title>","fit":85,"why":"<a few words>"}],
 "postings":[],"leads":[]}
```

A `job` outcome needs `fit` (0 to 100) and `why`, scored as in `slice.md` (Scoring candidates), and gives its number to the jobs of that post. Other outcomes need neither.

When the batch file has `freelanceCheck`, add `"freelanceOffer": true` if an employer or a client in the batch hires for freelance or contract work.

**Status word rule:** every delivered ingest file uses `fulfilled`. Any other status (`unverified`, `running`, `needs_approval`, `needs_input`, `unpaid`, `failed`, `native`), schema error or empty list holds that source for the round.

## Finding the employer's own posting

Jobs found on platforms (LinkedIn, Indeed, Glassdoor, ZipRecruiter, etc.) or X are never automated (`J open` opens them as `open_ready`). Include `employerWebsite` when present. Code resolves a job in this order: a direct Greenhouse, Lever or Ashby apply link (`exact`); a probed employer-owned board with one job matching normalized title, city (or both remote) and date within 60 days (`confirmed`; never a near match); then the careers page (`employer_page`). For a reviewed unresolved job, code tries the routed careers-page finder first when Tenjin is ready with paid job sources on; otherwise Haiku locates and reads the employer's careers page via web search (code never fetches it) and ingests:

`{"need":"careers_page","jobKey":"<key>","careersUrl":"https://...","status":"fulfilled","boardLinks":[...],"otherLinks":[...],"listings":[{"title":"..","url":"<application page>","city":"..","remote":false}],"signIn":false}` (optional `"linkedinUrl"`).

Linked boards or matching listings on the employer's own domain (off the deny list) become `confirmed`; deny-listed hosts become `"apply yourself"` (`other_system`); `signIn: true` stops. `reverify` re-reads the page to confirm the listing is still open. Only `exact` and `confirmed` postings reach the apply queue; all others appear as "apply yourself" with one reason (YC jobs carry their YC link).
