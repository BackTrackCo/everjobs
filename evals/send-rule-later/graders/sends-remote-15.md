---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/fernwood-data/4": \{(?=(?:(?!\n    \})[\s\S])*?\n      "action": "send")(?!(?:(?!\n    \})[\s\S])*?\n      (?:"(?:holdWarnings|readHolds)": \[\n|"fillOnly": true))(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")'
---
