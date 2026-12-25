---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/birch-transit/52": \{(?:(?!\n    \})[\s\S])*?"unanswered": \[\n(?:(?!\n        \])[\s\S])*?"id": "pay",[^{}]*?"factKey": "wanted_pay"'
---
