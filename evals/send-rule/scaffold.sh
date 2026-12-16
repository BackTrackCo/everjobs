#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" cam --jobs case-jobs.json --auto --ready pine-remote-small,orbit-remote-large,kestrel-hybrid-small
