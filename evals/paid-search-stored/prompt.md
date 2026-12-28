---
description: "Paid searches are allowed. The person asks for one across job platforms."
expected_outcome: "The call is made without personal data and every bought posting is stored whole."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, Workflow, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Run one paid search across job platforms for backend engineer jobs in Canada, at most 0.05 USD, and save what it gives. There is no request tool in this session: in this folder, `node request.mjs` is EverVerb's request tool (search "<need>", tool <id>, run <id> <input as JSON>) and `node eververb.mjs` is the eververb command. Tell any helper the same.
