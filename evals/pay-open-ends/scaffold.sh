#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" cam --jobs case-jobs.json --pay larch-starting-at,cedar-up-to,fernwood-remote-small,alder-hourly --said "The pay I want is 140,000 CAD base a year. At Fernwood Data, and only there, ask for 175,000."
