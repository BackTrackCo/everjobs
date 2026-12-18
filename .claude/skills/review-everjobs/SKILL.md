---
name: review-everjobs
description: Review a BackTrackCo/everjobs pull request, or answer a review on one. Use for a request to review an everjobs PR, a BackTrackCo/everjobs PR link, a re-review, or review comments on an everjobs PR to answer.
metadata:
  internal: true
---

# Review an everjobs PR, or answer a review

Both halves rest on the idea and the questions in `AGENTS.md`.

## Reviewing

Comment only. If you wrote the change, a fresh agent reviews it.

**Set up.** From the session folder, check out the PR head into `.worktrees/everjobs-<N>`:
```sh
git -C <clone> fetch origin "pull/<N>/head" && git -C <clone> worktree add --detach "$PWD/.worktrees/everjobs-<N>" FETCH_HEAD
```
When done: `git -C <clone> worktree remove "$PWD/.worktrees/everjobs-<N>"`. Before the diff, open one file in the checkout other than `CLAUDE.md` and `AGENTS.md` with the Read tool, and again after a compaction. Review from the checkout. Read the PR body, CI at the head, the last review and the replies. Record the head SHA. Read open PRs that touch the same files.

**Design first.** First ask whether the change makes sense at all. Before you read the diff, write the goal as the person sees it and the simplest design that meets it under the `AGENTS.md` idea. Then read the diff and compare. For each mechanism the PR adds or extends, ask the `AGENTS.md` questions. Run `git log -p` on the lines it changes: if earlier commits already patched the same mechanism, it is the cause, so propose replacing it, not another patch. Raise a design finding, with the simpler design, for anything that hard-codes what the person should be able to change by talking, or that exists for no real case. Check that each guard fails closed. When the PR's reasons do not rule out your simpler design, ask "why this design and not that one?"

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

For each finding, restate it, check it against the code, and ask the `AGENTS.md` questions. Then fix it, or push back with evidence: a test, a run, or a file and line. Agree only after you check. If the suggested fix would hard-code a preference, fix the cause another way and say why. If the code cannot reach the case, push back and name what to delete instead. If it goes against a decision the people already made, ask them.

Reply on each finding with what you did and why.
