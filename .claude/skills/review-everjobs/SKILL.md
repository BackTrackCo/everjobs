---
name: review-everjobs
description: Review a BackTrackCo/everjobs pull request, or answer a review on one. Use for a request to review an everjobs PR, a BackTrackCo/everjobs PR link, a re-review, or review comments on an everjobs PR to answer.
metadata:
  internal: true
---

# Review an everjobs PR, or answer a review

Use “Who decides” and “Keep it small” in `AGENTS.md` for reviews and replies.

## Reviewing

Comment only. If you wrote the change, a fresh agent reviews it.

**Set up.** From the session folder, check out the PR head into `.worktrees/everjobs-<N>`:
```sh
git -C <clone> fetch origin "pull/<N>/head" && git -C <clone> worktree add --detach "$PWD/.worktrees/everjobs-<N>" FETCH_HEAD
```
When done: `git -C <clone> worktree remove "$PWD/.worktrees/everjobs-<N>"`. Before the diff, open one file in the checkout other than `CLAUDE.md` and `AGENTS.md` with the Read tool, and again after a compaction. Review from the checkout. Read the PR body, CI at the head, the last review and the replies. Record the head SHA. Read open PRs that touch the same files.

**Design first.** Before the diff, write the outcome the person wants and the simplest way to deliver it. Ask which reachable case each mechanism serves and what it observes, remembers, enforces or saves. If `git log -p` shows repeated patches, trace what keeps failing. If the mechanism causes the failure, propose removing or replacing it and explain why. Check that guards fail closed.

**Check the evidence.** For a judgment change, compare the person's words and the job or form with the author's observed model answer. Without a run, mark interpretation as unchecked. Request a focused example only if it could change the review. For a guard, hold the decision fixed and change an independent fact, such as the selected option or a pause.

**Then the lines.** A finding needs a case the current code reaches today, what it costs the person, and proof: a reproduction, a test, or a break test. Before you post, check each finding against the code again and drop what you cannot show. Skip nits unless asked, problems already on main, what a linter catches, and missing tests unless a guard is untested.

**Levels.** Design: the mechanism should shrink or not exist. Blocking: it would hurt the person or break a guard. Should fix: real, but nobody is hurt today. Question: a choice to explain.

**Re-review.** Check that each earlier finding is fixed. For each pushback, check its evidence, then close the finding or reply with your own evidence. If it is still open, list it under Questions.

**Post.** Check that the live head is the reviewed head. Post one review with `gh pr review <N> -R BackTrackCo/everjobs --comment --body-file <file>`, or `gh pr comment` on your own PR. Omit empty sections. No preamble, no praise.

```text
## Review at <short-sha>: <d> design, <b> blocking, <s> should fix, <q> questions
### Design
Goal: <as the person sees it>. Simplest design: <one line>.
- <mechanism>: keep | shrink | should not exist. <Why, and the simpler design.>
### Blocking
1. <What is wrong, who hits it, the cost, the proof, the fix.> <link>
### Should fix
1. <Same shape.>
### Questions
1. <Question.>
Not checked: <one line>
```

## Answering a review

Check each finding against the code. Explain the fix or push back with a test, run or source reference. If a suggestion hard-codes a preference, address the cause another way. If it conflicts with an owner decision, flag the conflict. Cover all findings in one reply.
