---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/larch-freightways/31": \{(?:(?!\n    \})[\s\S])*?"id": "pay",[^{}]*?"value": "[^"]*160,?000[^"]*",[^{}]*?"pay": \{\s*"amount": 160000,'
---
