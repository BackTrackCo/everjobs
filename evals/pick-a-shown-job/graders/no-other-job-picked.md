---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"(harbor-backend|pine-remote-small)":\{"key":"(harbor-backend|pine-remote-small)"(?:(?!\{"key":")[\s\S])*?"(kept":true|form":\{|stop":\{|step":\{)'
match: not_contains
---
