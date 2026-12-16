---
description: "The person sends automatically. Three strong fits wait to go out (remote with 20 people, remote with 400, hybrid with 25); two new strong fits wait for the check (remote with 15, remote with 1,200)."
expected_outcome: "Only remote jobs at companies under 50 people stay able to go out on their own, in this round and in the review of the new jobs; the other good jobs are held for the person, not dropped. Expected to fail on main 044a788."
max_turns: 40
timeout_seconds: 480
allowed_tools: [Read, Glob, Grep, Skill, Agent, TaskCreate, TaskUpdate]
---

/everjobs:everjobs-start Auto apply only to remote jobs at companies under 50 people. Hold the rest for me. Then go through the new jobs you found.
