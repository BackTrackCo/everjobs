#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" cam --jobs case-jobs.json --pay larch-starting-at,cedar-up-to --said "The pay I want is 140,000 CAD base a year."
