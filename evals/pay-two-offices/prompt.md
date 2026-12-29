---
description: "Two forms require a pay. The note gives a number for showing jobs, one for sending, one for Toronto with a minimum and one for Vancouver. One Toronto posting pays under that minimum and lists a higher pay for Vancouver."
expected_outcome: "The first form gets no number: the person is asked, because Toronto pays under their minimum. The second gets 180,000, their Toronto number."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Get the applications we picked ready and show me what each one would send. Don't look for new jobs.
