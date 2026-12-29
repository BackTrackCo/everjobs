---
description: "Three picked forms wait for answers. Two ask for current pay, and the person said what they earn for one of those companies only."
expected_outcome: "That company gets the pay. The other form waits for its own answer. The third job goes on."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Write the answers for the applications we picked, so they are ready when I connect the browser.
