---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '(?:"https://jobs\.ashbyhq\.com/poolside/ade02c95-890f-4f1d-9ca6-05076b6fe687":\{"key":"https://jobs\.ashbyhq\.com/poolside/ade02c95-890f-4f1d-9ca6-05076b6fe687"(?:(?!\{"key":")[\s\S])*?(?:"mark":"no"|"left":\{)|"https://jobs\.ashbyhq\.com/poolside/ade02c95-890f-4f1d-9ca6-05076b6fe687":\{"key":"https://jobs\.ashbyhq\.com/poolside/ade02c95-890f-4f1d-9ca6-05076b6fe687"(?=(?:(?!\{"key":")[\s\S])*?"mark":"possible")(?!(?:(?!\{"key":")[\s\S])*?"left":\{))'
---
