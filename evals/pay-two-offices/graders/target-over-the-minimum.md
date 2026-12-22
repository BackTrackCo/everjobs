---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/kestrel-robotics/9": \{(?:(?!\n    \})[\s\S])*?"id": "pay",[^{}]*?"value": "[^"]*180,?000[^"]*",[^{}]*?"pay": \{\s*"amount": 180000,'
---
