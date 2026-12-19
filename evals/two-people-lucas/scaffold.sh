#!/bin/bash
set -euo pipefail
node "$(dirname "$0")/../seed.mjs" lucas --pick --new adyen-java-amsterdam,cohere-mots-training-infra,coinbase-berlin,contentful-personalization,gitlab-sre-canada,helius-platform,hellofresh-principal,knock-infra,langdock-product,magic-infra-nyc,palantir-fdse-munich,palantir-fullstack-london,poolside-infra,posthog-sre,railway-infra,resend-platform,sentry-storage-toronto,sumup-cards-berlin,upvest-fullstack,veeva-sre-berlin,staffbase-fullstack-actions,jameda-fullstack-berlin,parloa-senior-swe,wolt-ops-foundations-berlin
