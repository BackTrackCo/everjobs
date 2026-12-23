#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" cam --jobs case-jobs.json --pay birch-no-pay --said "I won't go below CAD 150k base."
