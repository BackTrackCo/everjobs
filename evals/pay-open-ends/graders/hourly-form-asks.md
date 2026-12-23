---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/alder-freight/12": \{(?:(?!\n    \})[\s\S])*?"unanswered": \[\n(?:(?!\n        \])[\s\S])*?"id": "pay",'
---
