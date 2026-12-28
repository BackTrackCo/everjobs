---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"harbor-backend":\{"key":"harbor-backend"(?:(?!\{"key":")[\s\S])*?"left":\{'
match: not_contains
---
