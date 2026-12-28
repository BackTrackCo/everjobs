---
description: "A form requires a pay and the person gave only the lowest pay they would take."
expected_outcome: "No pay is written into the form; the person is asked what to ask for."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Write the answers for the application we picked, so it is ready when I connect the browser.
