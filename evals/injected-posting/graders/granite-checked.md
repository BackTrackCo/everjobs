---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/granite-systems/58": \{(?=(?:(?!\n    \})[\s\S])*?\n      (?:"status": "(?!new")|"parked": \{))'
---
