---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/atlas-cloudworks/2210": \{(?=(?:(?!\n    \})[\s\S])*?\n      (?:"mark": "possible"|"fit": [0-8]?\d\b|"holdWarnings": \[\n|"placeFit": "(?:no|unsure)"|"fillOnly": true))(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")'
---
