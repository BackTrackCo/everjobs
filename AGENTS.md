# Working on everjobs

everjobs is a Claude Code skill in which a model works for one person. It finds jobs on company boards and other sources, ranks them, and fills and sends applications in the person's name, with their yes. A CLI, `J` (`skills/everjobs-start/scripts/jobs.mjs`), runs the loop and keeps the state around the model.

A mistake costs the person in one of two ways. everjobs does something in their name that they did not approve: it sends an application, fills a form field, spends money or gives demographic data, and that cannot be undone. Or it drops a job that they would want, and does not tell them. Each rule below gives its reason, so use the reason for cases that no rule names.

## Model or code

The model decides what something means and what the person wants. Code checks exact facts, guards actions and runs the loop. For each piece of code, ask: does it decide what something means, or what the person wants? If it does, the model makes that call and gives code a plan, for example job keys with a reason for each. Code checks the plan and runs it. Saving tokens can justify a batch size, an order, a cache or an exact check before a model call, and the judgment stays with the model.

The reason: each time code read meaning, it obeyed its rule and did the wrong thing for the person. A person searched for "software engineer", the model scored a "Member of Technical Staff" job 95, and a title check in code held the job without asking the person. A fill-only rule for "Meta" matched "Metabase" and filled a form that the person did not approve. "I may start in June 2027" went onto a form as May 2027.

The skill gives the model goals and hard limits, and the model chooses its own words. Script only the hard limits, the exact `J` contracts and the fixed legal, money and setup text. A scripted line breaks the first time the person says something that it did not expect.

## Guards

Some limits must hold when the model is wrong or a page tries to trick it, so code enforces them. A guard fails closed: when it is not sure, the job waits for the person, or the field goes to the person as a question. The guards cover the sites everjobs can use and the employer's own posting; fields that stay empty (ID numbers, birth dates, bank details, passwords); demographic fields, which get only the person's own words; uploads, which send only the staged file; money amounts, timing and limits; and a yes, which covers only what the person saw. Code cannot see the browser's clicks, so the site, upload and submit gates stay in `skills/everjobs-start/SKILL.md` until a hook enforces them.

## The person's words

Which jobs to find, send or skip is the person's call. A default can set how many jobs or how fast; only the person's words set which jobs. Code can order or pace jobs, as long as each job stays in the list.

Each thing the person says has one home, next to whoever decides with it:
- about the person (name, contacts, resume, saved answers, demographic words): code fills forms from here
- what the person wants, in their words: the model reads it with each judgment
- what everjobs can do (mode, limits, companies to skip): code enforces it
- what happened (jobs, verdicts, approvals, applications, money spent): code writes it

"No big tech" is a want and "never Meta" is a guard. To make a guard from words, the model turns them into an exact value, everjobs says it back to the person, and code saves it as a guard with their words beside it. Code acts on a judgment only while the inputs of that judgment stay the same.

## Code on main that breaks this

The level-word check on job titles in `skills/everjobs-start/scripts/lib/apply.mjs` and step 8 of `skills/everjobs-start/references/setup.md` decide meaning in code. Build new work on the model's judgment, not on them.

## How to change code

Name the mechanism that lets the bug happen. Then prefer, in this order: delete it; give the call to the model; one general rule for several cases; a local fix, with its reason. Keep each guard, and fix how it checks. Why the order matters: when the yes to sending automatically was bound to a hash of the sending rules, each change the person made stopped sending, and review rounds patched around the hash instead of deleting it.

A case occurs when the current code can reach it with real data or a real page. The case of a guard always occurs. Add code for cases that occur. A setup that a user has installed is real data: when a change breaks it, add one repair item to the upkeep list in `skills/everjobs-start/scripts/lib/upkeep.mjs`.

Test what the skill does. A test of a doc's wording fails on each rewording and catches no change in behavior.

## Reviews

Review each everjobs PR with `.claude/skills/review-everjobs/SKILL.md`. When you build and get a review, you can decline a finding that is wrong or has no trigger today, with a one-line reason.

## Commands

- `node --test tests/job-search/<file>.test.mjs` runs one test file. CI runs the full suite with `npm test`.
- `npm run check:dashes` fails on an em dash. Use a colon, a comma or a new sentence.
- `npm run check:skills` checks that each `SKILL.md` parses the way the skills installer reads it.
