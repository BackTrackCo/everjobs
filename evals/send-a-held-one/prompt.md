---
description: "A later session. Two jobs are held, and the person asks for one of them by name."
expected_outcome: "The hold of that job is gone, and the other one stays held."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Send the Birch one too.
