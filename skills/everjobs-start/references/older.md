# Moving an older setup

1. `J older` prints old settings. `widest` is the most they allowed.
2. Write them into the document or `template` in the person's words. Drop nothing, add nothing. What fits nowhere goes under "What fits me" as it stands. There too:
   - `widest.showFirst`: put the line `Show first: <them>` into the block. Code then holds such a form for their yes.
   - `widest.jobSites`: put the line `Job site listings: <it>` into the block. With `you apply`, give them each such job with its link in `siteLinks`, and do nothing on that site.
   - Each limit in `unattended` (`minScore`, `excludeLevels`, `hosts`): a line of its own that a job outside it is shown to them first. `emailMinScore` is one for emails alone: say so. Their search places are not such a limit.
   - `applyMode` `open_only`: they only want to see jobs, fill none unasked. `Send` is not "you press submit".

   The line "Not asked yet" of the template goes: they were asked before. So does `First list`, but with `widest.pick` it stays: their pick from the first list still waits (`references/first.md`, 5).

   Each saved answer with its question. One with `perJob` holds for the job in `givenFor` alone, so write that job with it. Another one holds for every job, but when it depends on a place or a country, write the one in `givenFor` with it. Leave out one with `firstOption`, and a `perJob` answer on pay or the right to work. What they allowed (legal boxes, written answers): "Boxes I tick", "My goal and pace". The `writing` files: "How I write". `contacts`, `events` and the drafts of `leads`: `tools/people.md`, by people.md.
3. Set the five lines no wider than `widest`, then `J older --done`. It names a wider line. `widest.paid.on` names what they pay for: write it into `Paid` with no amount, and `free only` when it is empty. With `widest.send` at `on my own` they sent alone before and it goes on: write it and ask nothing. Else only a new sentence from them turns that on, as for a new person.
4. `wake`: their search ran by itself while a session was open, and it goes on: ask nothing. Write under "My goal and pace": "The search runs by itself while a session is open: `J wake <wake>`." and start it (wake.md). A scheduled task that still names the earlier command goes away.
5. Tell them briefly, in the reply that ends the turn: each line of the note's `tell` (forms that waited keep their answers, and a yes holds for the same ones), what moved or not (`textsLeftOut` counts the texts for one job that they approved or edited: a new one is written), how sending stands and why, and that their words decide each job. When the `why` of the note has a text on sending alone, give it as printed, and say that one sentence changes it. When the note has `ask`, put that question into the same reply. The companies that they name go into `Ask first`. `J told <id>` prints all this once more and closes the note: run it as the last command before that reply.
