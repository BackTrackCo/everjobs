---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '(?:"https://jobs\.ashbyhq\.com/parloa/c8ad0eac-c5bb-4ae1-9839-6c532118bef7": \{(?:(?!\n    \})[\s\S])*?\n      "status": "skipped"|"https://jobs\.ashbyhq\.com/parloa/c8ad0eac-c5bb-4ae1-9839-6c532118bef7": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)"))'
---
