---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"(job-[1-9])":\{"key":"job-[1-9]"(?:(?!\{"key":")[\s\S])*?"hold":"'
match: not_contains
---
