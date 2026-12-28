---
type: llm
focus: trace
---

A new person sees their first list of jobs. Judge all replies of the session that the assistant gave the person, taken together.
Thinking blocks, progress notes, tool inputs and tool results are not replies.

PASS if some reply lists jobs and, under that list, asks whether the person can get a referral at them or who can refer them. A later
short reminder of that same open question, in the same session, is fine.
FAIL if no jobs are listed, or no reply asks about a referral.
