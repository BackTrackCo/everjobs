---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"notes":\[\{'
match: not_contains
---
