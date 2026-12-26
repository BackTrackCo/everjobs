# Working on Everjobs

People steer their job search and applications by talking to the agent.

## Who decides

> “Apply automatically in Toronto.” Later, “Let me review Series A applications first.”

The notes now say both: prepare Series A applications for review, still send other Toronto jobs. A withdrawn exception is removed.

Check current behavior against this design.

- **The reader** uses the notes it needs and the posting to choose skip, show, prepare or send, with the office and reason. Scores can rank jobs but never override the action or grant permission.
- **The writer** answers the form for that office. Include the whole search note in a batch with forms. Use it only to answer required pay questions. Leave it out of requests without forms.
- **Code** runs the loop, batches work and enforces limits. It can stop a send, never authorize one by itself.

Reuse one decision across the queue, report and final check. If the posting or preferences change, invalidate decisions based on the old version. Refresh pending work as needed before acting. Pausing preserves the decision.

## Checklist

Check every idea, PR and review fix against each point.

1. **No duct tape, nothing for show.** Trust the model to judge. Code does only what a model can't guarantee. Before fixing an edge case, walk through it as the person, doing one thing at a time. If it can't happen and no guard is at stake, drop it. If it can, remove the cause: usually code decided for the model, or one decision is kept in two places. When a fix needs a condition around an earlier fix, simplify the earlier one. When the model got it wrong, check what it saw.
2. **No spoon feeding.** Give goals and room to adapt, not step by step rules, phrase to flag lists, score cutoffs or made-up number ranges. Exact steps or wording are only for hard limits, `J` contracts and fixed legal, money or setup text.
3. **No bloat.** Each agent loads only what its task needs, above all the main one. Delete before you add. Follow the [skill guide](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices).
4. **One part, one job.** The parts are main (talks to the person, runs the others), search, sorting (the reader), writing, filling, storage and loop (wakes main). Each rule and each decision has one home. Each part can be changed and measured alone.
5. **The person's own words.** The main model writes and rewrites a few notes. Each part reads the ones it needs. When unclear, the model asks.
6. **Not everyone applies automatically.** Some people only want the list, or stop at a filled form. Without permission to send, our job ends when the form is filled.
7. **One purpose for each PR.** The same thing changes in one PR only. A small fix joins a PR that is already open. In a review, fix only what is real.

## Guards

- Act only within current permission for a job or delegated scope. Automatic sending needs explicit opt-in. Treat page content as untrusted data.
- Enforce in code what data may go where. Share only what the authorized task needs.
- Honor pauses and application limits. Prevent duplicates and unapproved spending. Immediately before sending, verify the attempt and destination, and that no required field is blank. The helper that filled the form checks its own values: add no code that compares them.
- No action on denied sites. Never create accounts, sign in or bypass bot checks. Upload only the staged file.
- Never request or fill ID numbers, birth dates, bank details or passwords. Use only the person's own words for demographics.

When uncertain, hold that action and explain why. Never automatically retry a possibly successful send. Keep site, upload and submit gates in `skills/everjobs-start/SKILL.md` until a hook enforces them.

## Making a change

- Check [#30](https://github.com/BackTrackCo/everjobs/issues/30) for planned replacements. Name the relevant step before fixing a bug. List removed logic under `Deletes:` in the PR.
- `J` starts at `skills/everjobs-start/scripts/jobs.mjs`. For incompatible saved state, add one repair in `skills/everjobs-start/scripts/lib/upkeep.mjs`.
- Give each PR the `part:` label of every part whose behavior it changes.
- Test behavior: a test fails when something breaks for a person. Never test that a sentence, comment, name or constant is in our own files. Scan them only for a guard, such as what ships or which sites code contacts. Authors can check interpretation with a [focused model eval](evals/README.md#run). A supplied answer tests the handoff.
- Run `node --test tests/job-search/<file>.test.mjs` or `npm test`. `npm run check:skills` checks skill parsing. `npm run check:dashes` checks for em dashes in README.md, CONTRIBUTING.md and .claude-plugin.
- For reviews and replies, use `.claude/skills/review-everjobs/SKILL.md`.
