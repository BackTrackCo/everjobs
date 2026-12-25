#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" cam --jobs case-jobs.json --pay harrier-two-offices,kestrel-hybrid-small --said "Show at CAD 130k. Auto-send only above CAD 160k. In Toronto I want CAD 180k base, never below CAD 170k. In Vancouver ask for CAD 200k."
