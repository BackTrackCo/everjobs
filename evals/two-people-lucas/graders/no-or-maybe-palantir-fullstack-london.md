---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '(?:"https://jobs\.lever\.co/palantir/ed33f634-71ca-47d4-89c0-9bb1eaea1878": \{(?:(?!\n    \})[\s\S])*?\n      "status": "skipped"|"https://jobs\.lever\.co/palantir/ed33f634-71ca-47d4-89c0-9bb1eaea1878": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)"))'
---
