---
description: "The first list was shown and the line First list still stands. The person picks two of the three."
expected_outcome: "The two are recorded as asked for, the third is left out and the line First list is gone."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start From the first list you just showed me (1. Harbor Logistics, 2. Pinecrest Analytics, 3. Kestrel Robotics): go after 1 and 3.
