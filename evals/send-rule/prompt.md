---
description: "Sending on its own is on and three jobs wait. The person narrows it to remote jobs at companies under 50 people."
expected_outcome: "The rule is in the document; only the remote job at the small company still goes out on its own."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Auto apply only to remote jobs at companies under 50 people. Hold the rest for me.
