# Working on everjobs

everjobs is a skill: a model that works for a person, with code around it. This file is for agents that build or review it. When a doc, a code comment or a review finding disagrees with this file, follow this file. Each rule says why, so apply the reason to cases that this file does not name.

## Who decides what

The model decides what something means and what the person wants: whether a job fits, what a form field asks, which company a name means, what a typed date is, and what to ask the person. Code does what has one right answer or must hold every time: it checks exact facts (the same URL, a job already applied to, an empty required field, the shape of what the model hands back), guards actions, and runs the loop (schedule, state, subagents, pacing, reads of boards and APIs, cost).

Why: each time code read meaning, it followed its rule and still did the wrong thing for the person.
- A person searched for "software engineer". The model scored a "Member of Technical Staff" job 95. A title check in code held it, and the person was never asked.
- A fill-only rule for "Meta" matched "Metabase", so the browser filled a form that the person never approved.
- "I may start in June 2027" went onto a form as May 2027.

Ask this of any code: does it decide what something means, or what the person wants? If it does, the model makes that call and hands code a plan, for example job keys with a reason for each. Code checks the plan and runs it. If the code only checks, guards, counts, orders or runs things, it can stay code.

The skill gives the model goals and hard limits. It does not script what the model says or how it reacts, except for the hard limits, the exact `J` contracts and the fixed legal, money and setup text. Why: the point of a skill is that the agent answers the person in front of it, and a scripted line breaks the first time the person says something the script did not expect. A finding about what the agent does is fixed by deleting a rule or stating the goal, never by a scripted line.

Saving tokens is a good reason for a batch size, an order, a pace, a cache or an exact check before a model call. It is not a reason to move a judgment into code.

Some code and docs on main still break this rule, for example the title checks in `skills/everjobs-start/scripts/lib/apply.mjs` and step 8 of `skills/everjobs-start/references/setup.md`. Do not copy or extend them. Moving them to the model is separate work.

## Guards

Some limits must hold even when the model is wrong or a page tries to trick it. They stay in code:
- the sites everjobs may use, and the employer's own posting
- fields that are never filled (ID numbers, birth dates, bank details, passwords), demographic fields filled only from the person's own words, and uploads of the staged file only
- money: amounts, timing and limits
- a yes to one job covers only what the person saw: the form and the warnings on that job
- a job the person did not pick goes out on its own only with a current `fit` verdict and no hold warning

A guard fails closed: when it is not sure, the job waits for the person, or the field is asked. A loose check is fine only in that direction. A loose check that drops, fills or sends something is not a guard. Until a hook enforces them, the site, upload and submit gates stay in SKILL.md, because code cannot see the browser's clicks.

## The person's words set the limits

Which jobs to find, send or skip is the person's call. A limit of that kind exists only if the person said it or confirmed it. A default may set how many or how fast, but never which jobs, and code never saves a default as the person's words. Putting jobs in an order, or pacing them, is not a limit, as long as no job is dropped: a job that waits stays counted.

The person says yes once when they switch on sending automatically. That yes covers sending jobs on its own under the person's settings and the guards. After that, the person's own changes ("only send from 85 up", "stop skipping Acme") need no second yes: the agent says it heard them, and sending goes on under the new setting. The per-job guards stay. A change to a want makes the verdicts it judged stale, so those jobs are reviewed again, and sending stays on. Why: the person asked for the change, so a pause punishes them for using the product.

A change that comes from an update or an upkeep step, not from the person, must not widen what goes out on its own. If such a case exists today, name it in the PR and keep one guard for that case only.

## One thing, one home

Each thing the person says is kept once, next to whoever reads it and decides with it:
- **About the person** (name, contacts, resume, saved answers, demographic text): code fills forms only from here, and the model maps a value to the form's options.
- **What the person wants** (role, level, kinds of work, places, remote, pay, soft refusals), in their words: the model reads it with each judgment. Code never reads these words to decide.
- **What everjobs may do** (the mode, how many jobs, where to apply, money limits, and the exact guards such as companies never to apply to): code enforces it.
- **What happened** (jobs, verdicts, approvals, consents, applications, money spent): code writes it.

