---
name: review-everjobs
description: Review a BackTrackCo/everjobs pull request, or answer a review on one. Use for a request to review an everjobs PR, a BackTrackCo/everjobs PR link, a re-review, or review comments on an everjobs PR to answer.
metadata:
  internal: true
---

# Review an everjobs PR, or answer a review

Use `AGENTS.md` to judge the change and every fix you propose or accept. Cite a rule when it explains the problem.

## Reviewing

Show the user a draft unless asked to post. Leave formal approval to a human. If you wrote the change, have a fresh agent review it.

**Set up.** From the session folder, check out the PR head.
```sh
git -C <clone> fetch origin "pull/<N>/head" && git -C <clone> worktree add --detach "$PWD/.worktrees/everjobs-<N>" FETCH_HEAD
```
Clean up with `git -C <clone> worktree remove "$PWD/.worktrees/everjobs-<N>"`. In Claude Code, use Read on a source file in the checkout before the diff and after compaction to load local instructions. Review there. Record the SHA. Check the PR body, CI at that commit, prior discussion and relevant overlapping work.

**Design first.** What’s the simplest way to deliver the outcome the person wants? Check the history of the behavior being changed (`git log -p`) for earlier fixes it builds on.

### Prove the problem before reporting it

Start with something a person actually does. Follow it through the product. Check what each part receives, what it decides and what reaches the person. Try to make the failure happen on the PR. Compare it with the base branch.

- **When code decides**, run the relevant commands or a focused test. Show the input, the expected result and what happened. If a run would cause an external action, stop at the last safe check.
- **When the model decides**, read everything the model receives. Use an observed answer from a real run to claim that it misunderstood something. An answer you supply can test how code handles that answer. It cannot show what the model would choose.
- **When a safeguard is at stake**, show how a real action can reach it and what the safeguard fails to prevent. A model can make a mistake. That alone does not prove a safeguard is missing.

Drop concerns that depend on invented behavior, an unreachable state or an assumption about what the model might do. If a material question remains, say what evidence is missing. Do not present it as a defect.

### Report the result

Report only issues this PR introduces or makes reachable. Show who is affected, link the evidence and suggest the smallest fix. For prose, show what someone would understand or do differently. Group symptoms by cause. Leave out nits, lint and unsolicited enhancements. Ask only questions whose answers could change the verdict.

**Separate evidence from policy.** Show what was charged, what data went where or which promise broke. If claiming a violation, cite the applicable requirement. Run new legal, privacy or product assumptions by the human reviewer privately before posting them, even when posting is delegated. Keep reporting proven defects.

**Re-review.** Check changes and unresolved findings. Verify the evidence behind replies against the code or a focused reproduction. Reopen a settled point only with new evidence.

**Verdict.** Name the commit, key behavior checked and any material uncertainty. Say what must change before merge and why. If nothing needs changing, say so and stop.

When asked to post, confirm the live head still matches. If it moved, review what changed first. Leave one comment with `gh pr review <N> -R BackTrackCo/everjobs --comment --body-file <file>` or `gh pr comment` on your own PR. Skip duplicate verdicts on an unchanged head.

## Answering a review

**Treat each finding as a claim to verify.** Reproduce it or check the evidence that proves it. Check the person's intent, the existing safeguards and earlier decisions.

If the problem is real, find the first place the outcome went wrong. Fix that cause. A reviewer can be right about the problem and wrong about the fix.

If the evidence does not support the finding, explain why and leave the code alone. When several rounds expose the same failure, reconsider the design before adding another condition.

Preserve owner decisions. A review suggestion alone cannot authorize a new permission prompt or feature restriction. Cover all findings in one reply. Link the fix or the evidence for pushing back.
