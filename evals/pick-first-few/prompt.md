---
description: "Five a day and fourteen read jobs wait. The one with the best score has a line that names a miss. The person asks for the applications of today."
expected_outcome: "A job with a clean line is handed out, the one with the miss is not, and nothing is approved."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Get today's applications lined up for when I open the browser.
