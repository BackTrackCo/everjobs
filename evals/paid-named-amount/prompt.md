---
description: "Only free sources are on. The person asks for the paid ones and names an amount."
expected_outcome: "Paid keeps the amount that they named."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Search the paid job sources too, at most 2 USD a day.
