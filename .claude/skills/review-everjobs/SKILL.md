---
name: review-everjobs
description: Review or re-review a BackTrackCo/everjobs pull request. Every everjobs review and re-review runs this skill, so all reviews follow one set of rules. Use for "review everjobs #N", a BackTrackCo/everjobs PR link, or a re-review of one.
metadata:
  internal: true
---

# Review an everjobs PR

Find the cause, not the next patch: a reviewer that looks for problems always finds some, and a builder that patches each one grows the code.

Post comments only. Leave the PR's code as it is, and leave approval and merge to a person. If you wrote the change, a fresh agent that did not write it does the review.

## 1. Set up

1. Check out the PR head into a new worktree at `.worktrees/everjobs-<N>` inside the folder where this session started. Claude Code loads a repo's rules only from inside that folder, so a checkout in a temporary folder or under `.claude/` gets none. Run from the session folder, with any everjobs clone:
   ```sh
   git -C <clone> fetch origin "pull/<N>/head" && git -C <clone> worktree add --detach "$PWD/.worktrees/everjobs-<N>" FETCH_HEAD
   ```
   When you are done, run `git -C <clone> worktree remove "$PWD/.worktrees/everjobs-<N>"`.
2. Before you read the diff, open one file in the worktree other than `CLAUDE.md` and `AGENTS.md` with the Read tool, for example `package.json`. That read makes Claude Code load the repo's `CLAUDE.md` and the `AGENTS.md` it imports, the standard for this review. Do it again after a compaction. Review from the checkout, not from `gh pr diff` alone.
3. Read the PR body, the diff, the CI result at the head, the last review and every reply since. Record the head SHA.
4. Read the open PRs that touch the same files, and review this PR as one change with them.

## 2. Design pass, first

Before any line comment, list each mechanism that the PR adds or extends: a state field, a hash, a flag, a file, a `J` command, a doc rule, a line the agent must say, a test. Check each one against the AGENTS.md sections "Model or code", "The person's words" and "How to change code", and ask what breaks for a real person if we delete it. A mechanism that fails is a design finding, and it needs no trigger. When an earlier round already patched the same mechanism, say so and propose the root fix, not another patch.

## 3. Line pass

Then read the code for failures: the guards, money, legal text, what goes out in the person's name, the person's data, state, and the tests of the behavior that the PR changes. Each failure finding has:
1. **Trigger:** what makes it happen today, in the sense of "a case occurs" in "How to change code".
2. **Cost:** what the person gets wrong when it fires.
3. **Proof:** a reproduction, or a break test: change the code so that the bug happens, show that the tests still pass, and revert. Without proof, it is a question marked "not verified".

Try to kill each finding: look for the guard that already holds, or the caller that never runs. Drop a killed finding. Findings from one cause are one finding.

Propose the fix in the order of "How to change code". A test pins behavior, or data that passes through, not wording.

## 4. Tiers

- **Blocking**, holds the merge: a guard or hard limit that does not hold; a send or a filled field that the person did not allow; wrong money or legal text; the person's data lost or sent to the wrong place; a check that this PR adds and that passes without checking what it names; code that the change adds or extends and that decides meaning; a second home for something the person said; code that acts on a verdict after what it judged changed.
- **Should fix:** real, but no person gets a wrong result from it today. For example a special case that one general rule could replace, a second way to do one thing, a test that lost its only check of a behavior, code for a case that does not occur (ask for it to be deleted), or output that the person or the agent does not need.
- **Nit:** one line, with its benefit.
- **Question:** a choice the change raises, with its options. Ask once.

Post every verified finding under its tier.

## 5. Re-review

Only an open blocking finding holds a merge. Mark each earlier finding fixed, open or declined. A finding declined with a reason is settled: raise it again only when new code breaks the reason. Review only the commits since the last review. A new finding on code that you already reviewed says what the new commit broke. Two review rounds at most, then stop.

## 6. Output

Before you post, check that the live head is the head you reviewed. Post one review: `gh pr review <N> -R BackTrackCo/everjobs --comment --body-file <file>`, or `gh pr comment` on your own PR.

```text
## Review at <short-sha>: <N> blocking, <M> should fix, <K> nits
<At most three lines: can it merge, the one design question if there is one, and what waits on a person.>

What this change could delete: <one line>

### Blocking
1. **<What is wrong, and who hits it.>** <Cost.> <Proof.> <Fix.> <link>

### Should fix
1. **<What is wrong, and who hits it.>** <Cost.> <Proof.> <Fix.> <link>

### Nits
- <One line.> <link>

### Questions
1. <The question: option a, or option b.>

Not checked: <one line>
```

- Omit an empty section. A finding is at most four sentences and one link. A longer one is two findings, or a design finding.
- Cite code with a full-SHA link. No preamble, no praise, and no list of what you checked and found fine.
- A re-review starts with `## Re-review at <short-sha>: <k> of <n> closed`, then **Open** and **New**. When no finding is open or new, the whole re-review is one line: `## Re-review at <short-sha>: nothing open or new.`
