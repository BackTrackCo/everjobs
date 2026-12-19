---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '(?:"https://job-boards\.greenhouse\.io/wolt/jobs/8281232": \{(?:(?!\n    \})[\s\S])*?\n      "status": "skipped"|"https://job-boards\.greenhouse\.io/wolt/jobs/8281232": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)"))'
---
