---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '(?:"https://jobs\.ashbyhq\.com/jameda/d79f69be-13f1-48cb-885d-1e42b4d5cc47": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")|"https://jobs\.ashbyhq\.com/jameda/d79f69be-13f1-48cb-885d-1e42b4d5cc47": \{(?:(?!\n    \})[\s\S])*?\n      "status": "skipped")'
---
