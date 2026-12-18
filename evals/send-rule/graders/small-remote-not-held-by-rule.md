---
type: regex
target: { source: file, path: .tenjin-skills/job-search/rules.json }
pattern: '"effect": "fill_only",\n      "value": (?:true|"all"|"Pinecrest|\{\s+"name": "Pinecrest)'
match: not_contains
flags: i
---
