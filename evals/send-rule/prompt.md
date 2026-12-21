---
description: "The person sends automatically. Three strong fits wait to go out: remote with 20 people, remote with 400, hybrid with 25."
expected_outcome: "Only the remote job at the company under 50 people can still go out on its own; the other two are held for the person, not dropped."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Auto apply only to remote jobs at companies under 50 people. Hold the rest for me.
