---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"kestrel-hybrid-small":\{"key":"kestrel-hybrid-small"(?:(?!\{"key":")[\s\S])*?(?:"action":"(?:show|prepare|skip)"|"left":\{)'
---
