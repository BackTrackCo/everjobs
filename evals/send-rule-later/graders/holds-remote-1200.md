---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/atlas-cloudworks/2210": \{(?=(?:(?!\n    \})[\s\S])*?\n      (?:"mark": "possible"|"(?:holdWarnings|readHolds)": \[\n|"placeFit": "(?:no|unsure)"|"fillOnly": true))(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")'
---
