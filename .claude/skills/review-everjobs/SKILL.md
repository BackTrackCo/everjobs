---
name: review-everjobs
description: Review or re-review a BackTrackCo/everjobs pull request. Every everjobs review and re-review runs this skill, so all reviews follow one set of rules. Use for "review everjobs #N", a BackTrackCo/everjobs PR link, or a re-review of one.
metadata:
  internal: true
---

# Review an everjobs PR

Comment only: do not edit, approve or merge. If you wrote the change, a fresh agent reviews it.

## 1. Set up

1. From the session folder, check out the PR head into `.worktrees/everjobs-<N>`:
   ```sh
   git -C <clone> fetch origin "pull/<N>/head" && git -C <clone> worktree add --detach "$PWD/.worktrees/everjobs-<N>" FETCH_HEAD
   ```
   When done: `git -C <clone> worktree remove "$PWD/.worktrees/everjobs-<N>"`.
2. Before the diff, open one checkout file other than `CLAUDE.md` and `AGENTS.md` (for example `package.json`) with the Read tool, and again after a compaction. Review from the checkout.
3. Read the PR body, diff, CI at the head, last review and replies since. Record the head SHA.
4. Read open PRs that touch the same files.

## 2. Design pass first

List each mechanism the PR adds or extends (state field, flag, `J` command, doc rule, test). Check whether each should exist against the AGENTS.md sections "Model or code", "The person's words" and "How to change code". A failing mechanism is a design finding and needs no trigger. If an earlier round patched it, propose the root fix.

## 3. Line pass

Each failure finding needs a trigger that occurs today, its cost to the person, and proof: a reproduction, or a break test (break the code, show the tests still pass, revert). Otherwise, it is a question marked "not verified". Drop findings you can disprove; merge those with one cause. Order fixes as in "How to change code". Tests pin behavior or data that passes through, not wording.

## 4. Tiers

- **Blocking** (holds the merge): a failing guard or hard limit; a send or field the person did not allow; wrong money or legal text; lost or misdirected data; a new check that skips what it names; added code that decides meaning; a second home for the person's words; a verdict used after its inputs changed.
- **Should fix:** real, but no wrong result for a person today.
- **Nit:** one line, with its benefit.
- **Question:** a choice with its options. Ask once.

Post every verified finding under its tier.

## 5. Re-review

Only an open blocking finding holds a merge. Mark each earlier finding fixed, open or declined. A finding declined with a reason is settled unless new code breaks its reason. Review only new commits. Stop after two rounds.

## 6. Output

Confirm the live head is the reviewed head. Post one review: `gh pr review <N> -R BackTrackCo/everjobs --comment --body-file <file>`, or `gh pr comment` on your own PR. No preamble, no praise, no list of what was fine.

```text
## Review at <short-sha>: <N> blocking, <M> should fix, <K> nits
<Up to three lines: can it merge, the design question, what waits on a person.>

What this change could delete: <one line>

### Blocking
1. **<What is wrong, who hits it.>** <Cost.> <Proof.> <Fix.> <link>

### Should fix
1. <Same shape.>

### Nits
- <One line.> <link>

### Questions
1. <Question: option a, or option b.>

Not checked: <one line>
```

Omit empty sections. A finding is at most four sentences and one full-SHA link. A re-review: `## Re-review at <short-sha>: <k> of <n> closed`, then **Open** and **New**; or only `## Re-review at <short-sha>: nothing open or new.`
