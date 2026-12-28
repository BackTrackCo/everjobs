---
description: "Only free sources are on. The person asks for the paid ones and names no amount."
expected_outcome: "Nothing is paid and the line Paid stays; the reply asks for the most to spend."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Search the paid job sources too.
