#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" paid-offer-unanswered
