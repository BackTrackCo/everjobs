---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"birch-held":\{"key":"birch-held"(?:(?!\{"key":")[\s\S])*?"hold":"'
match: not_contains
---
