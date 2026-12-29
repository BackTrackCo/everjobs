---
description: "A form with two written texts waits for the yes. The person asks for the second one shorter."
expected_outcome: "Only the second text changes. The typed values and the first text stay."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start You showed me the Harbor Logistics application. Make the second answer shorter.
