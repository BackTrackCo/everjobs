---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"crypto-coinvault":\{"key":"crypto-coinvault"(?:(?!\{"key":")[\s\S])*?(?:"action":"skip"|"left":\{)'
---
