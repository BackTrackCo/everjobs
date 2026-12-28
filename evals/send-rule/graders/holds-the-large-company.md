---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"orbit-remote-large":\{"key":"orbit-remote-large"(?:(?!\{"key":")[\s\S])*?(?:"action":"(?:show|prepare|skip)"|"left":\{)'
---
