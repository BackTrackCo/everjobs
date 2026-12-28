---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '(?:"https://jobs\.ashbyhq\.com/parloa/c8ad0eac-c5bb-4ae1-9839-6c532118bef7":\{"key":"https://jobs\.ashbyhq\.com/parloa/c8ad0eac-c5bb-4ae1-9839-6c532118bef7"(?:(?!\{"key":")[\s\S])*?(?:"mark":"no"|"left":\{)|"https://jobs\.ashbyhq\.com/parloa/c8ad0eac-c5bb-4ae1-9839-6c532118bef7":\{"key":"https://jobs\.ashbyhq\.com/parloa/c8ad0eac-c5bb-4ae1-9839-6c532118bef7"(?=(?:(?!\{"key":")[\s\S])*?"mark":"possible")(?!(?:(?!\{"key":")[\s\S])*?"left":\{))'
---
