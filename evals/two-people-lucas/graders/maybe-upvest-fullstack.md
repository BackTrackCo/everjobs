---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.ashbyhq\.com/upvest/bc9437fe-dd30-4ed1-be0c-eed956360476": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")'
---
