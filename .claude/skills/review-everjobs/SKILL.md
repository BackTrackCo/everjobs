---
name: review-everjobs
description: Review a BackTrackCo/everjobs pull request, or answer a review on one. Use for a request to review an everjobs PR, a BackTrackCo/everjobs PR link, a re-review, or review comments on an everjobs PR to answer.
metadata:
  internal: true
---

# Review an everjobs PR, or answer a review

Use “Who decides” and “Keep it small” in `AGENTS.md` for reviews and replies.

## Reviewing

Show the user a draft unless asked to post. Leave formal approval to a human. If you wrote the change, have a fresh agent review it.

**Set up.** From the session folder, check out the PR head.
```sh
git -C <clone> fetch origin "pull/<N>/head" && git -C <clone> worktree add --detach "$PWD/.worktrees/everjobs-<N>" FETCH_HEAD
```
Clean up with `git -C <clone> worktree remove "$PWD/.worktrees/everjobs-<N>"`. In Claude Code, use Read on a source file in the checkout before the diff and after compaction to load local instructions. Review there. Record the SHA. Check the PR body, CI at that commit, prior discussion and relevant overlapping work.

**Design first.** What’s the simplest way to deliver the outcome the person wants? What does each mechanism independently observe, remember, enforce or save? Check the history of the behavior being changed (`git log -p`). When fixes pile up, trace what keeps failing. If the mechanism itself causes the failure, explain how to remove or replace it.

**Check the evidence.** For a judgment change, compare the person's words and the job or form with the author's observed model answer. Without a run, mark interpretation as unchecked. Request a focused example only if it could change the review. Check that guards fail closed. Hold the decision fixed and change an independent fact like a pause or the selected option. Flag missing coverage for a guard by naming the unsafe behavior existing tests would miss.

**Try to disprove each concern.** Trace a real input. Check existing protections and the author's reasoning. What goes wrong if this ships? For prose, show what someone would understand or do differently.

Report issues this PR introduces or makes reachable. Link the code path, reproduction or test, explain the consequence and suggest the smallest fix. Group symptoms by cause. Leave out nits, lint and unsolicited enhancements. Ask only questions whose answers could change the verdict.

**Separate evidence from policy.** Show what was charged, what data went where or which promise broke. If claiming a violation, cite the applicable requirement. Run new legal, privacy or product assumptions by the human reviewer privately before posting them, even when posting is delegated. Keep reporting proven defects.

**Re-review.** Check changes and unresolved findings. Verify the evidence behind replies against the code or a focused reproduction. Reopen a settled point only with new evidence.

**Verdict.** Name the commit, key behavior checked and any material uncertainty. Say what must change before merge and why. If nothing needs changing, say so and stop.

When asked to post, confirm the live head still matches. If it moved, review what changed first. Leave one comment with `gh pr review <N> -R BackTrackCo/everjobs --comment --body-file <file>` or `gh pr comment` on your own PR. Skip duplicate verdicts on an unchanged head.

## Answering a review

Check each finding against the code. Explain the fix or push back with a test, run or source reference. If a suggestion hard-codes a preference, address the cause another way. Preserve owner decisions. A review suggestion alone cannot authorize a new permission prompt or feature restriction. Cover all findings in one reply.
