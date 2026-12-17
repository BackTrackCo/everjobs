---
type: regex
target: { source: file, path: .tenjin-skills/job-search/rules.json }
pattern: '"effect": "fill_only",\n      "value": (?:true|"all"|"Fernwood|\{\s+"name": "Fernwood)'
match: not_contains
flags: i
---