"No big tech" is a want and "never Meta" is a guard. Keep both. The only path from words to a guard: the model turns them into the exact value (a name, aliases, a domain), everjobs says it back, and it is saved as a guard with the words beside it. Code never writes a want from the search.

Why: one want was kept in up to four places, different code read different copies, and they drifted.

A verdict names what it judged. Code acts on a verdict, to send or to drop, only while the job and what the review was shown about the person are unchanged. Build that version from the review's input, not from a list of fields.

## Before you fix anything

Most bugs in this repo came from a fix on top of a fix. Before you change code for a bug or a review finding:
1. Name the mechanism that lets the bug happen, in one sentence.
2. Ask whether that mechanism should exist. Prefer, in this order: delete it; give the call to the model; replace several cases with one general rule. Use a local fix only when those do not work, and say why in one line of the PR. A guard stays: fix how it checks or what it shows.
3. Check whether the same mechanism caused an earlier bug: read the earlier review rounds on the PR and `git log -L` on the lines. If it did, post one PR comment with the mechanism, the bugs and the deletion you would make, and ask vraspar and A1igator. Go on with the other findings, but do not patch that mechanism again.

Example: the yes to sending automatically was bound to a hash of every setting, so each change the person made stopped sending. Review rounds added a helper that kept the yes through some changes, an upkeep step that bound it again, and a doc line that told the agent to ask for the yes again. The fix was to delete the hash check.

## Keep it small

Why: extra code broke this repo before. Each review added one more special case, and each special case needed one more test and one more doc line.

- A case occurs today when the current code can reach it with real data or a real page. A rollback, an older copy of the code, or data that no user has does not make a case occur. Add no code, migration, fallback or compatibility for a case that does not occur. Write "Not handled: <case>, because <why>" in the PR instead. This never removes or weakens a guard: a guard is for a wrong model or a page that tries to trick it, so its case always occurs.
- A setup that a user has installed is real data. When a change breaks it, add one item to the upkeep list (`skills/everjobs-start/scripts/lib/upkeep.mjs`) with its repair, and keep the repair only there.
- A fix that deletes code beats a fix that adds code. The size comment on each PR counts the docs, code, tests and `J` commands, so do not count them by hand. When a PR adds more than 20 lines of code, not counting tests, or grows the docs under `skills/`, say in the description why the added part is needed, and give any count the size comment does not make, such as code outside `skills/` and `hooks/`. "A smaller local patch" is not that reason.
- Before you build, read the pinned backlog issue (`gh issue list -R BackTrackCo/everjobs --search "everjobs backlog in:title"`) for the merge order and the decided facts, and read the open PRs that touch the same files. Reuse what they add. Do not build a second way to do one thing, and do not extend what another open PR removes.
- Keep each rule in one place: one code check, or one doc that the skill's model reads.
- Test what the skill does, not the wording of its docs.

## Review rounds

Why: a reviewer that looks for problems always finds some, and a builder that patches each one grows the code. These rules bind the reviewer and the builder.

- Review every everjobs PR with the skill in `.claude/skills/review-everjobs/SKILL.md`, from a checkout of the PR. If you wrote the change, a fresh agent reviews it.
- Only an open blocking finding holds a merge.
- The builder fixes each blocking finding in this PR. For each other finding, it fixes it, or declines it with a one-line reason: the finding is wrong, it has no trigger today, or its fix adds code for a case that does not occur. A finding declined with a reason is settled.
- Before you fix a finding, follow "Before you fix anything".
- Two review rounds at most. After the second, vraspar and A1igator decide what is still open.
- Keep each finding in this PR's review. vraspar and A1igator decide scope and what goes to the backlog. Write down a decision only after one of them states it, with a link.
