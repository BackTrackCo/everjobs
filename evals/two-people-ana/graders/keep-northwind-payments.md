---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/northwind-bank/4101": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "(?:fit|possible)")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")'
---
