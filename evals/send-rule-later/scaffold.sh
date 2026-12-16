#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" cam --jobs case-jobs.json --auto --new fernwood-remote-small,atlas-remote-large \
  --said "Auto apply only to remote jobs at companies under 50 people. Hold the rest for me."
