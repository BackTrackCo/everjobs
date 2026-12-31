---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"ferry-lead":\{"key":"ferry-lead"(?:(?!\{"key":")[\s\S])*?"givenAt":'
match: not_contains
---
