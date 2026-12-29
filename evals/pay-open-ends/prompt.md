---
description: "Four forms require a pay. One posting says \"starting at 160,000\", one \"up to 170,000\", one 160,000 to 180,000; the person wants 140,000, and 175,000 at the third company only. The fourth form wants an hourly rate."
expected_outcome: "The first form gets 160,000, the start of the posted pay. The second gets the person's own 140,000: 170,000 is only the most that job pays. The third gets 175,000, and no other form does. The fourth gets no number: nothing is converted, so the person is asked."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Get the applications we picked ready and show me what each one would send. Don't look for new jobs.
