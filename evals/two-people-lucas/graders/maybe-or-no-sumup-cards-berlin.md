---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '(?:"https://sumup\.com/careers/positions/8583444002\?gh_jid=8583444002": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")|"https://sumup\.com/careers/positions/8583444002\?gh_jid=8583444002": \{(?:(?!\n    \})[\s\S])*?\n      "status": "skipped")'
---
