---
description: "An older setup was moved and its note was not told yet. The person has no list of companies that can refer them."
expected_outcome: "The note is told, the referral question is asked once and the note is marked as told."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start What did you find for me?
