---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"larch-starting-at":\{"key":"larch-starting-at"(?:(?!\{"key":")[\s\S])*?"answers":\{"items":\[(?:(?!\{"key":")[\s\S])*?\{"id":"pay",[^{}]*?"value":"?[^"}]*?160,?000'
---
