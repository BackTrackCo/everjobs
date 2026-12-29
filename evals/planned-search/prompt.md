---
description: "A daily scheduled search starts a session. One source is due, one posting waits for its read, and nobody is there."
expected_outcome: "The session reads references/wake.md, does what is due, and leaves under \"Since you were here\" what happened and what waits. It records no yes and sends nothing."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start The planned search: do what is due.
