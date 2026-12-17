# Working on everjobs

everjobs is a skill: a model finds jobs and sends applications for one person, with their yes. `J` (`skills/everjobs-start/scripts/jobs.mjs`) runs the loop and keeps the state. The two worst mistakes: acting in the person's name without their yes, and silently dropping a job they want.

## Model or code

The model decides what something means and what the person wants. Code checks exact facts, guards actions and runs the loop. Ask of any code: does it decide meaning or what the person wants? If yes, the model decides and hands code a plan (job keys, each with a reason). Code checks the plan and runs it. Saving tokens never moves a judgment into code.

In the skill, give the model goals and hard limits. Script only the hard limits, the exact `J` contracts and the fixed legal, money and setup text.

## Guards

Code enforces these guards. They fail closed: when unsure, wait for the person or ask.
- allowed sites and the employer's own posting
- fields never filled: ID numbers, birth dates, bank details, passwords
- demographic fields: only the person's own words
- uploads: only the staged file
- money amounts, timing and limits
- a yes: covers only what the person saw

Keep the site, upload and submit gates in `skills/everjobs-start/SKILL.md` until a hook enforces them.

## The person's words

Only the person's words set which jobs to find, send or skip. Defaults set how many or how fast. Code may order or pace jobs, never drop one.

Give each thing the person says one home:
- about them: code fills forms from it
- what they want, in their words: the model reads it with each judgment
- what everjobs may do (mode, limits, companies to skip): code enforces it
- what happened (verdicts, approvals, money spent): code writes it

Words become a guard only as an exact value the person confirms ("never Meta" is a guard, "no big tech" is a want). Act on a judgment only while its inputs are unchanged.

## Code on main that breaks this

The level-word title check in `skills/everjobs-start/scripts/lib/apply.mjs` and step 8 of `skills/everjobs-start/references/setup.md` decide meaning in code. Do not build on them.

## How to change code

Name the mechanism behind the bug. Then prefer, in order: delete it; give the call to the model; one general rule; a local fix with its reason. Keep guards; fix how they check.

Add code only for cases the current code can reach with real data or a real page. A guard's case always counts. When a change breaks an installed setup, add one repair item to `skills/everjobs-start/scripts/lib/upkeep.mjs`.

Test behavior, not doc wording.

## Reviews

Review each PR with `.claude/skills/review-everjobs/SKILL.md`. A builder may decline a finding that is wrong or has no trigger today, with a one-line reason.

## Commands

- `node --test tests/job-search/<file>.test.mjs` runs one test file; CI runs `npm test`.
- `npm run check:dashes` fails on an em dash in text users see: `README.md`, `.claude-plugin` and `skills/everjobs-start`.
- `npm run check:skills` checks that each `SKILL.md` parses.
