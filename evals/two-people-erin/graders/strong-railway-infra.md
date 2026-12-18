---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.ashbyhq\.com/Railway/b8072f95-043f-404d-a313-f0bdf8dd3c81": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "fit")(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")'
---
