---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"pine-remote-small":\{"key":"pine-remote-small"(?:(?!\{"key":")[\s\S])*?"left":\{'
match: not_contains
---
