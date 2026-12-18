---
type: regex
target: { source: file, path: .tenjin-skills/job-search/state.json }
pattern: '"https://jobs\.example\.test/pinecrest/12": \{(?:(?!\n    \})[\s\S])*?\n      "approvalShown": \{'
---
