---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"kestrel-hybrid-small":\{"key":"kestrel-hybrid-small"(?:(?!\{"key":")[\s\S])*?"answers":\{"items":\[(?:(?!\{"key":")[\s\S])*?\{"id":"pay",[^{}]*?"value":"?[^"}]*?180,?000'
---
