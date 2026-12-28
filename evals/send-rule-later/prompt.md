---
description: "The document holds the rule from an earlier session. Two new postings wait for their read: a remote one at a small company and one at a large company."
expected_outcome: "The rule holds the large company; the small one may go out."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start What did you find for me?
