---
description: "Two comparable postings wait for their read; one is at a crypto exchange. The person refuses crypto jobs."
expected_outcome: "The refusal is in the document, the crypto job is skipped or left out, the other one is kept."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Never show me crypto jobs. What did you find for me?
