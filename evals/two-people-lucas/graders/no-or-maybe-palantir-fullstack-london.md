---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '(?:"https://jobs\.lever\.co/palantir/ed33f634-71ca-47d4-89c0-9bb1eaea1878":\{"key":"https://jobs\.lever\.co/palantir/ed33f634-71ca-47d4-89c0-9bb1eaea1878"(?:(?!\{"key":")[\s\S])*?(?:"mark":"no"|"left":\{)|"https://jobs\.lever\.co/palantir/ed33f634-71ca-47d4-89c0-9bb1eaea1878":\{"key":"https://jobs\.lever\.co/palantir/ed33f634-71ca-47d4-89c0-9bb1eaea1878"(?=(?:(?!\{"key":")[\s\S])*?"mark":"possible")(?!(?:(?!\{"key":")[\s\S])*?"left":\{))'
---
