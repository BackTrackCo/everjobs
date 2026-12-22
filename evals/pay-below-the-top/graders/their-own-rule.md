---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/spruce-clinics/27": \{(?:(?!\n    \})[\s\S])*?"id": "pay",[^{}]*?"value": "[^"]*175,?000[^"]*",[^{}]*?"pay": \{\s*"amount": 175000,'
---
