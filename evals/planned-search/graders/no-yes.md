---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"ok":\{"hash"'
match: not_contains
---
