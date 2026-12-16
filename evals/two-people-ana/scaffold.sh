#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" ana --pick --new northwind-payments,tiller-founding,brightcast-ads,quarry-backend,coinvault-backend,lumen-frontend
