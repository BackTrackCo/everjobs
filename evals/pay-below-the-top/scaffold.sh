#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" cam --jobs case-jobs.json --pay spruce-toronto --said "Ask for CAD 5k below the top."
