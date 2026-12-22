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

**Design first.** Before the diff, write the outcome the person wants and the simplest way to deliver it. Apply “Who decides” in `AGENTS.md`. Check what each added mechanism observes, remembers, enforces or saves. Use `git log -p` on the affected lines to find repeated patches. Look for an old decision that can be deleted. Check that each guard fails closed.

**Test the claim.** For judgment, show the person's words, the job or form, the model's answer and the outcome they wanted. A supplied answer tests what happens downstream. Only a model run tests interpretation. For a guard, hold the decision fixed and change an independent fact, such as the selected option or a pause. Never turn a missed preference into another code veto over the same words.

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
