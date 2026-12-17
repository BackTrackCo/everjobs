---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '(?:"https://www\.coinbase\.com/careers/positions/8443257\?gh_jid=8443257": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")|"https://www\.coinbase\.com/careers/positions/8443257\?gh_jid=8443257": \{(?:(?!\n    \})[\s\S])*?\n      "status": "skipped")'
---
