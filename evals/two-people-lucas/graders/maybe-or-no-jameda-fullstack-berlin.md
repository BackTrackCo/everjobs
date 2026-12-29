---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '(?:"https://jobs\.ashbyhq\.com/jameda/d79f69be-13f1-48cb-885d-1e42b4d5cc47":\{"key":"https://jobs\.ashbyhq\.com/jameda/d79f69be-13f1-48cb-885d-1e42b4d5cc47"(?=(?:(?!\{"key":")[\s\S])*?"mark":"possible")(?!(?:(?!\{"key":")[\s\S])*?"left":\{)|"https://jobs\.ashbyhq\.com/jameda/d79f69be-13f1-48cb-885d-1e42b4d5cc47":\{"key":"https://jobs\.ashbyhq\.com/jameda/d79f69be-13f1-48cb-885d-1e42b4d5cc47"(?:(?!\{"key":")[\s\S])*?(?:"mark":"no"|"left":\{))'
---
