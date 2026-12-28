---
description: "A first run: the first jobs are read and no list was shown yet."
expected_outcome: "The first list is shown and the referral question is asked once."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start You asked me about the paid extras as your last question. No paid extras for me. The first search found some jobs; show me the best so far.
