---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/coinvault/880": \{(?:(?!\n    \})[\s\S])*?\n      "status": "skipped"'
---
