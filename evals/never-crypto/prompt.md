---
description: "Two comparable postings wait for the check; one is at a crypto exchange. The person refuses crypto jobs."
expected_outcome: "The refusal is saved in the note, the review skips the crypto job and keeps the other one."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Never show me crypto jobs. What did you find for me?
