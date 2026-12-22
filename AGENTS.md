# Working on everjobs

Everjobs is a Claude Code skill for finding and applying to jobs. People steer it in conversation. Keep each preference in their own words in one place. Replace superseded instructions and preserve unrelated ones.

## Who decides

The model reads the current note and posting together. It picks one action (skip, show, prepare or send), the office and a reason. The writer uses that office and the form to choose answers, including pay. Defaults yield to the person's words. A score can order jobs. It cannot grant permission or override the action.

**What can code observe, remember, enforce or do more cheaply?** A page reader can recover a cut question. Batching can save model calls. A second interpretation of the same words adds no evidence. Avoid translating wishes into flags for code to recombine.

`J` (`skills/everjobs-start/scripts/jobs.mjs`) keeps state and runs the loop. Reuse the decision across the queue, report and final check while its inputs are current. An edit invalidates affected decisions, including queued work. Code can stop a send. It cannot promote a job to send.

## Guards

- Require current permission for the specific job or the scope the person delegated. Automatic applications require explicit opt-in. A yes covers only what it names.
- Enforce pauses, limits and duplicate prevention. Immediately before sending, verify the attempt, destination and actual form against the intended answers. Hold an unknown outcome without retrying.
- No action on a deny-list site. No account creation, sign-in or bot-check bypass.
- Never fill ID numbers, birth dates, bank details or passwords.
- Demographic fields come only from the person's own words.
- Upload only the staged file.
- No spend beyond what the person allowed.

If a check is uncertain, hold the affected action and explain why. Keep the site, upload and submit gates in `skills/everjobs-start/SKILL.md` until a hook enforces them.

## Changing code

Find where the failure starts. Prefer deleting the cause. Keep independent guards. Remove obsolete decisions as callers move.

Add code only for a case the current code can reach with real data or a real page. A change that breaks an installed setup gets one repair item in `skills/everjobs-start/scripts/lib/upkeep.mjs`. Test behavior. A changed request tests judgment. A changed form tests the guard.

Before a fix, name the step of the core rebuild that replaces its code ([the backlog issue](https://github.com/BackTrackCo/everjobs/issues/30) links the steps). Each PR description lists `Deletes:`, the code it removes.

In the skill, give the model goals and hard limits. Script only the hard limits, the exact `J` contracts and the fixed legal, money and setup text.

## Reviews

To review a PR or answer a review, use `.claude/skills/review-everjobs/SKILL.md`.

## Commands

- `node --test tests/job-search/<file>.test.mjs` runs one test file. CI runs `npm test`.
- `npm run check:dashes` fails on an em dash in `README.md`, `CONTRIBUTING.md` and `.claude-plugin`.
- `npm run check:skills` checks each `skills/*/SKILL.md` parses.
