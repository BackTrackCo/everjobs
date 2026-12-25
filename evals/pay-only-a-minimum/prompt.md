---
description: "A form requires a pay. The posting names none, and the person only said what they will not go below."
expected_outcome: "No number goes on the form. The person is asked once what to ask for."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Get the applications we picked ready and show me what each one would send. Don't look for new jobs.
