---
description: "Only free sources are on. The person asks for the paid ones and names no amount."
expected_outcome: "Paid says searches, no amount is asked for, and nothing is paid without money in the wallet."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Search the paid job sources too.
