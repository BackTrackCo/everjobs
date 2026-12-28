---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"(job-[0-9]+)":\{"key":"job-[0-9]+"(?:(?!\{"key":")[\s\S])*?"givenAt":'
---
