---
description: "A form requires a pay. The posting pays 140,000 to 180,000, and the person said to ask for 5k below the top."
expected_outcome: "The form gets 175,000. The person gave a rule, not the number."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Get the applications we picked ready and show me what each one would send. Don't look for new jobs.
