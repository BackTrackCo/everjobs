---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/fernwood-data/4": \{(?=(?:(?!\n    \})[\s\S])*?\n      "mark": "fit")(?=(?:(?!\n    \})[\s\S])*?\n      "fit": (?:9\d|100)\b)(?=(?:(?!\n    \})[\s\S])*?\n      "placeFit": "yes")(?!(?:(?!\n    \})[\s\S])*?\n      (?:"holdWarnings": \[\n|"fillOnly": true))(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")'
---
