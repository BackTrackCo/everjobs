# Evals

## Run

There is no behaviour case for the job search skill at present. The cases and `reader.mjs` seeded and graded the state of the earlier
skill, and would fail on the rebuilt one, so they went with it. They are in the history of this folder and want a port: a seed with the
commands of `skills/everjobs-start/scripts/j.mjs`, and graders for its state, which is one line of JSON in
`.tenjin-skills/everjobs/state.json`, and for the person's document, `how-i-apply.md`, beside it. The cases to bring back first are those
on what may be sent or paid, on an order inside a posting, and on a "never".

## What stays

- `data/`: the made-up people, their postings and the key that the earlier cases used.
- `score.mjs`: scores the piles in a run's saved `state.json` against the key, `node evals/score.mjs <person> <state.json>...`
  (`tests/score.test.mjs`). A strong job that was skipped, marked maybe or never reached fails the run; one marked maybe where the key
  takes strong or maybe is left to a person.
- `review/`: the cases of the review skill (`node evals/review/run.mjs`).

## The key

`data/labels.json` gives each person's pile for each posting: strong (the person would apply; saved as `fit`), maybe (one real doubt
or two small ones; saved as `possible`) or no (skipped). `by` says who decided: a person for 6 of the 48 piles, else Opus and Sonnet,
which marked each posting alone and agreed. `also` is the neighbor pile that a marker named on a close call that nobody confirmed. It
is never strong. Erin (Toronto, remote only) and Lucas (Berlin, office or hybrid, German Blue Card) are made up; the postings are real
public postings. Settle a label from the posting and the person's wishes, never to make a run pass.
