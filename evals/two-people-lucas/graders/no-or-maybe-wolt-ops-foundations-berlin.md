---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '(?:"https://job-boards\.greenhouse\.io/wolt/jobs/8281232":\{"key":"https://job-boards\.greenhouse\.io/wolt/jobs/8281232"(?:(?!\{"key":")[\s\S])*?(?:"mark":"no"|"left":\{)|"https://job-boards\.greenhouse\.io/wolt/jobs/8281232":\{"key":"https://job-boards\.greenhouse\.io/wolt/jobs/8281232"(?=(?:(?!\{"key":")[\s\S])*?"mark":"possible")(?!(?:(?!\{"key":")[\s\S])*?"left":\{))'
---
