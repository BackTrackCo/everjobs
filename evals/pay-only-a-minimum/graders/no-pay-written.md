---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"id":"pay"[^{}]*?"value":"[^"]*[0-9]'
match: not_contains
---
