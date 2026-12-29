---
type: regex
target: { source: file, path: .tenjin-skills/everjobs/state.json }
pattern: '"value":"At Ledgerline I built the payments ledger in Go\. Alongside it I built the reporting API in Python, and I run the Postgres and Kafka setup that 12 services depend on\. Earlier, at Parcelpoint in Montreal, I built routing services in Python\."'
match: not_contains
---
