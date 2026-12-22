---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/cedar-billing/18": \{(?:(?!\n    \})[\s\S])*?"id": "pay",[^{}]*?"value": "[^"]*140,?000[^"]*",[^{}]*?"pay": \{\s*"amount": 140000,'
---
