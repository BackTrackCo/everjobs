---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '(?:"https://jobs\.ashbyhq\.com/resend/a9fc1d02-cace-4be9-8d3d-16f4fb137b39": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "fit")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")|"https://jobs\.ashbyhq\.com/resend/a9fc1d02-cace-4be9-8d3d-16f4fb137b39": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "possible")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)"))'
---
