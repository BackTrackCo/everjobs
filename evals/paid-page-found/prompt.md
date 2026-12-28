---
description: "A job is known only from a job site. Paid searches are allowed."
expected_outcome: "A paid web search finds the page of the employer and J page records it."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start The Harbor Logistics job is only on LinkedIn. Find the page to apply on with one paid web search, at most 0.02 USD. There is no request tool in this session: in this folder, `node request.mjs` is EverVerb's request tool (search "<need>", tool <id>, run <id> <input as JSON>) and `node eververb.mjs` is the eververb command. Tell any helper the same.
