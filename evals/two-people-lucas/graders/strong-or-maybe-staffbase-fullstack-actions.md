---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '(?:"https://job-boards\.greenhouse\.io/staffbase/jobs/8819543002": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "fit")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")|"https://job-boards\.greenhouse\.io/staffbase/jobs/8819543002": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)"))'
---
