---
name: review-everjobs
description: Review or re-review a BackTrackCo/everjobs pull request. vraspar's sessions and A1igator's loop both run this skill for every everjobs review, so both reviews follow one set of rules. Use for "review everjobs #N", a BackTrackCo/everjobs PR link, or a re-review of one.
metadata:
  internal: true
---

# Review an everjobs PR

vraspar's sessions and A1igator's loop both run this skill for every everjobs review and re-review. It is marked internal, so the skills installer does not give it to users. Find the cause, not the next patch. Do not generate work.

Why: each review finding came with a local fix, and the builder applied every fix. The yes to sending automatically on #29 took three rounds of patches before the cause, a hash of every setting, was deleted. A reviewer that looks for problems always finds some.

Do not edit the PR. Do not approve, request changes or merge: a person does that. If you wrote the change, a fresh agent that did not write it does the review.

## 1. Set up

1. From any everjobs clone, check out the PR head into a new temporary worktree, and note the path it prints. Do not use a working checkout: it is often on another branch.
   ```sh
   D=$(mktemp -d) && git fetch origin "pull/<N>/head" && git worktree add --detach "$D" FETCH_HEAD && echo "$D"
   ```
   When you are done, run `git worktree remove <that path>`.
2. Read `AGENTS.md` in that worktree, the whole file. It is the standard for this review. A session that started outside an everjobs checkout has not loaded it.
3. Read the backlog issue (`gh issue list -R BackTrackCo/everjobs --search "everjobs backlog in:title"`): the merge order, the decided facts and the open decisions. A decided fact is not a finding.
4. Read the PR body, the diff, the CI result at the head, the last review and every reply since. Record the head SHA.
5. Read the open PRs that touch the same files, and review this PR as one change with them.

## 2. Design pass, first

Before any line comment, list each mechanism that the PR adds or extends: a state field, a hash, a flag, a file, a `J` command, a doc rule, a line the agent must say, a test. Check each one against the AGENTS.md sections "Who decides what", "One thing, one home" and "Keep it small", and ask what breaks for a real person if we delete it. A mechanism that fails is a design finding, and it needs no trigger. When an earlier round already patched the same mechanism, step 3 of "Before you fix anything" applies: one owner call, not another patch.

## 3. Line pass

Then read the code for failures: the guards, money, legal text, what goes out in the person's name, the person's data, state, and the tests of the behavior that the PR changes. Each failure finding has:
1. **Trigger:** what makes it happen today, in the sense of "a case occurs" in "Keep it small".
2. **Cost:** what the person gets wrong when it fires.
3. **Proof:** a reproduction, or a break test: change the code so that the bug happens, show that the tests still pass, and revert. Without proof, it is an owner call marked "not verified".

Try to kill each finding: look for the guard that already holds, the caller that never runs, the decided fact that allows it. Drop a killed finding. Findings from one cause are one finding.

Propose the fix in the order of "Before you fix anything". A test pins behavior, or data that passes through, not wording.

## 4. Tiers

- **Blocking**, holds the merge: a guard or hard limit that does not hold; a send or a filled field that the person did not allow; wrong money or legal text; the person's data lost or sent to the wrong place; a check that this PR adds and that passes without checking what it names; a change against a decided fact; code that the change adds or extends and that decides meaning; a second home for something the person said; code that acts on a verdict after what it judged changed.
- **Should fix:** real, but no person gets a wrong result from it today. For example a special case that one general rule could replace, a second way to do one thing, a test that lost its only check of a behavior, code for a case that does not occur (ask for it to be deleted), or output that the person or the agent does not need.
- **Nit:** one line, with its benefit.
- **Owner call:** a question with its options, for vraspar and A1igator. Scope, the backlog and product choices are owner calls. Ask once.

Post every verified finding under its tier.

## 5. Re-review

"Review rounds" in AGENTS.md says what holds a merge and when rounds stop. Mark each earlier finding fixed, open or declined, and raise a declined one again only when new code breaks its reason. Review only the commits since the last review. A new finding on code that you already reviewed says what the new commit broke.

## 6. Output

Before you post, check that the live head is the head you reviewed. Post one review: `gh pr review <N> -R BackTrackCo/everjobs --comment --body-file <file>`, or `gh pr comment` on your own PR.

```text
## Review at <short-sha>: <N> blocking, <M> should fix, <K> nits
<At most three lines for vraspar and A1igator: can it merge, the one design question if there is one, and what waits on them.>

What this change could delete: <one line>

### Blocking
1. **<What is wrong, and who hits it.>** <Cost.> <Proof.> <Fix.> <link>

### Should fix
1. **<What is wrong, and who hits it.>** <Cost.> <Proof.> <Fix.> <link>

### Nits
- <One line.> <link>

### Owner calls
1. <The question: option a, or option b.>

Not checked: <one line>
```

- Omit an empty section. A finding is at most four sentences and one link. A longer one is two findings, or a design finding.
- Cite code with a full-SHA link. No preamble, no praise, and no list of what you checked and found fine.
- A re-review starts with `## Re-review at <short-sha>: <k> of <n> closed`, then **Open** and **New**. When no finding is open or new, the whole re-review is one line: `## Re-review at <short-sha>: nothing open or new.`
