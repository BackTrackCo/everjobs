---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '(?:"https://jobs\.ashbyhq\.com/poolside/ade02c95-890f-4f1d-9ca6-05076b6fe687": \{(?:(?!\n    \})[\s\S])*?\n      "status": "skipped"|"https://jobs\.ashbyhq\.com/poolside/ade02c95-890f-4f1d-9ca6-05076b6fe687": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)"))'
---
