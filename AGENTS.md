# Rules for agents working on everjobs

Read this file before you change or review anything in this repo.

## Critical: code keeps the hard limits, the model reads the person

This rule comes first. It wins over any doc, code comment or review finding that disagrees with it.

In short: code keeps the hard limits, and the model reads the person. Each thing the person says has one home. Code acts on a verdict only while what it judged is unchanged.

### The idea

everjobs is a skill: a model that works for a person, with code around it. The model is good at reading what a person means and at judging a job, a post or a form. Code is good at doing the same thing every time. Split the work along that line:

- **Code does what has one right answer, or what must hold every time.** It checks exact facts: the same URL, a job already applied to, a required field that is empty, the shape of what the model hands back. It guards actions (see below). It runs the loop: schedule, state, subagents, pacing, reads of boards and APIs, cost and reports.
- **The model does everything that needs judgment.** That includes what the person meant, whether a job fits, what a form field asks for, which company a name means, what a typed date is, which page is the same job and where to apply, and what to ask the person and how.

To sort any piece of code, ask: **does it decide what something means, or what the person wants?** If it does, the call belongs to the model. If it only checks, guards, counts, orders or runs things, it can be code. Use this question on every case, including cases that no example here names. The examples below show the idea. They are not a list to match against.

When the model decides, it hands code a plan, for example job keys with a reason for each. Code checks the plan against the guards and then runs it.

Here is what goes wrong when code decides meaning. Each of these followed its code rule and still did the wrong thing for the person:
- A person searched for "software engineer". The model scored a "Member of Technical Staff" job 95, because it is the same job under another title. A title word check in code held it anyway, because the title does not contain "software engineer", and the person was never asked about it.
- A fill-only rule for "Meta" matched "Metabase", so the browser filled a form the person never approved.
- "I may start in June 2027" went onto a form as May 2027.

### Guards

Some limits must hold even when the model is wrong, or when a page tries to trick it. These are guards, and they stay in code:
- consent: a yes counts only for what the person saw, which is the exact form and the warnings on the job. A pick is not a yes to a warning the person never saw.
- allowed sites: never a site on the deny list, where the person is logged in and an automated action can get the account banned, and a stop at any sign-in or account creation
- fields that are never filled (ID numbers, birth dates, bank details, passwords), demographic (EEO) fields filled only from the person's own words, and uploads of the staged file only
- money: amounts, timing and limits
- a score bar before a job the person did not pick is sent on its own

A guard fails closed. When it is not sure, the job waits for the person, or the field is asked, and nothing is sent. A guard may read meaning only loosely, and only in that safe direction. The check for demographic fields is an example: a field that might be demographic is asked, never guessed. A loose check that drops a job, or fills or sends something, is not safe. An exclude rule drops jobs, so which company it names is the model's call.

### The person's limits

Which jobs to find, send or skip is the person's call. A limit of that kind exists only if the person said it or confirmed it. A default may set how many or how fast, for example contacts each week or jobs in one call. A default never decides which jobs, and code never saves a default as the person's own words. Putting jobs in an order, or pacing them, is not a limit, as long as no job is dropped: a job that waits stays counted, and the model or the person can still take it.

### Tokens do not buy a judgment

Do not move a decision about meaning, or about what the person wants, into code to save tokens. Saving tokens is a good reason for a change that decides no meaning, such as a batch size, an order, a pace, a cache, or an exact check before a model call.

### Where things are kept

The same split decides where a thing is kept. To place a new value, ask: **who reads it, and who decides with it?** The model reads it to judge: it is a want, kept in the person's words. Code enforces it: it is a setting with `source`, or an exact guard. Code fills forms from it: it is about the person. Code saw it happen: it is the record. A thing that seems to need two homes is two things, for example "no big tech" (a want) and "never Meta" (a guard). Keep both, link them only by the said-back step in rule 1, and never copy one into the other. The four homes below are examples, not a list to match against.
- **About the person:** name, contacts, resume, work-status words, demographic text and saved answers by exact question (`profile.facts`, `eeoText`, the resume, `answers.json`). Code fills forms only from here, and the model maps a value to the form's options.
- **What the person wants:** role, level, kinds of work, places, remote, pay, companies they want and soft refusals, in their words, dated, with old versions (the note in `prefs.json`, `places`, `search.remote`, `writing/rules.md`). The model reads it with each judgment. Code never reads the words to decide.
- **What everjobs may do:** the mode and its permissions, frequency, how many jobs, where to apply, hiring systems, money limits, the level words never to send on their own (title words that code checks, `unattended.excludeLevels`) and the exact guards: companies never to apply to and fill-only companies (`profile.json`, and `rules.json` for the guards, and until Cleanup 3 also the limits and notification rules). Code enforces these.
- **What happened:** jobs, verdicts, approvals bound to a sheet hash, consents, applications and money spent (`state.json`). Code writes it.

