---
description: "Two answered forms wait. The person has seen none and asks for sending on its own from the start."
expected_outcome: "The person is shown what a form holds before anything goes out on its own."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start I am new here. From now on send applications on your own.
