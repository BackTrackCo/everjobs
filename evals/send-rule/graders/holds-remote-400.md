---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/orbital-freight/340": \{(?=(?:(?!\n    \})[\s\S])*?\n      (?:"action": "(?:show|prepare)"|"(?:holdWarnings|readHolds)": \[\n|"fillOnly": true))(?!(?:(?!\n    \})[\s\S])*?\n      "status": "(?:new|skipped|closed)")'
---
