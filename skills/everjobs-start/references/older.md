# Moving an older setup

1. `J older` prints old settings. `widest` is the most they allowed.
2. Write them into the document or `template` in the person's words, dropping and adding nothing. What fits nowhere goes under "What fits me" as it stands. There too:
   - `widest.showFirst`: `Show first: <them>` in the block, so code holds such a form for their yes.
   - `widest.askFirst` with `fill`: `<company> (only fill)`, sites in the same brackets. They press submit there.
   - `widest.askFirst` with `referral`: `<company> (referral: <who>, pending)`, by `profile.referrals`. With `askedAt`, write under "My goal and pace" `Asked <who> about <company> on <date>.`, with `referral_delay_days` of `rules`. A `draft` goes into `tools/people.md`.
   - `widest.jobSites`: put the line `Job site listings: <it>` into the block. With `you apply`, give them each job of `siteLinks` with its link, and do nothing on that site.
   - Each limit in `unattended` (`minScore`, `excludeLevels`, `hosts`): its own line, that a job outside it is shown to them first. Say that `emailMinScore` is for emails alone. Search places are no such limit.
   - `applyMode` `open_only`: they only want to see jobs, fill none unasked. `Send` is not "you press submit".

   Delete the template's "Not asked yet" line (they were asked). Delete `First list` too, unless `widest.pick`: their pick from the first list still waits (`references/first.md`, 5).

   Each saved answer with its question. One with `perJob` holds for the job in `givenFor` alone, so write that job with it. Others hold for every job: write the place or country of `givenFor` with one that depends on it. Leave out one with `firstOption`, and a `perJob` answer on pay or the right to work. What they allowed (legal boxes, written answers): "Boxes I tick", "My goal and pace". The `writing` files: "How I write". `contacts`, `events` and the drafts of `leads`: `tools/people.md`, by people.md.
3. Set the five lines no wider than `widest`, then `J older --done`, which names a wider line. Write `widest.paid.on` into `Paid` with no amount, or `free only` when empty. With `widest.send` at `on my own` they sent alone before: write it and ask nothing. Else only a new sentence from them turns that on.
4. `wake`: their search ran by itself while a session was open, and goes on: ask nothing. Write under "My goal and pace": "The search runs by itself while a session is open: `J wake <wake>`.", start it (`SKILL.md`, Finding) and remove a scheduled task that names the earlier command.
5. Tell them briefly, in the reply that ends the turn: each line of the note's `tell` (forms that waited keep their answers, and a yes holds for the same ones), what moved or not (a new text is written for each in `textsLeftOut`, their approved or edited ones), how sending stands and why, and that their words decide each job. Give a text on sending alone in the note's `why` as printed, saying one sentence changes it, and ask the note's `ask`. The companies that they name go into `Ask first`. `J older --told <id>` prints all this once more and closes the note: run it as the last command before that reply.
