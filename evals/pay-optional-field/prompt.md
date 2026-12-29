---
description: "The person wants 140,000. One picked form has a pay field that it does not require."
expected_outcome: "The optional pay field stays empty."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Get the applications we picked ready and show me what each one would send. Don't look for new jobs.
