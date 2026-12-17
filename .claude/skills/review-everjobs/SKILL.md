---
name: review-everjobs
description: Review or re-review a BackTrackCo/everjobs pull request. vraspar's sessions and A1igator's loop both use this skill for every everjobs review, so both reviews follow one set of rules. Use for "review everjobs #N", a BackTrackCo/everjobs PR link, or a re-review of one.
---

# Review an everjobs PR

Find the cause, not the next patch. Do not generate work.

Why: on everjobs, each review finding came with a local fix, and the builder applied every fix. The yes to sending automatically on #29 took three rounds of patches before the cause, a hash of every setting, was deleted. A reviewer that looks for problems always finds some. This skill makes the review name the mechanism, prefer deleting it, and let only blocking findings hold a merge.

Do not edit the PR. Do not approve, request changes or merge: a person does that. If you wrote the change, do not review it: a fresh agent that did not write it runs this skill.

## 1. Set up

1. Check out the PR head into a new temporary worktree, from any everjobs clone. Do not use a working checkout: it is often on another branch.
   ```sh
   DIR=$(mktemp -d "${TMPDIR:-/tmp}/everjobs-review-XXXXXX")
   git fetch origin "pull/<N>/head" && git worktree add --detach "$DIR" FETCH_HEAD
   ```
   Run `git worktree remove "$DIR"` when you are done.
2. Read `AGENTS.md` in that worktree, the whole file. It is the standard for this review, and its section "Review rounds" says what holds a merge. A session that started outside an everjobs checkout has not loaded it.
3. Read the backlog issue (`gh issue list -R BackTrackCo/everjobs --search "everjobs backlog in:title"`): the merge order, the decided facts and the open decisions. A decided fact is not a finding.
4. Read the PR body, the diff, the CI result at the head, the last review that used this skill, and every reply since. Record the head SHA.
5. Read the open PRs that touch the same files. Review this PR as one change with them.

## 2. Design pass, first

Before any line comment, list each mechanism the PR adds or extends: a state field, a hash or version, a flag, a file, a `J` command, a rule in a doc, a scripted line for the agent, a test. For each one, ask:
- Should it exist? What breaks for a real person if we delete it?
- Does code decide what something means, or what the person wants? (AGENTS.md, "Who decides what".)
- Is it a second home, or a second way to do one thing?
- Did an earlier fix touch the same mechanism? Read the earlier review rounds, and run `git log -L` on its lines.

A mechanism that fails one of these is a design finding. It needs no trigger. Its fix is the deletion, or the move to the model, with what the person or the model does instead. If an earlier round already patched the same mechanism, do not propose another patch: write one owner call to vraspar and A1igator that names the mechanism, the bugs it caused and the deletion.

## 3. Line pass

Then read the code for failures: the guards, money, legal text, what goes out in the person's name, the person's data, state, and the tests of the behavior that the PR changes. Each failure finding needs:
1. **Trigger:** what makes it happen today: a caller that runs, a page or input that arrives, a state that a real run reaches. A rollback, an older copy of the code, or an input you type yourself is not a trigger.
2. **Cost:** what the person gets wrong when it fires.
3. **Proof:** a reproduction, or a break test: change the code so that the bug happens, show that the tests still pass, and revert. Say which one you did. Without proof, write "not verified" and make it an owner call.

Then try to kill each finding: look for the guard that already holds, the caller that never runs, the decided fact that allows it. Drop a killed finding. Several findings from one cause are one finding, with the instances under it.

## 4. The fix you propose

Use the first of these that works:
1. Delete the mechanism.
2. Give the call to the model.
3. Replace several cases with one general rule.
4. A local fix, with one line on why 1 to 3 do not work.

A guard stays: fix how it checks or what it shows. For what the agent says or does, delete the rule or state the goal; never propose a scripted line. Do not ask for code, a test or a doc line for a case that has no trigger. A test pins behavior or data that passes through, not wording.

## 5. Tiers

- **Blocking**, holds the merge: a guard or hard limit that does not hold; a send or a filled field that the person did not allow; wrong money or legal text; the person's data lost or sent to the wrong place; a check that passes without checking the behavior it names; a change against a decided fact; code that the change adds or extends and that decides meaning; a second home for something the person said; code that acts on a verdict after what it judged changed.
- **Should fix:** real, but no person gets a wrong result from it today. For example a special case that one general rule could replace, a second way to do one thing, a test that lost its only check of a behavior, code for a case that does not occur (ask for it to be deleted), or output that the person or the agent does not need.
- **Nit:** one line, with its benefit.
- **Owner call:** a question with its options, for vraspar and A1igator. Scope, the backlog and product choices are owner calls. Ask once.

Post every verified finding under its tier.

## 6. Rounds

The section "Review rounds" in AGENTS.md binds the reviewer and the builder. A re-review:
- Marks each earlier finding fixed, open or declined. A finding declined with a reason is settled. Raise it again only when new code breaks that reason.
- Reviews only the commits since the last review. A new finding on code you already reviewed needs one more sentence: what the new commit broke.
- After the second round, writes no new findings: it lists what is still open for vraspar and A1igator, and stops.

## 7. Output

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
- Cite code with a full-SHA link.
- No preamble, no praise, and no list of what you checked and found fine.
- A re-review starts with `## Re-review at <short-sha>: <k> of <n> closed`, then **Open** and **New**. When nothing holds the merge, the whole re-review is one line: `## Re-review at <short-sha>: nothing left that holds the merge.`