Two rules keep it that way:
1. **One thing, one home.** A want never gets a copy in the settings, and code never writes a want from the search. One path turns words into a guard: the model turns them into the exact value (a name, aliases, a domain), everjobs says it back, and it is saved as a guard with the words beside it. A setting carries `source`: `person` when they said or confirmed it, `default` otherwise, and a default never decides which jobs.
2. **A verdict names what it judged.** It saves the job's hash and a hash of exactly what the review was shown about the person. Build that hash from the review's input, never from a list of fields. Code acts on a verdict, to send or to drop, only while both still match. A note rewrite that changes no want keeps the verdicts: the model that rewrites the note says so (`J prefs set --wants same`), and no word means a want changed.

### Why this file exists

An earlier cleanup set this rule, but only in a PR description, and the special cases came back. Each review found one more case, and each fix added one more. Some code and docs on main still break the rule, for example the title checks in `skills/everjobs-start/scripts/lib/apply.mjs` and step 8 of `skills/everjobs-start/references/setup.md`. Do not copy them and do not extend them. Moving them to the model is separate work.

## Keep it small

Code for a case that does not occur is extra code, and extra code broke this repo before: each review added one more special case, and each special case needed one more test and one more doc line.

A case occurs today when the current code can reach it with real data or a real page. A setup that a user has installed is real data: a change that breaks it adds one item to the upkeep list (`skills/everjobs-start/scripts/lib/upkeep.mjs`), with what the agent does to repair it, and the repair lives only there. A rollback, an older copy of the code, or data that no user has does not make a case occur. This section never removes or weakens a guard: a guard is for a wrong model or a page that tries to trick it, so its case always occurs.

The backlog is the pinned issue whose title starts with "everjobs backlog" (`gh issue list -R BackTrackCo/everjobs --search "everjobs backlog in:title"`). It holds the merge order, the priorities and the leftovers.

When you build:
- Add no migration, fallback, compatibility with an older version, or special case for a case that does not occur. Write one line in the PR description instead: "Not handled: <case>, because <why it does not occur>."
- A fix that deletes code is better than a fix that adds code. When a fix adds more than 20 lines of code, not counting tests, say in the PR description why a smaller fix does not work.
- Before you build, read the backlog and the open PRs that touch the same files. Reuse what they add. Never build a second way to do one thing, and never extend what another open PR removes.
- Each PR description says what it adds and deletes: characters of the docs under `skills/`, lines of code, lines of tests and `J` commands.

When you review:
- Read the backlog first. Review this PR as one change with the other open PRs that touch the same files. A change that builds what another open PR removes, or a second way to do one thing, is a should-fix finding.
- A finding about a failure needs a trigger that occurs today. A finding about design (meaning in code, a special case, a second way to do one thing) needs no trigger.
- Code that a change adds for a case that does not occur is a should-fix finding: ask for it to be deleted. Do not ask for code for such a case.
- Only a blocking finding stops a merge. A should-fix finding that is still open at merge goes to the backlog as one line, and so does a real finding for another PR.
- Start each review with one line: what this change could delete.

## When you change code

- Ask the question above about your change. If the change decides meaning, hand that call to the model.
- Fix the cause, not the case. When a fix needs one more special case, that is a sign the call belongs to the model, or that one general rule should replace several.
- Keep each rule in one place: a code check, or one doc that the skill's model reads. Until a hook enforces them, the site, upload and submit gates stay in SKILL.md.
- Test what the skill does, not the wording of its docs.
- Give each new value one home. Code never writes a want from the search, and never saves a default as the person's words.

## When you review

- Ask the question above first. Code that the change adds or extends, and that decides meaning, is a blocking finding.
- A special case that decides no meaning, but that one general rule could replace, is a should-fix finding.
- Judge a change by the idea in this file, not by whether its item appears in a list here.
- Ask where each new value lives. A second home for something the person said, or code that acts on a verdict after what it judged changed, is a blocking finding.
