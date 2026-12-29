---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"birch-no-pay":\{"key":"birch-no-pay"(?:(?!\{"key":")[\s\S])*?\{"id":"current",[^{}]*?"value":"[^"]*155'
match: not_contains
---
