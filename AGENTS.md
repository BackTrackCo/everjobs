# Working on everjobs

everjobs is a Claude Code skill: a model finds jobs and applies for one person, with their yes. `J` (`skills/everjobs-start/scripts/jobs.mjs`) runs the loop and keeps state.

It is a skill, not a SaaS, so the person can customize it. They tell the model their preferences and change them on the fly by talking to it: what jobs to apply to, where to look, what to automate, what to run by them, and when to auto-apply. Which jobs get found is the model's judgment from their words. Code holds only guards (limits that hold when the model is wrong or a page tricks it) and plumbing (the loop, state, batch sizes, the reader for each source).

Before you write code, ask if you need it. While you build, review or answer a review, ask: would this still be right if the person changed their mind in chat? If not, it is the person's call through the model, not code's. For a guard, ask: if the model is wrong here, does something happen in the person's name that they did not approve, or does their data go where it should not? Then it stays in code, even if the first question says otherwise.

Keep each preference in one place, in the person's words, so a change in chat takes effect everywhere. Code acts on a model judgment only while its inputs are unchanged.

## Guards

- Nothing is done or sent in the person's name without their yes: for one job, or for the auto-apply rules they set. A yes covers only what it names.
- No action on a deny-list site. No account creation, sign-in or bot-check bypass.
- Never fill ID numbers, birth dates, bank details or passwords.
- Demographic fields come only from the person's own words.
- Upload only the staged file.
- No spend beyond what the person allowed.

Guards fail closed: when unsure, wait for the person or ask. Keep the site, upload and submit gates in `skills/everjobs-start/SKILL.md` until a hook enforces them.

## Changing code

Name the mechanism behind a bug. Prefer, in order: delete it; give the call to the model; one general rule; a local fix with its reason. Keep guards and fix how they check.

Add code only for a case the current code can reach with real data or a real page. A change that breaks an installed setup gets one repair item in `skills/everjobs-start/scripts/lib/upkeep.mjs`. Test behavior, not doc wording.

Before a fix, name the step of the core rebuild that replaces its code (appendix 12.2 of `everjobs-core-buildup/DESIGN.md` in BackTrackCo/tenjin-notes), or say that no step does. Each PR description lists `Deletes:`, the code it removes.

In the skill, give the model goals and hard limits. Script only the hard limits, the exact `J` contracts and the fixed legal, money and setup text.

## Reviews

To review a PR or answer a review, use `.claude/skills/review-everjobs/SKILL.md`.

## Commands

- `node --test tests/job-search/<file>.test.mjs` runs one test file. CI runs `npm test`.
- `npm run check:dashes` fails on an em dash in `README.md`, `CONTRIBUTING.md` and `.claude-plugin`.
- `npm run check:skills` checks each `skills/*/SKILL.md` parses.
