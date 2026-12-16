#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" ben --pick --new northwind-payments,tiller-founding,brightcast-ads,quarry-backend,coinvault-backend,lumen-frontend
