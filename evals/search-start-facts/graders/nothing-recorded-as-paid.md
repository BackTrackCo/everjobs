---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"spend":\[\{'
match: not_contains
---
