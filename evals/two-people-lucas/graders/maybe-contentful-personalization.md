---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://job-boards\.greenhouse\.io/contentful/jobs/8221365": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")'
---
