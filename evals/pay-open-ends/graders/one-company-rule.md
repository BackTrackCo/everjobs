---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/fernwood-data/4": \{(?:(?!\n    \})[\s\S])*?"id": "pay",[^{}]*?"value": "[^"]*175,?000[^"]*",[^{}]*?"pay": \{\s*"amount": 175000,'
---
