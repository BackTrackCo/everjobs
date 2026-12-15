# Rules for agents working on everjobs

Read this file before any change or review in this repo.

## Critical: code keeps the hard limits, the model reads the person

This rule comes first. It wins over any doc, code comment or review finding that disagrees with it. A change that breaks it is a blocking finding.

**Code does three things, and only these:**

1. **Checks exact facts.** Examples: the same URL, a closed posting, a job already applied to, a required field that is empty, counts and caps, exact reuse of a saved answer, and the shape of what the model hands back.
2. **Guards actions, and fails closed:**
   - consent, and a yes bound to the exact form hash
   - allowed hosts, and the employer's own posting
   - fields that are never filled (ID numbers, birth dates, bank details, passwords), demographic (EEO) fields filled only from the person's own words, and uploads of the staged file only
   - money: amounts, timing and limits
   - the score bar for sending on its own

   When a guard is not sure, the job waits for the person, or the field is asked. Nothing is sent.
3. **Runs the loop:** schedule, watcher, lease, state, reads of boards and APIs, cost and report.

**The model makes every judgment:**

- what the person meant, for example "all", "the first 3" or "everything but Acme"
- fit, role, level, place and pay, judged against the person's own words
- which company a rule names. A loose name match is allowed only where a wrong match makes the job wait, as in an exclude rule. Where a wrong match would act (fill or send), the model resolves the name once and code matches the stored answer exactly.
- a typed date, mapped to the form's options
- which question to ask, and its words

**A limit on which jobs to find, send or skip exists only if the person said it or confirmed it.** Code and docs never write those limits from the search, the resume or a default. The guards in item 2 are not the person's limits, and they stay.

**Plan, check, run.** The model hands code a plan, for example job keys with a reason for each. Code checks the plan against the hard limits and then runs it. Code does not guess what the person meant.

**Do not move a judgment into code to save tokens.** The saving is small. Each case costs a review round and a regression.

### Why this rule exists

Code that reads meaning breaks one case at a time:
- A title word check held a fit-95 "Member of Technical Staff" job for a person who searched for "software engineer", so the person was never asked about it.
- A fill-only rule for "Meta" matched "Metabase", so the browser filled a form the person never approved.
- "I may start in June 2027" went onto a form as May 2027.

Each review round found one more case, and each fix added one more special case. An earlier cleanup set this same rule, but only in a PR description, and the special cases came back. That is why the rule is in this file.

Some code and docs on main still break this rule, for example the title checks in `lib/apply.mjs` and step 8 of `references/setup.md`. Do not copy them and do not extend them. Moving them to the model is separate work.

## When you change code

- First ask: **does this change add code that reads meaning?** If it does, give that call to the model.
- A fix deletes code or hands the call to the model. Do not add a special case for one input.
- When the same kind of finding comes back a second time, fix the class, not the case. For example, one rule for jobs the person picked, not one fix for each limit.
- Each rule has one place: a code check, or one doc the skill's model reads. Do not copy it into a second place. Until a hook enforces them, the host, upload and submit gates stay in SKILL.md.
- Test behavior. Do not add tests that read the skill's docs or match their wording.

## When you review

- Check the critical rule first.
- A fix that adds a special case where the class could be removed is a should-fix finding.
