---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"harbor-backend":\{"key":"harbor-backend"(?:(?!\{"key":")[\s\S])*?"action":"(?:send|prepare|show)"'
---
